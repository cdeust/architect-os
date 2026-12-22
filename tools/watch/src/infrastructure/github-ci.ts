// The real `CiRuns` adapter (journal, §406): the runs GitHub Actions kept of this repository, read with the token of the
// job. It only sends GET requests to one host, follows no redirect, and gives back typed fields. An answer it cannot
// read whole is a refusal by name, never a shorter list: a missing page would read as fewer failures.
import { z } from 'zod';
import { BandsRefusal, dayAfter } from '../domain/bands.js';
import type { GateJob, GateRun } from '../domain/gate-runs.js';
import type { CiRuns } from '../domain/ports.js';

const REPOSITORY = 'https://api.github.com/repos/cdeust/architect-os/actions';
/** source: docs.github.com/en/rest/actions/workflow-runs: 100 entries a page, 1,000 results for a filtered search. */
const PAGE = 100;
const SEARCH_MAX = 1000;
/** Days asked for in one search, so that a busy month stays under that ceiling. */
const SEARCH_DAYS = 15;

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
      completed_at: z.iso.datetime().nullable(),
      steps: z.array(z.object({ name: z.string(), conclusion: nullable() })),
    })
    .transform((job): GateJob => ({
      name: job.name,
      attempt: job.run_attempt,
      conclusion: job.conclusion,
      runner: job.runner_id ?? 0,
      completedAt: job.completed_at,
      steps: job.steps,
    }));

export class GithubCi implements CiRuns {
  constructor(
    private readonly fetchFn: typeof fetch,
    private readonly token: string,
    private readonly timeoutMs: number,
  ) {}

  async runs(workflow: string, from: string, to: string): Promise<readonly GateRun[]> {
    const found: GateRun[] = [];
    for (let start = from; start <= to; start = dayAfter(start, SEARCH_DAYS)) {
      // The earlier of the two days.
      const [last] = [dayAfter(start, SEARCH_DAYS - 1), to].sort();
      const path = `/workflows/${workflow}/runs?created=${start}..${last}`;
      found.push(...(await this.all(path, 'workflow_runs', runSchema())));
    }
    return found;
  }

  async conclusion(run: string, attempt: number): Promise<string | null> {
    const answer = await this.get(`/runs/${run}/attempts/${attempt}`);
    return this.read(z.object({ conclusion: nullable() }), answer).conclusion;
  }

  async jobs(run: string): Promise<readonly GateJob[]> {
    return this.all(`/runs/${run}/jobs?filter=all`, 'jobs', jobSchema());
  }

  /** Every page of a list, whose length must be the one GitHub announces. */
  private async all<T>(path: string, key: string, schema: z.ZodType<T>): Promise<T[]> {
    const entries: T[] = [];
    for (let page = 1; ; page++) {
      const answer = await this.get(`${path}&per_page=${PAGE}&page=${page}`);
      const { total_count: total } = this.read(z.object({ total_count: z.int().min(0) }), answer);
      if (total > SEARCH_MAX) throw new BandsRefusal('METRIC_UNREAD', 'too many results');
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

  private async get(path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchFn(REPOSITORY + path, {
        redirect: 'error',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${this.token}`,
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status === 200) return await response.json();
    } catch {
      // The text of the error is not repeated: it can carry the address and what the network answered.
      throw new BandsRefusal('METRIC_UNREAD', 'network');
    }
    throw new BandsRefusal('METRIC_UNREAD', `status ${response.status}`);
  }
}
