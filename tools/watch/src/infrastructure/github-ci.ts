// The real `CiRuns` adapter (journal, §406): the runs GitHub Actions kept of this repository, read with the token of the
// job. It only sends GET requests to one host, follows no redirect, and gives back typed fields. An answer it cannot
// read whole is a refusal by name, never a shorter list: a missing page would read as fewer failures.
import { z } from 'zod';
import { BandsRefusal } from '../domain/bands.js';
import type { Decide } from '../domain/decision.js';
import type { GateJob, GateRun } from '../domain/gate-runs.js';
import type { CiRuns } from '../domain/ports.js';

const REPOSITORY = 'https://api.github.com/repos/cdeust/architect-os/actions';
/** source: docs.github.com/en/rest/actions/workflow-runs: 100 entries a page, 1,000 results for a filtered search. */
const PAGE = 100;
const SEARCH_MAX = 1000;
/**
 * GitHub's documented default for "List jobs for a workflow run". On 28 December 2026,
 * gate-push run 51849517033 gave HTTP 502 at 100 and 50 jobs per page, then all 210
 * jobs at 30. The scan has a separate time budget and keeps its existing request size.
 * https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
 */
export const BAND_READS = { jobsPerPage: 30 } as const;

/**
 * How long one call waits for GitHub, an hour, whatever GitHub says and however often: as long as the longest limit that
 * gives its end. The limit of the hour is waited for beside it, for an hour too: a call lasts two of them at most.
 */
const WAIT_MS = 3_600_000;
/**
 * The first wait for a limit that gives no time; each one after it is twice as long.
 * source: "Otherwise, wait for at least one minute before retrying. If your request continues to fail due to a secondary
 * rate limit, wait for an exponentially increasing amount of time between retries, and throw an error after a specific
 * number of retries" (the page below). The number is that of the waits that end within the hour.
 */
const UNSAID_MS = 60_000;
/**
 * The shortest wait. source: the same page: 1,000 requests an hour for each repository with the token of a job, 3.6
 * seconds each.
 */
const PAUSE_MS = 4_000;
/** source: the test of GitHub's own client, @octokit/plugin-throttling 11.0.5 (dist-src/index.js). */
const SECONDARY = /\bsecondary rate\b/i;

/** The clock of a job that has the time to wait for GitHub, and the decisions of `rattle/github_wait`. */
export interface Waiting {
  readonly clock: () => Date;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly decide: Decide;
}

/** What GitHub answered in place of a body. */
interface Refused {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
}
/** What one request gave: a body, or how to name its absence, with the refusal unless nothing came that could be read. */
type Answer = { readonly body: unknown } | { readonly said: string; readonly refused?: Refused };
const SILENCE = { status: 0, headers: new Headers() };

/** How long one call still waits for GitHub. */
class Patience {
  private until: number;
  private beside = WAIT_MS;
  private unsaid = UNSAID_MS;

  constructor(private readonly waiting: Pick<Waiting, 'clock' | 'decide'>) {
    this.until = waiting.clock().getTime() + WAIT_MS;
  }

  /**
   * How long to wait before the call is made again; undefined when GitHub answered no, or when that wait, which is never
   * made shorter, would pass the time of this call.
   */
  pause(refused: Refused | undefined): number | undefined {
    const { clock, decide } = this.waiting;
    const now = clock().getTime();
    const answered = refused !== undefined;
    const { status, headers } = refused ?? SILENCE;
    const after = secondsOf(headers, 'retry-after');
    const reset = secondsOf(headers, 'x-ratelimit-reset');
    const kind = decide('wait', {
      answered,
      server_error: status >= 500,
      limit: status === 403 || status === 429,
      too_many: status === 429,
      retry_after: after !== undefined,
      spent: headers.get('x-ratelimit-remaining') === '0' && reset !== undefined,
      names_a_limit: answered && SECONDARY.test(refused.text),
    });
    const ms = Math.max(PAUSE_MS, this.asked(kind, Number(after) * 1000, Number(reset) * 1000 - now));
    const facts = { asked_again: kind !== 'never', fits: now + ms <= this.until };
    return decide('patience', facts) === 'waits' ? ms : undefined;
  }

  /** The wait of each kind, from the one GitHub names and from the time left until the second it names. */
  private asked(kind: string, after: number, left: number): number {
    // A second more: the one it names has to be over.
    const reset = left + 1000;
    switch (kind) {
      case 'retry_after':
        return after;
      case 'reset':
        return this.besideTheHour(reset);
      case 'later_of_both':
        return Math.max(after, this.besideTheHour(reset));
      case 'longer':
        this.unsaid *= 2;
        return this.unsaid / 2;
      default:
        return PAUSE_MS;
    }
  }

