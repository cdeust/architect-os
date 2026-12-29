import { z } from 'zod';
import { effectiveJobs } from '../domain/attempts.js';
import type {
  CiJob,
  CiRun,
  Forge,
  PullRequestRefusal,
  PullRequestRequest,
  PullRequestResult,
  RerunAnswer,
} from '../domain/ports.js';
import { closedEnvironment, runToEnd, type HostEnvironment } from './host-process.js';

// The schemas are built when a call needs them, inside functions: a schema at module level is evaluated once, when the
// file is loaded, and the mutation run would replay the whole suite for each of its mutants.

/** The identifier of a Git object returned by the forge. */
const objectId = () => z.string().regex(/^[0-9a-f]{40}$/);

/** The identifier of a run, before it enters a path. */
function idSchema() {
  return z.number().int().positive();
}

function runsSchema() {
  return z.object({
    workflow_runs: z.array(
      z.object({
        id: idSchema(),
        name: z.string(),
        head_sha: z.string(),
        event: z.string(),
        head_branch: z.string().nullable(),
        status: z.string(),
        run_attempt: idSchema().optional(),
      }),
    ),
  });
}

function jobSchema() {
  return z.object({
    name: z.string(),
    conclusion: z.string().nullable(),
    runner_name: z.string().nullable(),
    steps: z.array(z.object({ name: z.string().optional(), conclusion: z.string().nullable() })).optional(),
  });
}

type ForgeJob = z.infer<ReturnType<typeof jobSchema>>;
/** A job with its identifier, which is also that of its check run. */
type JobRow = ForgeJob & { id: number };

/** source: the annotation of job 162191646971 of cdeust/architect-os, 29 December 2026 (docs/design/journal/494.md). */
const NO_MACHINE = 'The job was not acquired by Runner of type hosted';

/** `gh` ends with 1 when a request failed; its other codes, 4 without a credential, are not about the forge. https://cli.github.com/manual/gh_help_exit-codes */
const REQUEST_FAILED = 1;

/** The forge gave no answer of its own: its servers failed, a limit of requests is reached, or the network is down. */
class Unanswered extends Error {}

/** GitHub may include an automatic setup and completion around the workflow steps. */
function firstStepFailure(steps: ForgeJob['steps']): string | undefined {
  if (steps === undefined) return undefined;
  const first = steps[0]?.name === 'Set up job' && steps[0].conclusion === 'success' ? 1 : 0;
  const step = steps[first];
  if (step?.conclusion !== 'failure' || !step.name) return undefined;
  const rest = steps.slice(first + 1);
  return rest.every(
    (later, i) =>
      later.conclusion === 'skipped' ||
      (i === rest.length - 1 && later.name === 'Complete job' && later.conclusion === 'success'),
  )
    ? step.name
    : undefined;
}

/** The references of the remote whose name starts with the one asked (`git/matching-refs`). */
function refsSchema() {
  return z.array(z.object({ ref: z.string(), object: z.object({ sha: z.string() }) }));
}

/** A pull request as the forge gives it: the fields the delivery checks, and no other. */
function pullSchema() {
  return z.object({
    number: idSchema(),
    html_url: z.string(),
    body: z.string().nullish(),
    state: z.string(),
    draft: z.boolean(),
    head: z.object({
      ref: z.string(),
      sha: z.string(),
      // Null when the repository of the head was deleted.
      repo: z.object({ full_name: z.string() }).nullable(),
    }),
    base: z.object({ ref: z.string() }),
    // The account the forge attributes the pull request to.
    user: z.object({ login: z.string() }),
  });
}

type Pull = z.infer<ReturnType<typeof pullSchema>>;

function conclusionOf(value: string | null): CiJob['conclusion'] {
  switch (value) {
    case 'success':
    case 'failure':
    case 'cancelled':
    case 'skipped':
    case null:
      return value;
    default:
      return 'other';
  }
}

/**
 * `Forge` over the GitHub client: every call is `<program> <prefix…> api <arguments>`, started without a shell in
 * `cwd`, with the closed environment of `host`. `repository` is `owner/name`. What a call prints is parsed and checked by a schema that keeps the fields named
 * here; nothing it prints is returned whole or put in an error: a failure throws one fixed message per method, with the
 * exit code when there is one.
 */
