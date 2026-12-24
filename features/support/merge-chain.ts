import assert from 'node:assert/strict';
import { parse } from 'yaml';
import {
  type Scenario,
  HEAD,
  MERGED,
  MERGED_AT,
  OTHER_MERGED,
  decide,
  gitHub,
  page,
} from '../../tools/workflow-programs/features/steps/fixtures.js';
import { type ReceiptPolicy, RECEIPT_POLICY } from '../../tools/workflow-programs/src/domain/receipt.js';
import { PostMergeError } from '../../tools/workflow-programs/src/domain/refusal.js';
import { MemoryAttestation } from '../../tools/workflow-programs/src/infrastructure/memory-attestation.js';
import { MemoryForge } from '../../tools/workflow-programs/src/infrastructure/memory-forge.js';
import { runProgram } from '../../tools/workflow-programs/src/main.js';

/**
 * The merge chain of pipeline-after-merge.yml, played on the host (docs/design/journal/407.md): the conditions of its
 * jobs are decided as GitHub decides them, each job hands the next what its YAML names, and the program that it starts
 * runs in process through the entry of tools/workflow-programs, over a GitHub and a verifier in memory. What the two jobs
 * after the merge do to each issue and each commit is judged by after-merge.feature there. The clock moves only when a
 * program waits. Nothing reaches GitHub.
 */
export interface Step {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
export interface Job {
  needs?: string | string[];
  if?: string;
  'timeout-minutes'?: number;
  concurrency?: { group: string; queue: string };
  environment?: unknown;
  permissions?: unknown;
  outputs?: Record<string, string>;
  steps?: Step[];
}
export interface Ended {
  result: string;
  outputs: Record<string, string>;
}
export type Results = Record<string, Ended>;

export const jobsOf = (workflow: string): Record<string, Job> =>
  (parse(workflow) as { jobs: Record<string, Job> }).jobs;

/** A copy of the workflow with one text replaced; the text must be in it, and `occurrence` counts from the first. */
export function copyWith(yaml: string, find: string, replace: string, occurrence = 1): string {
  let at = -1;
  for (let seen = 0; seen < occurrence; seen += 1) {
    at = yaml.indexOf(find, at + 1);
    assert.notEqual(at, -1, `the committed workflow no longer has, ${occurrence} time(s): ${find}`);
  }
  return yaml.slice(0, at) + replace + yaml.slice(at + find.length);
}

/**
 * The words a condition of these jobs may hold: `!cancelled()`, a path of `github`, the result or an output of a job
 * it needs, whether one of those jobs ended in a result, a quoted text, a number, `==`, `!=`, `&&`, `||` and brackets.
 * Any other word is refused, not guessed.
 */
const ONE_ENDED = /^contains\(needs\.\*\.result, '([a-z]+)'\)$/;
const WORD =
  /\s+|!cancelled\(\)|contains\(needs\.\*\.result, '[a-z]+'\)|github(?:\.[a-z_]+)+|needs\.[a-z-]+\.(?:result|outputs\.[a-z_]+)|'[^']*'|\d+|==|!=|&&|\|\||[()]/y;

const needsOf = (job: Job | undefined): string[] =>
  typeof job?.needs === 'string' ? [job.needs] : (job?.needs ?? []);

/** Every job before this one in the chain of `needs`. */
function ancestors(jobs: Record<string, Job>, name: string): string[] {
  const seen = new Set<string>();
  const walk = (of: string): void => {
    for (const need of needsOf(jobs[of])) if (!seen.has(need)) (seen.add(need), walk(need));
  };
  walk(name);
  return [...seen];
}

/** What a path of the context `github` holds, or nothing. */
export const atPath = (from: unknown, path: string[]): unknown =>
  path.reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], from);

