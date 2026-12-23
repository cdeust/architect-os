// The real `CiRuns` adapter (journal, §406): the runs GitHub Actions kept of this repository, read with the token of the
// job. It only sends GET requests to one host, follows no redirect, and gives back typed fields. An answer it cannot
// read whole is a refusal by name, never a shorter list: a missing page would read as fewer failures.
import { z } from 'zod';
import { BandsRefusal } from '../domain/bands.js';
import type { GateJob, GateRun } from '../domain/gate-runs.js';
import type { CiRuns } from '../domain/ports.js';

const REPOSITORY = 'https://api.github.com/repos/cdeust/architect-os/actions';
/** source: docs.github.com/en/rest/actions/workflow-runs: 100 entries a page, 1,000 results for a filtered search. */
const PAGE = 100;
const SEARCH_MAX = 1000;

/**
 * How long one call waits for GitHub in all, an hour, whatever GitHub says and however often: as long as the longest limit
 * that gives its end. The limit of the hour itself is waited for beside it, since it ends by itself.
 */
const WAIT_MS = 3_600_000;
/**
 * The first wait for a limit that gives no time; each one after it is twice as long, up to what is left of the hour.
 * source: "Otherwise, wait for at least one minute before retrying. If your request continues to fail due to a secondary
 * rate limit, wait for an exponentially increasing amount of time between retries, and throw an error after a specific
 * number of retries" (the page below).
 */
const UNSAID_MS = 60_000;
/** source: the same page: 1,000 requests an hour for each repository with the token of a job, 3.6 seconds each. */
const PAUSE_MS = 4_000;
/** source: the test of GitHub's own client, @octokit/plugin-throttling 11.0.5 (dist-src/index.js). */
const SECONDARY = /\bsecondary rate\b/i;

/** The clock of a job that has the time to wait for GitHub. */
export interface Waiting {
  readonly clock: () => Date;
  readonly wait: (ms: number) => Promise<unknown>;
}

/** What GitHub answered in place of a body; undefined when nothing came that could be read. */
type Refused = { readonly response: Response; readonly text: string } | undefined;

/** How long one call still waits for GitHub. */
class Patience {
  private until: number;
  private unsaid = UNSAID_MS;

  constructor(private readonly clock: () => Date) {
    this.until = clock().getTime() + WAIT_MS;
  }

  /**
   * How long to wait before the call is made again; undefined when GitHub answered no, which asking again does not
   * change, or when the wait would pass the hour of this call.
   * source: "Rate limits for the REST API", docs.github.com: a limit is a 403 or a 429 with `retry-after` in seconds, or
   * with `x-ratelimit-remaining: 0` and the second of `x-ratelimit-reset`, or with neither and a message that names it.
   */
  pause(refused: Refused): number | undefined {
    const now = this.clock().getTime();
    const reset = refused && resetOf(refused.response);
    if (reset !== undefined) {
      // A second more: the one it names has to be over.
      const ms = Math.max(reset * 1000 - now, 0) + 1000;
      this.until += ms;
      return ms;
    }
    const left = this.until - now;
    const ms = this.asked(refused, left);
    return left > 0 && ms <= left ? ms : undefined;
  }

  /** The wait that this answer asks for, which has no end when GitHub answered no. */
  private asked(refused: Refused, left: number): number {
    if (refused === undefined) return PAUSE_MS;
    const { response, text } = refused;
    const after = secondsOf(response, 'retry-after');
    if (after !== undefined) return after * 1000;
    const { status } = response;
    if (status === 429 || (status === 403 && SECONDARY.test(text))) {
      const ms = Math.min(this.unsaid, left);
      this.unsaid *= 2;
      return ms;
    }
    return status >= 500 ? PAUSE_MS : Infinity;
  }
}

/** A header that is a whole number of seconds. */
function secondsOf({ headers }: Response, name: string): number | undefined {
  const [text] = /^\d+$/.exec(String(headers.get(name))) ?? [];
  return text === undefined ? undefined : Number(text);
}

/** The second at which the limit of the hour ends, when it is the one that was met. */
function resetOf(response: Response): number | undefined {
  if (secondsOf(response, 'retry-after') !== undefined) return undefined;
  const { status, headers } = response;
  const spent = (status === 403 || status === 429) && headers.get('x-ratelimit-remaining') === '0';
  return spent ? secondsOf(response, 'x-ratelimit-reset') : undefined;
}

const id = () => z.int().positive().transform(String);
const nullable = () => z.string().nullable();

const runSchema = () =>
  z
    .object({
      id: id(),
      head_sha: z.string().regex(/^[0-9a-f]{40}$/),
      head_branch: nullable(),
      head_repository: z.object({ full_name: z.string() }).nullable(),
      event: z.string(),
      created_at: z.iso.datetime(),
      updated_at: z.iso.datetime(),
      status: z.string(),
      conclusion: nullable(),
      run_attempt: z.int().min(1),
    })
    .transform((run): GateRun => ({
      id: run.id,
      sha: run.head_sha,
      repository: run.head_repository?.full_name ?? '',
      branch: run.head_branch ?? '',
      event: run.event,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
      status: run.status,
      conclusion: run.conclusion,
      attempts: run.run_attempt,
    }));