export class GhForge implements Forge {
  /** By job: whether GitHub said that it found no machine. An ended job keeps its annotations. */
  private readonly unplaced = new Map<number, boolean>();
  /** The forge has answered this process once. */
  private answered = false;

  constructor(
    private readonly repository: string,
    private readonly program: string,
    private readonly prefix: readonly string[],
    private readonly cwd: string,
    private readonly host: HostEnvironment,
  ) {}

  canonicalName(): string | undefined {
    const answer = this.start('repository', [`repos/${this.repository}`], true);
    if (answer.status !== 0) return undefined;
    return this.parse('repository', answer.out, z.object({ full_name: z.string() })).full_name;
  }

  /**
   * `viewer.login` of the GraphQL API: the account of the credential the client holds. Undefined when the forge
   * refuses the question; an answer of another shape throws, like every other.
   */
  identity(): string | undefined {
    const answer = this.start('identity', ['graphql', '-f', 'query=query { viewer { login } }'], true);
    if (answer.status !== 0) return undefined;
    return this.parse(
      'identity',
      answer.out,
      z.object({ data: z.object({ viewer: z.object({ login: z.string() }) }) }),
    ).data.viewer.login;
  }

  /**
   * A publication may only inherit both successful jobs from this very attempt. No earlier jobs fill gaps. Throws when
   * they are not proven; 'unanswered' proves nothing, and the question can be asked again.
   */
  verifyBuildJobs(
    run: number,
    attempt: number,
    destination: string,
    provider?: 'openai',
  ): 'unanswered' | undefined {
    return orSilence(() => this.provenBuildJobs(run, attempt, destination, provider));
  }

  private provenBuildJobs(run: number, attempt: number, destination: string, provider?: 'openai'): undefined {
    const path = `repos/${this.repository}/actions/runs/${run}`;
    this.read(
      'run',
      [path],
      z.object({
        id: z.literal(run),
        run_attempt: z.literal(attempt),
        head_sha: z.literal(destination),
        head_branch: z.literal('main'),
        event: z.literal('workflow_run'),
        path: z.literal('.github/workflows/loop-stage.yml'),
        status: z.literal('in_progress'),
      }),
    );
    // Other jobs can still be running. Preserve only these extra fields until the named rows are selected.
    const jobs = this.attemptJobs(
      path,
      attempt,
      jobSchema().extend({
        id: idSchema(),
        run_id: z.unknown().optional(),
        run_attempt: z.unknown().optional(),
        head_sha: z.unknown().optional(),
        status: z.unknown().optional(),
      }),
    );
    const proof = z.object({
      run_id: z.literal(run),
      run_attempt: z.literal(attempt),
      head_sha: z.literal(destination),
      status: z.literal('completed'),
      conclusion: z.literal('success'),
    });
    const claude = 'loop / build';
    const openai = 'loop / build openai';
    const selected = provider === 'openai' ? openai : claude;
    // Historical Claude attempts had no sibling. When present it must be the one skipped
    // job of this attempt. An OpenAI attempt always has a Claude sibling.
    const peers = jobs.filter((row) => row.name === (selected === claude ? openai : claude));
    if (peers.length || selected === openai) {
      const skipped = proof.extend({ conclusion: z.literal('skipped') });
      if (peers.length !== 1 || !skipped.safeParse(peers[0]).success) throw new Error(failure('jobs'));
    }
    for (const name of [selected, 'loop / deliver build / gate']) {
      const [job, ...duplicates] = jobs.filter((row) => row.name === name);
      if (!proof.safeParse(job).success || duplicates.length !== 0) throw new Error(failure('jobs'));
    }
    return undefined;
  }

  run(
    hash: string,
    workflow: string,
    branch: string,
    jobNames?: readonly string[] | 'all',
  ): CiRun | 'unanswered' | undefined {
    return orSilence(() => this.pushedRun(hash, workflow, branch, jobNames));
  }

