import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { BandsRefusal } from '../../src/domain/bands.js';
import type { GateJob, GateRun } from '../../src/domain/gate-runs.js';
import type { CiRuns } from '../../src/domain/ports.js';
import { decisionsOf } from '../../src/infrastructure/decision-table.js';
import { FsFiles } from '../../src/infrastructure/fs-files.js';
import { GithubCi } from '../../src/infrastructure/github-ci.js';
import { InMemoryCi, type HeldRun } from '../../src/infrastructure/in-memory-ci.js';
import { Given, REPOSITORY, Then, When, type Request } from './support.js';

const ACTIONS = 'https://api.github.com/repos/cdeust/architect-os/actions';

/** A commit of a fixture, from any short name. */
export const shaOf = (name: string): string => Buffer.from(name).toString('hex').padEnd(40, '0');

/** A run of one attempt per conclusion, each with one job that ended the same way at one hour past the run. */
export function heldRun(
  id: string,
  workflow: string,
  createdAt: string,
  conclusions: readonly (string | null)[],
  over: Partial<HeldRun> = {},
): HeldRun {
  const completedAt = new Date(Date.parse(createdAt) + 3_600_000).toISOString().replace('.000Z', 'Z');
  return {
    id,
    workflow,
    createdAt,
    updatedAt: completedAt,
    sha: shaOf(id),
    repository: 'cdeust/architect-os',
    branch: 'main',
    event: workflow === 'gate-push.yml' ? 'push' : 'schedule',
    status: 'completed',
    conclusion: conclusions.at(-1)!,
    attempts: conclusions.length,
    earlier: conclusions.slice(0, -1),
    jobs: conclusions.map((conclusion, index) => ({
      name: 'gate-linux',
      attempt: index + 1,
      conclusion,
      runner: 7,
      startedAt: createdAt,
      completedAt,
      steps: [{ name: 'Gate', conclusion }],
    })),
    ...over,
  };
}

const wireRun = (run: GateRun) => ({
  id: Number(run.id),
  head_sha: run.sha,
  head_branch: run.branch === '' ? null : run.branch,
  head_repository: run.repository === '' ? null : { full_name: run.repository, id: 7 },
  event: run.event,
  created_at: run.createdAt,
  updated_at: run.updatedAt,
  status: run.status,
  conclusion: run.conclusion,
  run_attempt: run.attempts,
  name: 'a field the adapter does not read',
});
const wireJob = (job: GateJob) => ({
  name: job.name,
  run_attempt: job.attempt,
  conclusion: job.conclusion,
  runner_id: job.runner === 0 ? null : job.runner,
  started_at: job.startedAt,
  completed_at: job.completedAt,
  steps: job.steps.map((step) => ({ ...step, number: 1 })),
});

/** GitHub as the REST reference writes it: filters by day, the newest first, by pages, and the whole count. */
export function fakeGithub(runs: readonly HeldRun[], requests: Request[] = []): typeof fetch {
  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  return ((input: string, init: RequestInit = {}) => {
    requests.push({ url: input, init });
    const url = new URL(input);
    const path = url.href.slice(ACTIONS.length).split('?')[0]!;
    const page = <T>(key: string, all: readonly T[]) => {
      const size = Number(url.searchParams.get('per_page'));
      const start = (Number(url.searchParams.get('page')) - 1) * size;
      return json({ total_count: all.length, [key]: all.slice(start, start + size) });
    };
    const list = /^\/workflows\/([a-z-]+\.yml)\/runs$/.exec(path);
    if (list !== null) {
      const [from, to] = url.searchParams.get('created')!.split('..') as [string, string];
      const kept = runs.filter(
        ({ workflow, createdAt }) => workflow === list[1] && createdAt >= from && createdAt <= to,
      );
      return page('workflow_runs', kept.map(wireRun).reverse());
    }
    const one = /^\/runs\/(\d+)\/(?:attempts\/(\d+)|jobs)$/.exec(path);
    const run = runs.find(({ id }) => id === one?.[1]);
    if (run === undefined) return json({ message: 'Not Found' }, 404);
    if (one![2] !== undefined)
      return json({ conclusion: [...run.earlier, run.conclusion][Number(one![2]) - 1] });
    assert.equal(url.searchParams.get('filter'), 'all');
    return page('jobs', run.jobs.map(wireJob));
  }) as typeof fetch;
}