/** Whether the condition of a job, or of one of its steps, holds. It reads only the jobs that the job needs. */
function holds(condition: string, needs: readonly string[], github: unknown, done: Results): boolean {
  let js = '';
  WORD.lastIndex = 0;
  while (WORD.lastIndex < condition.length) {
    const start = WORD.lastIndex;
    const word = WORD.exec(condition)?.[0];
    assert.ok(
      word !== undefined,
      `the condition holds a word this scenario cannot decide: ${condition.slice(start)}`,
    );
    if (/^\s+$/.test(word)) js += ' ';
    else if (word === '!cancelled()') js += 'true';
    else if (word.startsWith('contains(')) {
      const result = ONE_ENDED.exec(word)?.[1];
      js += String(needs.some((name) => done[name]?.result === result));
    } else if (word.startsWith('github.')) {
      js += JSON.stringify(atPath(github, word.split('.').slice(1)) ?? '');
    } else if (word.startsWith('needs.')) {
      const [, needed, kind, output] = word.split('.') as [string, string, string, string?];
      assert.ok(needs.includes(needed), `the condition reads the job ${needed}, which the job does not need`);
      const need = done[needed] as Ended;
      js += JSON.stringify(kind === 'result' ? need.result : (need.outputs[output as string] ?? ''));
    } else js += word === '==' || word === '!=' ? ` ${word} ` : word;
  }
  // Loose equality is GitHub's: a text and a number compare as numbers; two texts compare as they are.
  return condition === '' || new Function(`return (${js});`)() === true;
}

/**
 * Whether a job runs. Without a function of status in its condition, GitHub adds `success()`, which it decides over
 * every job before it in the chain of `needs`, not over the jobs it names alone: a job skipped two links up skips a
 * job with no function of status, even when the job it needs succeeded (actions/runner#2205; "Using conditions to
 * control job execution", docs.github.com). `!cancelled()` holds: no run here is cancelled. A job reads only the jobs
 * it needs. `==` compares two texts as they are, and a number with a text as numbers ("Operators", docs.github.com);
 * an output a job did not write is the empty text.
 */
export function runs(jobs: Record<string, Job>, name: string, github: unknown, done: Results): boolean {
  const job = jobs[name] as Job;
  const condition = (job.if ?? '').trim();
  const implicit = !/\b(?:success|failure|always|cancelled)\(\)/.test(condition);
  if (implicit && !ancestors(jobs, name).every((before) => done[before]?.result === 'success')) return false;
  return holds(condition, needsOf(job), github, done);
}

/** How a job ends, given what the jobs before it wrote. */
export type Ends = (name: string, job: Job, done: Results) => Ended | Promise<Ended>;

/** The jobs that run, in the order of the file; `kept` holds the jobs a re-run of failed jobs does not run again. */
export async function chain(
  workflow: string,
  github: unknown,
  kept: Results,
  ends: Ends,
): Promise<{ ran: string[]; done: Results }> {
  const jobs = jobsOf(workflow);
  const done: Results = { ...kept };
  const ran: string[] = [];
  for (const [name, job] of Object.entries(jobs)) {
    if (name in kept) continue;
    if (runs(jobs, name, github, done)) {
      ran.push(name);
      done[name] = await ends(name, job, done);
    } else {
      done[name] = { result: 'skipped', outputs: {} };
    }
  }
  return { ran, done };
}

/** What the program of a job did. */
export interface Ran {
  code: number;
  stdout: string[];
  stderr: string[];
  outputs: string;
  /** `token METHOD path`, in order. */
  calls: string[];
  /** Each write, with the token that asked for it. */
  writes: { token: string; call: string; body: unknown }[];
  /** `[subject, identity, predicate type]` of each verification. */
  verified: [string, string, string][];
  /** How long the program waited, each time, in minutes. */
  waits: number[];
}

export interface Given {
  policy?: Partial<ReceiptPolicy>;
  /** What the verifier answers for the scenario; by default its receipts, by predicate type. */
  verify?: (subject: string, identity: string, type: string) => Promise<unknown>;
}