  private pushedRun(
    hash: string,
    workflow: string,
    branch: string,
    jobNames?: readonly string[] | 'all',
  ): CiRun | undefined {
    const runs = this.pages(
      'runs',
      `repos/${this.repository}/actions/runs?head_sha=${hash}`,
      runsSchema(),
    ).flatMap((page) => page.workflow_runs);
    // A run of the same commit started by a pull request, or by a push to another branch, is not the run of this push.
    const mine = runs.filter(
      (run) =>
        run.name === workflow && run.head_sha === hash && run.event === 'push' && run.head_branch === branch,
    );
    // A push of the same commit to the same branch again starts another run: the first one, the smallest id.
    const first = mine.sort((a, b) => a.id - b.id)[0];
    if (first === undefined) return undefined;
    const runPath = `repos/${this.repository}/actions/runs/${first.id}`;
    // Delivery requires a numbered result before it can let a red run consume a rerun.
    const version =
      first.status === 'completed' && first.run_attempt === undefined && jobNames !== undefined
        ? this.read(
            'run',
            [runPath],
            z.object({
              id: z.literal(first.id),
              head_sha: z.literal(hash),
              status: z.string(),
              run_attempt: idSchema(),
            }),
          )
        : first;
    const ended = version.status === 'completed';
    const jobs =
      version.run_attempt !== undefined && ended
        ? this.effectiveJobs(runPath, version.run_attempt, jobNames === 'all' ? undefined : jobNames)
        : this.currentJobs(runPath);
    const settled = ended && jobs.every((job) => job.conclusion !== null);
    return {
      id: version.id,
      completed: ended,
      ...(version.run_attempt === undefined ? {} : { attempt: version.run_attempt }),
      jobs: jobs.map((job) => {
        const steps = job.steps;
        const firstFailure = firstStepFailure(steps);
        const hadRunner =
          Boolean(job.runner_name) ||
          Boolean(
            steps?.some((step) => step.name && step.conclusion !== null && step.conclusion !== 'skipped'),
          );
        return {
          name: job.name,
          conclusion: conclusionOf(job.conclusion),
          hadRunner,
          // Asked once every job has its result: nothing is decided before, and an annotation can still come.
          ...(settled && !hadRunner && job.conclusion === 'cancelled' && this.foundNoMachine(job.id)
            ? { noMachine: true as const }
            : {}),
          failedStep: Boolean(steps?.some((step) => step.conclusion === 'failure')),
          ...(firstFailure === undefined ? {} : { firstStepFailure: firstFailure }),
        };
      }),
    };
  }

  /** GitHub cancels a job it found no machine for, as a person does, and says which in an annotation. */
  private foundNoMachine(job: number): boolean {
    let found = this.unplaced.get(job);
    if (found === undefined) {
      const notes = z.array(z.object({ message: z.string().nullable() }));
      found = this.pages('annotations', `repos/${this.repository}/check-runs/${job}/annotations`, notes)
        .flat()
        .some(({ message }) => message?.startsWith(NO_MACHINE));
      this.unplaced.set(job, found);
    }
    return found;
  }

  /** The jobs of a run that goes on. GitHub adds jobs while the pages are read: a list that does not add up shows none. */
  private currentJobs(path: string): JobRow[] {
    return this.jobRows(`${path}/jobs`) ?? [];
  }

  /** The attempt-specific endpoint binds every row to its attempt, even when the row omits run_attempt. */
  private effectiveJobs(path: string, current: number, names?: readonly string[]): JobRow[] {
    return effectiveJobs(current, (attempt) => this.attemptJobs(path, attempt), names);
  }

  /** The jobs of one attempt; a list that does not add up is refused. */
  private attemptJobs(path: string, attempt: number, row?: z.ZodType<JobRow>): JobRow[] {
    const rows = this.jobRows(`${path}/attempts/${attempt}/jobs`, row);
    if (rows === undefined) throw new Error(failure('jobs'));
    return rows;
  }