const JOB = heldRun('1', 'codebase-scan.yml', '2026-03-02T10:00:00Z', ['success']).jobs[0]!;
Given('a CI of the {word} adapter that kept a run of {int} jobs', function (adapter: string, count: number) {
  const jobs = Array.from({ length: count }, (_, index) => ({ ...JOB, name: `part ${index}` }));
  this.state['ci'] = build(adapter, [
    heldRun('1', 'codebase-scan.yml', '2026-03-02T10:00:00Z', ['success'], { jobs }),
  ]);
});
Then('it gives the {int} jobs of that run', async function (count: number) {
  const jobs = await sceneOf(this).ci.jobs('1');
  assert.deepEqual([jobs.length, new Set(jobs.map(({ name }) => name)).size], [count, count]);
});

const secondsAfter = (time: string, seconds: number): string =>
  new Date(Date.parse(time) + seconds * 1000).toISOString().replace('.000Z', 'Z');

interface CiScene {
  ci: CiRuns;
  held: readonly HeldRun[];
  requests: Request[];
}
const sceneOf = (world: { state: Record<string, unknown> }): CiScene => world.state['ci'] as CiScene;

function build(adapter: string, held: readonly HeldRun[]): CiScene {
  const requests: Request[] = [];
  const ci =
    adapter === 'GitHub' ? new GithubCi(fakeGithub(held, requests), 'fixture-token') : new InMemoryCi(held);
  return { ci, held, requests };
}

Given('a CI of the {word} adapter that kept these runs:', function (adapter: string, table: DataTable) {
  const held = table.hashes().map((row) =>
    heldRun(
      row['id']!,
      row['workflow']!,
      row['created']!,
      row['conclusions']!.split(' ').map((word) => (word === 'null' ? null : word)),
      {
        repository: row['repository']!,
        branch: row['branch']!,
        event: row['event']!,
        status: row['status']!,
      },
    ),
  );
  // A job no runner took, on the second attempt of the run that has two.
  const untaken: GateJob = {
    name: 'gate-macos',
    attempt: 2,
    conclusion: 'cancelled',
    runner: 0,
    startedAt: '2026-03-01T00:30:00Z',
    completedAt: null,
    steps: [],
  };
  this.state['ci'] = build(
    adapter,
    held.map((run) => (run.attempts === 2 ? { ...run, jobs: [...run.jobs, untaken] } : run)),
  );
});

Given('a CI of the {word} adapter that kept {int} runs on {string}', function (adapter, count: number, day) {
  const held = Array.from({ length: count }, (_, index) =>
    heldRun(String(index + 1), 'gate-push.yml', secondsAfter(`${day}T10:00:00Z`, index), ['success']),
  );
  this.state['ci'] = build(adapter as string, held);
});

Then(
  'the runs of {string} from {string} to {string} are:',
  async function (workflow: string, from: string, to: string, table: DataTable) {
    const runs = await sceneOf(this).ci.runs(workflow, from, to);
    // The port promises no order.
    const inOrder = [...runs].sort((a, b) => Number(a.id) - Number(b.id));
    assert.deepEqual(
      inOrder.map((run) => [
        run.id,
        run.createdAt,
        run.repository,
        run.branch,
        run.event,
        String(run.conclusion),
        run.status,
        String(run.attempts),
      ]),
      table.raw(),
    );
    assert.deepEqual(
      runs.map(({ sha, updatedAt }) => [sha, updatedAt]),
      runs.map(({ id, createdAt }) => [shaOf(id), secondsAfter(createdAt, 3600)]),
    );
  },
);

Then(
  'attempt 1 of the run {int} ended in {string} and attempt 2 in {string}',
  async function (run: number, first: string, second: string) {
    const { ci } = sceneOf(this);
    assert.deepEqual(
      [await ci.conclusion(String(run), 1), await ci.conclusion(String(run), 2)],
      [first, second],
    );
  },
);