/** GitHub answers a check run with the conclusion it was posted with. */
const pickConclusion = (body: unknown): { conclusion: unknown } => ({
  conclusion: (body as { conclusion: unknown }).conclusion,
});

/** The step that makes the merge in git (features/descriptive/rattle-surface.feature): what it gives is in the scenario. */
export const MERGED_IN_GIT = 'python3 -I rattle/surface.py merged "$HEAD_SHA" "$GITHUB_SHA"';
const COMMAND = /^node tools\/workflow-programs\/src\/cli\.ts ([a-z]+)$/;

const ONE_PULL = /^\/repos\/o\/r\/pulls\/\d+$/;

/** The start of the gate on a commit that the chain merged. */
const GATE_START = 'POST /repos/o/r/actions/workflows/gate-push.yml/dispatches';
/** What GitHub answers the jobs after the merge: it links no issue to the pull request, and the gate has not run yet. */
const AFTER_MERGE = {
  'POST /graphql': {
    data: {
      repository: {
        pullRequest: {
          merged: true,
          mergedAt: MERGED_AT,
          mergedBy: { login: 'github-actions' },
          closingIssuesReferences: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
        },
      },
    },
  },
  [GATE_START]: null,
  [page(`/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${OTHER_MERGED}`)]: { workflow_runs: [] },
};

/** Runs the program a job names, in process, with the variables of its step. */
export async function runNamed(
  program: string,
  scenario: Scenario,
  environment: Record<string, string | undefined>,
  given: Given = {},
): Promise<Ran> {
  const ran: Ran = {
    code: -1,
    stdout: [],
    stderr: [],
    outputs: '',
    calls: [],
    writes: [],
    verified: [],
    waits: [],
  };
  let now = Date.UTC(2026, 11, 24);
  const forge = new MemoryForge({ ...AFTER_MERGE, ...gitHub(scenario), ...scenario.answers });
  const attestation = new MemoryAttestation(scenario.receipts);
  // GitHub gives a pull request as merged, by the commit it answered, once it answered its merge.
  let merged = { by: '', sha: MERGED };
  ran.code = await runProgram({
    operands: [program],
    environment,
    forge: (token) => ({
      request: async (method, path, body) => {
        ran.calls.push(`${token} ${method} ${path}`);
        if (method !== 'GET' && path !== '/graphql')
          ran.writes.push({ token, call: `${method} ${path}`, body });
        const answer = await forge.request(method, path, body);
        if (method === 'PUT') merged = { by: path, sha: (answer as { sha: string }).sha };
        if (method === 'POST') return { ...(answer as object), ...pickConclusion(body) };
        return method === 'GET' && ONE_PULL.test(path) && merged.by === `${path}/merge`
          ? { ...(answer as object), merged: true, merge_commit_sha: merged.sha }
          : answer;
      },
    }),
    verifier: {
      verify: (subject, identity, type) => {
        ran.verified.push([subject, identity, type]);
        return (given.verify ?? attestation.verify.bind(attestation))(subject, identity, type);
      },
    },
    decide,
    read: () => JSON.stringify(scenario.event),
    append: (_path, text) => (ran.outputs += text),
    stdout: (line) => ran.stdout.push(line),
    stderr: (line) => ran.stderr.push(line),
    clock: () => now,
    wait: (ms) => {
      ran.waits.push(ms / 60_000);
      now += ms;
      return Promise.resolve();
    },
    policy: { ...RECEIPT_POLICY, ...given.policy },
  });
  return ran;
}

const outputsOf = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

/** What GitHub gives a job of the jobs it needs, as the text of one variable. */
const ALL_NEEDS = 'toJSON(needs)';