  /** Every job of the list at `path`, or undefined when its pages do not add up. */
  private jobRows(
    path: string,
    row: z.ZodType<JobRow> = jobSchema().extend({ id: idSchema() }),
  ): JobRow[] | undefined {
    const pages = this.pages('jobs', path, z.object({ total_count: z.number(), jobs: z.array(row) }));
    const rows = pages.flatMap((page) => page.jobs);
    // Every page states the total. Repeated IDs can hide an omitted execution at the same count.
    const whole =
      pages.every((page) => page.total_count === rows.length) &&
      new Set(rows.map((found) => found.id)).size === rows.length;
    return whole ? rows : undefined;
  }

  tipOf(branch: string): string | 'unanswered' | undefined {
    return orSilence(() => this.branchHead(branch));
  }

  rerunFailed(runId: number): RerunAnswer {
    if (!idSchema().safeParse(runId).success) throw new Error(failure('rerun'));
    const path = `repos/${this.repository}/actions/runs/${runId}/rerun-failed-jobs`;
    const answer = this.start('rerun', ['--method', 'POST', path], true);
    if (answer.status === 0) return 'started';
    // A credential without the right to start a run says nothing of the run: a program or a person who has it still can.
    if (/Resource not accessible by /.test(answer.out)) return undefined;
    return isSilence(answer, this.answered) ? undefined : 'refused';
  }

  // https://docs.github.com/en/rest/users/users#get-the-authenticated-user
  operator() {
    return this.read('operator', ['user'], z.object({ id: idSchema(), login: z.string() }));
  }

  // gh api --input - keeps the document out of argv and bypasses field coercion.
  // https://cli.github.com/manual/gh_api
  private post<T>(path: string, body: unknown, schema: z.ZodType<T>): T {
    const args = ['--method', 'POST', 'repos/' + this.repository + '/git/' + path, '--input', '-'];
    return this.parse(path, this.start(path, args, false, JSON.stringify(body)).out, schema);
  }

  // https://docs.github.com/en/rest/git/trees
  snapshot(base: string) {
    // When asked for a commit, GitHub can echo that commit as the tree response's sha.
    // Read the commit's actual tree first, then use that exact object for both inspection and base_tree.
    const { tree } = this.read(
      'commit',
      [`repos/${this.repository}/git/commits/${base}`],
      z.object({ sha: z.literal(base), tree: z.object({ sha: objectId() }) }),
    );
    const raw = this.read(
      'tree',
      [`repos/${this.repository}/git/trees/${tree.sha}?recursive=1`],
      z.object({
        sha: z.literal(tree.sha),
        truncated: z.literal(false),
        tree: z.array(z.object({ path: z.string(), type: z.string() })),
      }),
    );
    return { tree: raw.sha, paths: raw.tree.filter((item) => item.type !== 'tree').map((item) => item.path) };
  }

  addDocument(base: string, path: string, content: string): string {
    return this.post(
      'trees',
      { base_tree: base, tree: [{ path, mode: '100644', type: 'blob', content }] },
      z.object({ sha: objectId() }),
    ).sha;
  }

  // https://docs.github.com/en/rest/git/commits
  commitDocument(parent: string, tree: string, message: string): string {
    return this.post('commits', { parents: [parent], tree, message }, z.object({ sha: objectId() })).sha;
  }

  matchesCommit(head: string, base: string, tree: string): boolean {
    const commit = this.read(
      'commit',
      [`repos/${this.repository}/git/commits/${head}`],
      z.object({
        sha: z.literal(head),
        parents: z.array(z.object({ sha: objectId() })),
        tree: z.object({ sha: objectId() }),
      }),
    );
    return commit.parents.length === 1 && commit.parents[0]!.sha === base && commit.tree.sha === tree;
  }

  // https://docs.github.com/en/rest/git/refs#create-a-reference
  createBranch(branch: string, sha: string): void {
    const ref = 'refs/heads/' + branch;
    this.post(
      'refs',
      { ref, sha },
      z.object({ ref: z.literal(ref), object: z.object({ sha: z.literal(sha) }) }),
    );
  }

  branchHead(head: string): string | undefined {
    const refs = this.read(
      'refs',
      [`repos/${this.repository}/git/matching-refs/heads/${head}`],
      refsSchema(),
    );
    const ref = refs.find((found) => found.ref === `refs/heads/${head}`);
    return ref?.object.sha;
  }