const jobSchema = () =>
  z
    .object({
      name: z.string(),
      run_attempt: z.int().min(1),
      conclusion: nullable(),
      runner_id: z.int().nullable(),
      started_at: z.iso.datetime(),
      completed_at: z.iso.datetime().nullable(),
      steps: z.array(z.object({ name: z.string(), conclusion: nullable() })),
    })
    .transform((job): GateJob => ({
      name: job.name,
      attempt: job.run_attempt,
      conclusion: job.conclusion,
      runner: job.runner_id ?? 0,
      startedAt: job.started_at,
      completedAt: job.completed_at,
      steps: job.steps,
    }));

const secondOf = (day: string, time: string): number => Date.parse(`${day}T${time}Z`) / 1000;
/** The time of a second, as GitHub writes and compares it. */
const timeOf = (second: number): string => new Date(second * 1000).toISOString().replace('.000Z', 'Z');

export class GithubCi implements CiRuns {
  constructor(
    private readonly fetchFn: typeof fetch,
    private readonly token: string,
    private readonly timeoutMs: number,
    /** Without it, a limit is a refusal said at once: a person waits, or a job that ends before the limit does. */
    private readonly waiting?: Waiting,
  ) {}

  async runs(workflow: string, from: string, to: string): Promise<readonly GateRun[]> {
    const found = await this.search(workflow, secondOf(from, '00:00:00'), secondOf(to, '23:59:59'));
    // A run created while the pages are read moves the others by one: the last of a page is the first of the next too.
    return [...new Map(found.map((run) => [run.id, run])).values()];
  }

  /** The runs created from one second to another: in two halves when they are more than one search gives, and so on. */
  private async search(workflow: string, first: number, last: number): Promise<GateRun[]> {
    const path = `/workflows/${workflow}/runs?created=${timeOf(first)}..${timeOf(last)}`;
    const found = await this.all(path, 'workflow_runs', runSchema(), SEARCH_MAX);
    if (found !== undefined) return found;
    if (first === last) throw new BandsRefusal('METRIC_UNREAD', 'too many results');
    const middle = Math.floor((first + last) / 2);
    const earlier = await this.search(workflow, first, middle);
    return [...earlier, ...(await this.search(workflow, middle + 1, last))];
  }

  async conclusion(run: string, attempt: number): Promise<string | null> {
    const answer = await this.get(`/runs/${run}/attempts/${attempt}`);
    return this.read(z.object({ conclusion: nullable() }), answer).conclusion;
  }

  async jobs(run: string): Promise<readonly GateJob[]> {
    return (await this.all(`/runs/${run}/jobs?filter=all`, 'jobs', jobSchema(), Infinity))!;
  }

  /** Every page of a list, whose length must be the one GitHub announces; undefined when it announces more than `most`. */
  private async all<T>(
    path: string,
    key: string,
    schema: z.ZodType<T>,
    most: number,
  ): Promise<T[] | undefined> {
    const entries: T[] = [];
    for (let page = 1; ; page++) {
      const answer = await this.get(`${path}&per_page=${PAGE}&page=${page}`);
      const { total_count: total } = this.read(z.object({ total_count: z.int().min(0) }), answer);
      if (total > most) return undefined;
      const read = this.read(z.object({ [key]: z.array(schema) }), answer)[key] as T[];
      entries.push(...read);
      if (read.length === PAGE && entries.length < total) continue;
      if (entries.length !== total) throw new BandsRefusal('METRIC_UNREAD', 'incomplete list');
      return entries;
    }
  }

  private read<T>(schema: z.ZodType<T>, answer: unknown): T {
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw new BandsRefusal('METRIC_UNREAD', 'unexpected shape');
    return parsed.data;
  }

  /** The answer GitHub gives. A job that has the time asks again what GitHub did not answer, for an hour. */
  private async get(path: string): Promise<unknown> {
    const patience = this.waiting && new Patience(this.waiting.clock);
    for (;;) {
      const answer = await this.ask(path);
      if (answer && 'body' in answer) return answer.body;
      const ms = patience?.pause(answer);
      if (ms === undefined)
        throw new BandsRefusal('METRIC_UNREAD', answer ? `status ${answer.response.status}` : 'network');
      await this.waiting!.wait(ms);
    }
  }

  private async ask(path: string): Promise<{ readonly body: unknown } | Refused> {
    try {
      const response = await this.fetchFn(REPOSITORY + path, {
        redirect: 'error',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${this.token}`,
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status === 200) return { body: await response.json() };
      // The message is read to know a limit from a refusal, and is not repeated.
      return { response, text: await response.text() };
    } catch {
      // The text of the error is not kept: it can carry the address and what the network answered.
      return undefined;
    }
  }
}