  /** The limit of the hour ends by itself: its wait is added to the time of the call, for an hour of them in all. */
  private besideTheHour(ms: number): number {
    const added = Math.min(Math.max(ms, PAUSE_MS), this.beside);
    this.beside -= added;
    this.until += added;
    return ms;
  }
}

/** A header that is a whole number of seconds. */
function secondsOf(headers: Headers, name: string): number | undefined {
  const [text] = /^\d+$/.exec(String(headers.get(name))) ?? [];
  return text === undefined ? undefined : Number(text);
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

type ListSource = { source: 'workflow_runs'; workflow: string } | { source: 'jobs'; run: string };
type Location =
  { source: 'attempt'; run: string; attempt: number } | (ListSource & { page: number; perPage: number });

/** A reader that refuses at once, with an optional record of a request GitHub did not answer. */
interface ImmediateReads {
  readonly jobsPerPage?: typeof BAND_READS.jobsPerPage;
  readonly unread?: (facts: Location & { reason: string }) => void;
}

export type ReadPolicy = Waiting | ImmediateReads;

export class GithubCi implements CiRuns {
  private readonly waiting?: Waiting;
  private readonly immediate?: ImmediateReads;

  constructor(
    private readonly fetchFn: typeof fetch,
    private readonly token: string,
    private readonly timeoutMs: number,
    policy: ReadPolicy = {},
  ) {
    if ('wait' in policy) this.waiting = policy;
    else this.immediate = policy;
  }

  async runs(workflow: string, from: string, to: string): Promise<readonly GateRun[]> {
    const found = await this.search(workflow, secondOf(from, '00:00:00'), secondOf(to, '23:59:59'));
    // A run created while the pages are read moves the others by one: the last of a page is the first of the next too.
    return [...new Map(found.map((run) => [run.id, run])).values()];
  }

  /** The runs created from one second to another: in two halves when they are more than one search gives, and so on. */
  private async search(workflow: string, first: number, last: number): Promise<GateRun[]> {
    const path = `/workflows/${workflow}/runs?created=${timeOf(first)}..${timeOf(last)}`;
    const found = await this.all(path, { source: 'workflow_runs', workflow }, runSchema(), SEARCH_MAX);
    if (found !== undefined) return found;
    if (first === last) throw new BandsRefusal('METRIC_UNREAD', 'too many results');
    const middle = Math.floor((first + last) / 2);
    const earlier = await this.search(workflow, first, middle);
    return [...earlier, ...(await this.search(workflow, middle + 1, last))];
  }

  async conclusion(run: string, attempt: number): Promise<string | null> {
    const answer = await this.get(`/runs/${run}/attempts/${attempt}`, { source: 'attempt', run, attempt });
    return this.read(z.object({ conclusion: nullable() }), answer).conclusion;
  }

  async jobs(run: string): Promise<readonly GateJob[]> {
    return (await this.all(`/runs/${run}/jobs?filter=all`, { source: 'jobs', run }, jobSchema(), Infinity))!;
  }

  /** Every page of a list, whose length must be the one GitHub announces; undefined when it announces more than `most`. */
  private async all<T>(
    path: string,
    list: ListSource,
    schema: z.ZodType<T>,
    most: number,
  ): Promise<T[] | undefined> {
    const key = list.source;
    const entries: T[] = [];
    const perPage = key === 'jobs' ? (this.immediate?.jobsPerPage ?? PAGE) : PAGE;
    for (let page = 1; ; page++) {
      const answer = await this.get(`${path}&per_page=${perPage}&page=${page}`, {
        ...list,
        page,
        perPage,
      });
      const { total_count: total } = this.read(z.object({ total_count: z.int().min(0) }), answer);
      if (total > most) return undefined;
      const read = this.read(z.object({ [key]: z.array(schema) }), answer)[key] as T[];
      entries.push(...read);
      if (read.length === perPage && entries.length < total) continue;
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
  private async get(path: string, location: Location): Promise<unknown> {
    const patience = this.waiting && new Patience(this.waiting);
    for (;;) {
      const answer = await this.ask(path);
      if ('body' in answer) return answer.body;
      const ms = patience?.pause(answer.refused);
      if (ms === undefined) {
        // Only identifiers and counts from the request plus a status or 'network'.
        // Never forward a URL, response body, header or exception to the artifact.
        this.immediate?.unread?.({ ...location, reason: answer.said });
        throw new BandsRefusal('METRIC_UNREAD', answer.said);
      }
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
      const { status, headers } = response;
      if (status === 200) return { body: await response.json() };
      // The message is read to know a limit from a refusal, and is not repeated.
      return { said: `status ${status}`, refused: { status, headers, text: await response.text() } };
    } catch {
      // The text of the error is not kept: it can carry the address and what the network answered.
      return { said: 'network' };
    }
  }
}
