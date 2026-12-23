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
 * The waits for a limit that gives no time, one after the other. source: "Otherwise, wait for at least one minute before
 * retrying. If your request continues to fail due to a secondary rate limit, wait for an exponentially increasing amount
 * of time between retries, and throw an error after a specific number of retries" (the page below). They end once they
 * have lasted an hour, which is the longest a limit that gives its time lasts.
 */
const UNSAID_MS = [1, 2, 4, 8, 16, 32].map((minutes) => minutes * 60_000);
/** source: the test of GitHub's own client, @octokit/plugin-throttling 11.0.5 (dist-src/index.js). */
const SECONDARY = /\bsecondary rate\b/i;

/** The clock of a job that has the time to wait for a limit of GitHub to end: an hour at most. */
export interface Waiting {
  readonly clock: () => Date;
  readonly wait: (ms: number) => Promise<unknown>;
}

/** An answer of GitHub, and whether it says that a limit was met without saying until when. */
interface Answer {
  readonly response: Response;
  readonly body?: unknown;
  readonly unsaid?: boolean;
}

/**
 * How long GitHub asks to wait, undefined when it answered no, which asking again does not change; `rest` are the
 * waits this call has left for a limit that gives no time.
 * source: "Rate limits for the REST API", docs.github.com: a limit is a 403 or a 429 with `retry-after` in seconds, or
 * with `x-ratelimit-remaining: 0` and the second of `x-ratelimit-reset`, or with neither and a message that names it.
 */
function pauseOf({ response, unsaid }: Answer, now: Date, rest: Iterator<number>): number | undefined {
  const { status, headers } = response;
  const second = (name: string): number | undefined => {
    const [text] = /^\d+$/.exec(String(headers.get(name))) ?? [];
    return text === undefined ? undefined : Number(text);
  };
  const after = second('retry-after');
  if (after !== undefined) return after * 1000;
  const spent = (status === 403 || status === 429) && headers.get('x-ratelimit-remaining') === '0';
  const reset = spent ? second('x-ratelimit-reset') : undefined;
  // A second more: the one it names has to be over.
  if (reset !== undefined) return Math.max(reset * 1000 - now.getTime(), 0) + 1000;
  return unsaid ? rest.next().value : undefined;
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

  /** The answer GitHub gives, once every limit it met is over: the time limit of the job bounds the wait. */
  private async get(path: string): Promise<unknown> {
    const rest = UNSAID_MS.values();
    for (;;) {
      const answer = await this.ask(path);
      const { status } = answer.response;
      if (status === 200) return answer.body;
      const ms = this.waiting && pauseOf(answer, this.waiting.clock(), rest);
      if (ms === undefined) throw new BandsRefusal('METRIC_UNREAD', `status ${status}`);
      await this.waiting!.wait(ms);
    }
  }

  private async ask(path: string): Promise<Answer> {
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
      if (response.status === 200) return { response, body: await response.json() };
      // The message is read to know a limit from a refusal, and is not repeated.
      const text = await response.text();
      return {
        response,
        unsaid: response.status === 429 || (response.status === 403 && SECONDARY.test(text)),
      };
    } catch {
      // The text of the error is not repeated: it can carry the address and what the network answered.
      throw new BandsRefusal('METRIC_UNREAD', 'network');
    }
  }
}