  openPullRequest(request: PullRequestRequest): PullRequestResult {
    const { head, base, hash } = request;
    const tip = this.branchHead(head);
    if (tip === undefined) return { ok: false, reason: 'la forge ne voit pas la branche de travail' };
    if (tip !== hash) {
      return { ok: false, reason: "la tête de la branche de travail n'est pas le commit livré" };
    }
    const owner = this.repository.split('/')[0] as string;
    const query = [`head=${encodeURIComponent(`${owner}:${head}`)}`, `base=${encodeURIComponent(base)}`];
    const open = this.pages(
      'pulls',
      `repos/${this.repository}/pulls?${query.join('&')}&state=open`,
      z.array(pullSchema()),
    )
      .flat()
      // A branch of the same name in a fork is not the work branch of this repository.
      .filter(
        (pull) =>
          pull.state === 'open' &&
          pull.head.ref === head &&
          pull.head.repo?.full_name === this.repository &&
          pull.base.ref === base,
      )
      .sort((a, b) => a.number - b.number)[0];
    if (open !== undefined) return this.opened(open, request, false);
    const created = this.start(
      'pull request',
      [
        '--method',
        'POST',
        `repos/${this.repository}/pulls`,
        // `-f` is a raw field: a value that starts with `@` is a text, never the name of a file to read (`-F`).
        '-f',
        `head=${head}`,
        '-f',
        `base=${base}`,
        '-f',
        `title=${request.title}`,
        '-f',
        `body=${request.body}`,
        '-F',
        `draft=${request.draft === true}`,
      ],
      true,
    );
    if (created.status !== 0) return { ok: false, reason: refusal(created.out) };
    return this.opened(this.parse('pull request', created.out, pullSchema()), request, true);
  }

  /** The pull request the forge gave, checked against what was asked. */
  private opened(pull: Pull, request: PullRequestRequest, created: boolean): PullRequestResult {
    if (
      pull.state !== 'open' ||
      pull.head.ref !== request.head ||
      pull.head.repo?.full_name !== this.repository ||
      pull.base.ref !== request.base ||
      pull.html_url !== `https://github.com/${this.repository}/pull/${pull.number}`
    ) {
      throw new Error(failure('pull request'));
    }
    if (pull.draft !== (request.draft === true))
      return {
        ok: false,
        reason: pull.draft
          ? 'une pull request en brouillon est ouverte pour cette tête'
          : 'la forge ne confirme pas le brouillon demandé',
      };
    if (pull.head.sha !== request.hash) {
      return { ok: false, reason: "la tête de la branche de travail n'est pas le commit livré" };
    }
    // The delivery journal commits to the complete raw Markdown. Never repair an author's edit.
    if (pull.body !== request.body)
      return { ok: false, reason: 'le corps de la pull request diffère du texte demandé' };
    return { ok: true, number: pull.number, url: pull.html_url, created, author: pull.user.login };
  }

  /**
   * Every page of the list at `path`, as `gh api --paginate --slurp` gives them. 30 is the page GitHub serves by default,
   * said here because `gh` asks for 100 otherwise, which GitHub answers with HTTP 502 for a run of some hundred jobs.
   */
  private pages<T>(method: string, path: string, page: z.ZodType<T>): T[] {
    const sized = `${path}${path.includes('?') ? '&' : '?'}per_page=30`;
    return this.read(method, ['--paginate', '--slurp', sized], z.array(page).min(1));
  }

  /** Runs `api <args>`; its output is read as JSON and checked by `schema`. */
  private read<T>(method: string, args: string[], schema: z.ZodType<T>): T {
    return this.parse(method, this.start(method, args).out, schema);
  }