Then(
  'the jobs of the run {int} are those of its two attempts, with their steps and their runners',
  async function (run: number) {
    const { ci } = sceneOf(this);
    const startedAt = '2026-03-01T00:00:00Z';
    const completedAt = '2026-03-01T01:00:00Z';
    assert.deepEqual(await ci.jobs(String(run)), [
      {
        name: 'gate-linux',
        attempt: 1,
        conclusion: 'failure',
        runner: 7,
        startedAt,
        completedAt,
        steps: [{ name: 'Gate', conclusion: 'failure' }],
      },
      {
        name: 'gate-linux',
        attempt: 2,
        conclusion: 'success',
        runner: 7,
        startedAt,
        completedAt,
        steps: [{ name: 'Gate', conclusion: 'success' }],
      },
      {
        name: 'gate-macos',
        attempt: 2,
        conclusion: 'cancelled',
        runner: 0,
        startedAt: '2026-03-01T00:30:00Z',
        completedAt: null,
        steps: [],
      },
    ]);
  },
);

Then('its searches were:', function (table: DataTable) {
  const asked = sceneOf(this).requests.map(({ url }) => new URL(url).searchParams);
  const searches = asked.filter((query) => query.get('page') === '1').map((query) => query.get('created'));
  assert.deepEqual(
    searches,
    table.raw().map((ends) => ends.join('..')),
  );
});

Then(
  'it gives {int} different runs of {string} from {string} to {string}',
  async function (count: number, workflow: string, from: string, to: string) {
    const runs = await sceneOf(this).ci.runs(workflow, from, to);
    assert.equal(runs.length, count);
    assert.equal(new Set(runs.map(({ id }) => id)).size, count);
  },
);

When(
  'it is asked for the runs of {string} from {string} to {string}',
  async function (workflow: string, from: string, to: string) {
    await sceneOf(this).ci.runs(workflow, from, to);
  },
);

Then(
  'it sent only these GET requests, each with the token and no redirect followed:',
  function (table: DataTable) {
    const { requests } = sceneOf(this);
    assert.deepEqual(
      requests.map(({ url }) => url),
      table.raw().map(([path]) => ACTIONS + path!),
    );
    for (const { init } of requests) {
      assert.deepEqual(init, {
        redirect: 'error',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer fixture-token',
          'x-github-api-version': '2022-11-28',
        },
      });
    }
  },
);

Then(
  'a run created while the pages of 150 are read is not in the list, and none of them is there twice',
  async () => {
    const held = Array.from({ length: 151 }, (_, index) =>
      heldRun(String(index + 1), 'gate-push.yml', secondsAfter('2026-03-02T10:00:00Z', index), ['success']),
    );
    let asked = 0;
    const growing = ((input: string, init: RequestInit) =>
      fakeGithub(held.slice(0, asked++ === 0 ? 150 : 151))(input, init)) as typeof fetch;
    const runs = await new GithubCi(growing, 'fixture').runs('gate-push.yml', '2026-03-02', '2026-03-02');
    assert.deepEqual(
      runs.map(({ id }) => Number(id)).sort((a, b) => a - b),
      held.slice(0, 150).map(({ id }) => Number(id)),
    );
  },
);

const list = (total: unknown, runs: readonly unknown[]) => () =>
  Promise.resolve(new Response(JSON.stringify({ total_count: total, workflow_runs: runs })));