/** A text with the value of each `${{ path }}` in it, for the paths these jobs read. */
function expression(text: string, read: (path: string) => string | undefined): string {
  const unread = (): never => assert.fail(`an expression this scenario cannot read: ${text}`);
  const valued = text.replace(
    /\$\{\{ ([a-z_.-]+|toJSON\(needs\)) \}\}/gi,
    (_, path: string) => read(path) ?? unread(),
  );
  return valued.includes('${{') ? unread() : valued;
}

/**
 * What a run of the chain did: the jobs that ran, what each program did, how each job ended, and the variables that its
 * step was given.
 */
export interface Played {
  ran: string[];
  done: Results;
  programs: Record<string, Ran>;
  given: Record<string, Record<string, string>>;
}

const STEP_OUTPUT = /^steps\.([a-z]+)\.outputs\.([a-z_]+)$/;
const NEED_OUTPUT = /^needs\.([a-z-]+)\.outputs\.([a-z_]+)$/;

/** The context `github` of a run: a dispatch names its branch, and GitHub serves any other event from main. */
export const contextOf = ({ event, environment }: Scenario): Record<string, unknown> => ({
  run_attempt: environment['GITHUB_RUN_ATTEMPT'],
  event_name: Object.hasOwn(event as object, 'inputs') ? 'workflow_dispatch' : 'workflow_run',
  ref: (event as { ref?: string }).ref ?? 'refs/heads/main',
  event,
});

/** How a job that is not played ended: GitHub cancelled it, or its one step failed once it had written its outputs. */
export type Stopped = 'cancelled' | { wrote: string };

/**
 * Plays one run of the chain on a scenario. `before` changes what GitHub answers just before a job runs: the races
 * between the decision and the jobs that act on it. `stopped` holds the jobs that are not played, and how each ended:
 * GitHub cancels one before it starts, since its queue is full or a person stops it; one of another program failed.
 */
export async function play(
  workflow: string,
  scenario: Scenario,
  given: Given = {},
  before: Readonly<Record<string, (scenario: Scenario) => void>> = {},
  stopped: Readonly<Record<string, Stopped>> = {},
): Promise<Played> {
  const programs: Record<string, Ran> = {};
  const variables: Record<string, Record<string, string>> = {};
  const runner = Object.fromEntries(
    Object.entries(scenario.environment).filter(([name]) => name.startsWith('GITHUB_')),
  );
  const github = contextOf(scenario);
  const { ran, done } = await chain(workflow, github, {}, async (name, job, results) => {
    before[name]?.(scenario);
    const end = stopped[name];
    if (end === 'cancelled') return { result: end, outputs: {} };
    const started = (job.steps ?? []).find((step) => COMMAND.test(step.run ?? ''));
    assert.ok(started !== undefined, `the job ${name} starts no program`);
    const stepOutputs: Record<string, Record<string, string>> = { token: { token: 'app-token' } };
    const inGit = (job.steps ?? []).find((step) => step.run === MERGED_IN_GIT);
    if (inGit !== undefined)
      stepOutputs[inGit.id ?? ''] = holds(inGit.if ?? '', needsOf(job), github, results)
        ? {
            run_surface: scenario.environment['RUN_SURFACE'] ?? '',
            main_sha: scenario.environment['MAIN_SHA'] ?? '',
            main_surface: scenario.environment['MAIN_SURFACE'] ?? '',
            merged_surface: scenario.environment['MERGED_SURFACE'] ?? '',
          }
        : {};
    const read = (path: string): string | undefined => {
      if (path === 'github.token') return 'job-token';
      if (path === ALL_NEEDS)
        return JSON.stringify(Object.fromEntries(needsOf(job).map((needed) => [needed, results[needed]])));
      const [, step, output] = STEP_OUTPUT.exec(path) ?? [];
      if (step !== undefined)
        return step in stepOutputs ? (stepOutputs[step]?.[output as string] ?? '') : undefined;
      const [, needed, written] = NEED_OUTPUT.exec(path) ?? [];
      return needed === undefined ? undefined : (results[needed]?.outputs[written as string] ?? '');
    };
    const readAll = (texts: Record<string, string> = {}): Record<string, string> =>
      Object.fromEntries(Object.entries(texts).map(([key, value]) => [key, expression(value, read)]));
    if (end !== undefined) {
      stepOutputs[started.id ?? ''] = outputsOf(end.wrote);
      return { result: 'failure', outputs: readAll(job.outputs) };
    }
    const step = (variables[name] = readAll(started.env));
    const program = COMMAND.exec(started.run as string)?.[1] as string;
    const did = await runNamed(program, scenario, { ...runner, ...step }, given);
    programs[name] = did;
    stepOutputs[started.id ?? ''] = outputsOf(did.outputs);
    return { result: did.code === 0 ? 'success' : 'failure', outputs: readAll(job.outputs) };
  });
  return { ran, done, programs, given: variables };
}