  /** What a call printed, read as JSON and checked by `schema`. */
  private parse<T>(method: string, out: string, schema: z.ZodType<T>): T {
    let json: unknown;
    try {
      json = JSON.parse(out);
    } catch {
      // Not JSON: nothing was parsed, and the schema below refuses `undefined` with the message of the method.
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new Error(failure(method));
    return parsed.data;
  }

  /**
   * Runs `api <args>`; a program that did not run to its end throws, and so does one that exited with a non-zero code,
   * unless `refusable`: its exit code is then given back.
   */
  private start(method: string, args: string[], refusable = false, input?: string): ClientAnswer {
    const finished = runToEnd(
      this.program,
      [...this.prefix, 'api', ...args],
      this.cwd,
      closedEnvironment(this.host, {}),
      input,
    );
    if (finished === undefined) throw new Error(failure(method));
    if (finished.status !== 0 && !refusable) {
      const message = failure(method, finished.status);
      throw isSilence(finished, this.answered) ? new Unanswered(message) : new Error(message);
    }
    if (finished.status === 0) this.answered = true;
    return finished;
  }
}

/**
 * Why the forge refused a new pull request, from the answer of the client (GitHub, « Create a pull request », 422): the
 * destination already holds every commit of the head, merged or not, or another refusal. Nothing of the answer is kept.
 */
function refusal(out: string): PullRequestRefusal {
  let json: unknown;
  try {
    json = JSON.parse(out);
  } catch {
    // Not JSON: an answer that names nothing, read as a refusal of the forge.
  }
  const parsed = z.object({ errors: z.array(z.object({ message: z.string() })) }).safeParse(json);
  const merged =
    parsed.success && parsed.data.errors.some(({ message }) => message.startsWith('No commits between '));
  return merged ? 'la destination contient déjà le commit livré' : 'la forge a refusé la pull request';
}

/** What the client printed, and the code it ended with. */
type ClientAnswer = NonNullable<ReturnType<typeof runToEnd>>;

/** What `gh` says when no connection was made or it was cut: its own sentence, those of Go, and the status a proxy failed with. */
const NO_CONNECTION = [
  /error connecting to |\bEOF$|unexpected end of JSON input/m,
  /connection (refused|reset by peer|timed out|lost)|operation timed out|broken pipe/,
  /network is (unreachable|down)|no route to host/,
  /i\/o timeout|handshake timeout|deadline exceeded|GOAWAY|stream error|server closed idle connection/,
  /: (Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout|Too Many Requests|Request Timeout)/,
];

/** A certificate that is not accepted, or a proxy that refuses: Go gives its status in words alone. */
const REFUSED = /certificate|: (Proxy Authentication Required|Unauthorized|Forbidden|Not Found)/;

/**
 * Whether the client failed because the forge gave no answer. `gh api` ends its words with the status of
 * an answer, `gh: Not Found (HTTP 404)` or `gh: HTTP 502`: a server that failed (5xx) and a request made too soon
 * after others (408, 429, or a text that names the limit) can be asked again, every other status is a refusal.
 *
 * Some answers leave no status: a body cut on its way, a 502 that is not the JSON it says. As for git (`isSilence` of
 * git-repository.ts), `answered` decides without knowing each word: once the forge has answered this process, a failure
 * without a status is the network. Before, only the words known here are, and any other stops. `REFUSED` always does. The words were read on gh 2.108.0 in front of a local server (docs/design/journal/494.md).
 * https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
 */
function isSilence({ status, err }: ClientAnswer, answered: boolean): boolean {
  if (status !== REQUEST_FAILED) return false;
  const code = /HTTP (\d{3})\)?$/m.exec(err)?.[1];
  if (code !== undefined) return /5\d\d|408|429/.test(code) || /rate limit/i.test(err);
  return !REFUSED.test(err) && (answered || NO_CONNECTION.some((known) => known.test(err)));
}

/** What `ask` gives, or 'unanswered' when the forge said nothing. A refusal still throws. */
function orSilence<T>(ask: () => T): T | 'unanswered' {
  try {
    return ask();
  } catch (error) {
    if (error instanceof Unanswered) return 'unanswered';
    throw error;
  }
}

/** The one message of a method; the exit code is the only thing of the program it holds. */
function failure(method: string, code?: number): string {
  return `the forge did not answer: ${method}${code === undefined ? '' : ` (exit code ${code})`}`;
}