const RUN = wireRun(heldRun('1', 'gate-push.yml', '2026-03-01T00:00:00Z', ['success']));
const ANSWERS: Record<string, () => Promise<Response>> = {
  'with status 403': () => Promise.resolve(new Response('{}', { status: 403 })),
  'with status 404': () => Promise.resolve(new Response('{}', { status: 404 })),
  'with status 429': () => Promise.resolve(new Response('{}', { status: 429 })),
  'with status 502 and a page': () => Promise.resolve(new Response('<html>', { status: 502 })),
  'with a network error': () => Promise.reject(new TypeError('getaddrinfo private.invalid')),
  'with a body that is not JSON': () => Promise.resolve(new Response('<html>')),
  'without a count': list(undefined, [RUN]),
  'with a run without a commit': list(1, [{ ...RUN, head_sha: '' }]),
  'with a commit of 41 characters': list(1, [{ ...RUN, head_sha: `${RUN.head_sha}a` }]),
  'with a letter before the commit': list(1, [{ ...RUN, head_sha: `x${RUN.head_sha}` }]),
  'with a run without a repository': list(1, [{ ...RUN, head_repository: undefined }]),
  'with a run without an event': list(1, [{ ...RUN, event: undefined }]),
  'with fewer runs than announced': list(2, [RUN]),
  'with more runs than announced': list(1, [RUN, RUN]),
  'with a full page, 20 announced': list(20, Array<unknown>(30).fill(RUN)),
  'with 1001 results for one second': list(1001, [RUN]),
};

Then(/^GitHub answering (.+) is refused as "([^"]+)"$/, async (answer: string, refusal: string) => {
  const answers = ANSWERS[answer];
  assert.ok(answers !== undefined, answer);
  const ci = new GithubCi(answers as typeof fetch, 'fixture');
  await assert.rejects(ci.runs('gate-push.yml', '2026-03-01', '2026-03-01'), {
    constructor: BandsRefusal,
    message: refusal,
  });
});