/** The start of a new run of the chain. */
export const NEW_RUN = 'POST /repos/o/r/actions/workflows/pipeline-after-merge.yml/dispatches';

/** The conclusions the chain posted on the head, with the token of the App alone, or `nothing`. */
export function postedBy({ programs }: Played): string {
  const writes = Object.values(programs).flatMap((ran) => ran.writes);
  const posts = writes.filter(
    ({ call }) => call.startsWith('POST ') && ![NEW_RUN, GATE_START].includes(call),
  );
  for (const post of posts) {
    assert.equal(`${post.token} ${post.call}`, 'app-token POST /repos/o/r/check-runs');
    assert.equal((post.body as { head_sha: string }).head_sha, HEAD);
  }
  return posts.map(({ body }) => (body as { conclusion: string }).conclusion).join(' ') || 'nothing';
}

/** The pull request that the chain merged, or none: one merge at most, asked with the token of the job, its head pinned. */
export function mergedBy({ programs }: Played): string {
  const merges = Object.values(programs)
    .flatMap((ran) => ran.writes)
    .filter(({ call }) => call.startsWith('PUT '));
  if (merges.length === 0) return 'none';
  const number = /^PUT \/repos\/o\/r\/pulls\/(\d+)\/merge$/.exec(merges[0]?.call as string)?.[1];
  assert.deepEqual(merges, [
    {
      token: 'job-token',
      call: `PUT /repos/o/r/pulls/${number}/merge`,
      body: { sha: HEAD, merge_method: 'squash' },
    },
  ]);
  return `#${number}`;
}

/** The words that a job after the merge was given by one variable of its step, or `none` when it did not run. */
export const givenTo = ({ given }: Played, job: string, variable: string): string =>
  given[job]?.[variable]?.trim() ?? 'none';

/** The new run that the chain started: its number and the wait before it, or `none`. One at most, on the file of main. */
export function startedBy({ programs }: Played): string {
  const starts = Object.values(programs).flatMap(({ writes, waits }) =>
    writes.filter(({ call }) => call === NEW_RUN).map(({ token, body }) => ({ token, body, waits })),
  );
  const [start, ...others] = starts;
  if (start === undefined) return 'none';
  const { ref, inputs } = start.body as { ref: string; inputs: { run: string } };
  assert.deepEqual([start.token, ref, others], ['job-token', 'main', []]);
  return `run ${inputs.run} ${start.waits.length === 0 ? 'at once' : `after ${start.waits.join(' and ')} min`}`;
}

/** What a verification of a receipt answers in a scenario; `raw` is the JSON gh printed, `crash` a failure of its own. */
export type Verification = { results: unknown } | { raw: string } | { refuse: string } | { crash: string };

export async function answered(verification: Verification): Promise<unknown> {
  if ('refuse' in verification) throw new PostMergeError(verification.refuse);
  if ('crash' in verification) throw new Error(verification.crash);
  return 'raw' in verification ? (JSON.parse(verification.raw) as unknown) : verification.results;
}