interface Waited {
  waits: number[];
  said: string[];
  runs?: readonly GateRun[];
  refusal?: unknown;
}
const LIMIT = JSON.stringify({
  message: 'You have exceeded a secondary rate limit. Please wait a few minutes.',
});
/** One failure of GitHub: its status, its headers and its text, or nothing at all. */
type Failure = readonly [status: number, headers?: string, text?: string] | null;
const failure = (said: Failure): Promise<Response> => {
  if (said === null) return Promise.reject(new TypeError('fetch failed'));
  const [status, headers = '', text = '{}'] = said;
  const lines = headers === '' ? [] : headers.split(', ').map((line) => line.split(': ') as [string, string]);
  return Promise.resolve(new Response(text, { status, headers: lines }));
};
/** Asks for a list that GitHub gives after these failures, on a clock that the waits alone move. */
async function waitedFor(failures: readonly Failure[], next: readonly Failure[] = []): Promise<Waited> {
  const waited: Waited = { waits: [], said: [] };
  const from = Date.parse('2026-03-31T05:43:00Z');
  const waiting = {
    clock: () => new Date(waited.waits.reduce((sum, ms) => sum + ms, from)),
    wait: (ms: number) => Promise.resolve(waited.waits.push(ms)),
    say: (text: string) => void waited.said.push(text),
    decide: decisionsOf(new FsFiles(REPOSITORY), 'github_wait'),
  };
  const left = [...failures];
  const answer = () => (left.length > 0 ? failure(left.shift()!) : list(1, [RUN])());
  const ci = new GithubCi(answer as typeof fetch, 'fixture', waiting);
  try {
    waited.runs = await ci.runs('gate-push.yml', '2026-03-01', '2026-03-01');
    left.push(...next);
    if (next.length > 0) waited.runs = await ci.runs('gate-push.yml', '2026-03-01', '2026-03-01');
  } catch (error) {
    waited.refusal = error;
  }
  return waited;
}
const TEXTS: Record<string, string> = {
  '': '{}',
  ' and a message that names the limit': LIMIT,
  ' and a body that is not JSON': '<html>',
};
const IN_ORDER: Record<string, Failure> = {
  nothing: null,
  '503': [503],
  '502': [502],
  '200 that is no JSON': [200, '', '<html>'],
  '403 for 90 seconds': [403, 'retry-after: 90'],
};
When('GitHub answers a job that waits, in this order:', async function (table: DataTable) {
  this.state['waited'] = await waitedFor(
    table.raw().map(([name]) => {
      const said = IN_ORDER[name!];
      assert.ok(said !== undefined, `no answer is named "${name}"`);
      return said;
    }),
  );
});
When(
  'GitHub answers a job that waits after {int} times {int}, then the next question after {int} times {int}',
  async function (times: number, status: number, again: number, then: number) {
    const failures = (count: number, code: number) => Array<Failure>(count).fill([code]);
    this.state['waited'] = await waitedFor(failures(times, status), failures(again, then));
  },
);
Then('the job said:', function (table: DataTable) {
  assert.deepEqual(
    (this.state['waited'] as Waited).said,
    table.raw().map(([line]) => line),
  );
});
When(
  /^GitHub answers (?:(\d+) with "([^"]*)"( and a message that names the limit| and a body that is not JSON)?|nothing), (?:twice|(\d+) times?), to a job that waits$/,
  async function (status: string | null, headers: string | null, named: string | null, times: string | null) {
    const said: Failure = status === null ? null : [Number(status), headers!, TEXTS[named ?? '']];
    this.state['waited'] = await waitedFor(Array<Failure>(Number(times ?? 2)).fill(said));
  },
);
/** Less and less often: twice the wait before, more than an hour after ten. */
const DOUBLED = [4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192];
/** What GitHub answers a job before the run it asks for, and the waits, in seconds. */
const LASTING: Record<string, { failures: Failure[]; waits: number[] }> = {
  'a limit that says when, each time': {
    failures: Array<Failure>(5).fill([403, 'retry-after: 900', LIMIT]),
    waits: [900, 900, 900, 900, 900],
  },
  'limits that say when and limits that do not': {
    failures: [
      [403, 'retry-after: 900', LIMIT],
      [429],
      [403, 'retry-after: 1500'],
      [403, '', LIMIT],
      [429, 'retry-after: 1021'],
    ],
    waits: [900, 60, 1500, 120, 1021],
  },
  'a limit that says when beside the limit of the hour': {
    failures: [
      [403, 'retry-after: 5400, x-ratelimit-remaining: 0, x-ratelimit-reset: 1774937580'],
      [429, 'retry-after: 2'],
    ],
    waits: [5400, 8],
  },
  'the limit of the hour, over each time': {
    failures: Array<Failure>(12).fill([403, 'x-ratelimit-remaining: 0, x-ratelimit-reset: 1774935000']),
    waits: DOUBLED,
  },
  'a limit that ends past the hour': { failures: [[403, 'retry-after: 3601']], waits: [3601] },
  'a limit that ends past what a timer takes': {
    failures: [[403, 'retry-after: 3000000']],
    waits: [2_147_483.647],
  },
  nothing: { failures: Array<Failure>(12).fill(null), waits: DOUBLED },
  'the limit of the hour, then one without a time': {
    failures: [
      [403, 'x-ratelimit-remaining: 0, x-ratelimit-reset: 1774937580'],
      ...Array<Failure>(7).fill([429]),
    ],
    waits: [1801, 60, 120, 240, 480, 960, 1920, 3840],
  },
};
When('GitHub goes on answering {} to a job that waits', async function (what: string) {
  const lasting = LASTING[what];
  assert.ok(lasting !== undefined, `nothing GitHub answers is named "${what}"`);
  this.state['waited'] = await waitedFor(lasting.failures);
  this.state['expected'] = lasting.waits;
});
Then('the job made each wait whole, and has the run', function () {
  const { waits, runs } = this.state['waited'] as Waited;
  assert.deepEqual(
    waits,
    (this.state['expected'] as number[]).map((seconds) => seconds * 1000),
  );
  assert.deepEqual(
    runs?.map(({ id }) => id),
    ['1'],
  );
});
Then(/^the job waited "(.*)" seconds, and has the run$/, function (seconds: string) {
  const { waits, runs } = this.state['waited'] as Waited;
  assert.deepEqual(
    waits,
    seconds.split(' ').map((second) => Number(second) * 1000),
  );
  assert.deepEqual(
    runs?.map(({ id }) => id),
    ['1'],
  );
});
Then('the job did not wait, and the refusal is {string}', function (refusal: string) {
  const { waits, refusal: error } = this.state['waited'] as Waited;
  assert.deepEqual(waits, []);
  assert.ok(error instanceof BandsRefusal);
  assert.equal(error.message, refusal);
});
