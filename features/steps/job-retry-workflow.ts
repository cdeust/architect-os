import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { jobsOf, runs } from '../support/merge-chain.js';
import { ROOT, Then } from './helpers.js';

/** What scripts/ci_job_retry.py and the workflows know of each other, and the workflow that runs it, job-retry.yml. */

Then('each job that repeats what others came to is red for them at the step the retry knows', function () {
  const driver =
    'import json, sys; sys.path.insert(0, sys.argv[1]); import ci_job_retry; print(json.dumps(ci_job_retry.AGGREGATES))';
  const run = spawnSync('python3', ['-B', '-c', driver, join(ROOT, 'scripts')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const known = JSON.parse(run.stdout) as Record<string, string>;
  const jobsIn = (file: string) =>
    (
      parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as {
        jobs: Record<string, { name?: string; if?: string; steps?: { name?: string }[] }>;
      }
    ).jobs;
  // Those that run whatever the others came to, by the name GitHub gives them in a run of the entry.
  const waiting = (file: string, prefix: string) =>
    Object.entries(jobsIn(file))
      .filter(([, job]) => job.if === '${{ always() }}')
      .map(([id, { name = id, steps = [] }]) => [prefix + name, steps[0]?.name]);
  // The admission says `refused` and stays green (gate-run.yml): it is never red for the others.
  const called = waiting('gate-run.yml', 'gate / ').filter(
    ([name]) => name !== 'gate / gate-linux-admission',
  );
  // Red at its last step for what the replays of its run did not settle, once it has kept what they played.
  const { name: delivery, steps: delivering = [] } = jobsIn('specimens.yml')['deliver']!;
  called.push([delivery!, delivering.at(-1)!.name]);
  for (const entry of ['gate.yml', 'gate-push.yml'])
    assert.deepEqual(Object.fromEntries([...waiting(entry, ''), ...called]), known, entry);
});

Then(
  'the retry knows each step that only asks GitHub by its name, and no other step has such a name',
  function () {
    const directory = join(ROOT, '.github/workflows');
    const steps = readdirSync(directory).flatMap((file) => {
      const { jobs } = parse(readFileSync(join(directory, file), 'utf8')) as {
        jobs: Record<string, { steps?: { name?: string; uses?: string }[] }>;
      };
      return Object.values(jobs).flatMap(({ steps = [] }) => steps);
    });
    const isAsking = ({ uses }: { uses?: string }) => uses?.startsWith('actions/') === true;
    const names = (kept: typeof steps) =>
      [...new Set(kept.map(({ name, uses }) => name ?? `Run ${uses}`))].sort();
    const others = names(steps.filter((step) => !isAsking(step)));
    // Of the names of the other steps, those that the retry would take for one that asks, or for one that GitHub adds.
    const driver = `import json, sys; sys.path.insert(0, sys.argv[1]); import ci_job_retry as retry
taken = [name for name in json.loads(sys.argv[2]) if retry.asks(name)]
print(json.dumps({"known": sorted(retry.asking_steps()), "taken": taken}))`;
    const operands = [join(ROOT, 'scripts'), JSON.stringify(others)];
    const run = spawnSync('python3', ['-B', '-c', driver, ...operands], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const { known, taken } = JSON.parse(run.stdout) as { known: string[]; taken: string[] };
    assert.ok(known.length > 0);
    assert.deepEqual(known.sort(), names(steps.filter(isAsking)));
    assert.ok(others.length > 0);
    assert.deepEqual(taken, []);
  },
);

Then('every job that calls the model says why it failed, by the one program that names it', function () {
  const directory = join(ROOT, '.github/workflows');
  const jobs = readdirSync(directory).flatMap((file) => {
    const workflow = parse(readFileSync(join(directory, file), 'utf8')) as {
      jobs: Record<string, { steps?: { id?: string; uses?: string; if?: string; run?: string }[] }>;
    };
    return Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) => {
      const session = steps.findIndex(({ uses }) => uses?.startsWith('anthropics/claude-code-action@'));
      return session === -1
        ? []
        : [{ name: `${file} ${job}`, id: steps[session]!.id, next: steps[session + 1] }];
    });
  });
  assert.ok(jobs.length > 0);
  for (const { name, id, next } of jobs)
    assert.deepEqual(
      next,
      {
        name: 'Say why the session failed',
        if: `failure() && steps.${id}.outcome == 'failure'`,
        run: 'python3 -I .github/claude/failure.py',
      },
      name,
    );
});

const RETRY = '.github/workflows/job-retry.yml';
interface Workflow {
  name: string;
  on: Record<string, { workflows?: string[]; types?: string[] }>;
  jobs: Record<string, { uses?: string }>;
}

/** The workflow of the retry: two events GitHub serves from main alone, the permissions it names and no secret. */
function assertRetryWorkflow(text: string): void {
  const doc = parse(text) as {
    on: Record<string, unknown>;
    permissions: unknown;
    jobs: Record<
      string,
      {
        concurrency?: unknown;
        permissions?: unknown;
        steps: { run?: string; with?: Record<string, unknown> }[];
      }
    >;
  };
  assert.deepEqual(
    Object.keys(doc.on),
    ['workflow_run', 'schedule'],
    'the retry runs on another event than the end of a run and its schedule',
  );
  assert.deepEqual(
    (doc.on as unknown as Workflow['on'])['workflow_run']?.types,
    ['completed'],
    'the retry is woken by something else than the end of a run',
  );
  // The run that ended may be one of a fork: what its event holds decides whether the retry looks, and nothing else.
  assert.deepEqual(
    [...new Set(text.match(/github\.event\.[a-z_.]+/g))],
    ['github.event.workflow_run.conclusion', 'github.event.workflow_run.run_attempt'],
    'the retry reads something else of the event',
  );
  assert.deepEqual(doc.permissions, {}, 'the retry grants permissions at the level of the workflow');
  assert.deepEqual(Object.keys(doc.jobs), ['retry'], 'the retry has another job');
  assert.deepEqual(
    [(doc as { concurrency?: unknown }).concurrency, doc.jobs['retry']?.concurrency],
    [undefined, { group: 'job-retry' }],
    'a run that skips the retry can push out a sweep that waits',
  );
  assert.deepEqual(
    doc.jobs['retry']?.permissions,
    { contents: 'read', actions: 'write', checks: 'read', 'pull-requests': 'read', statuses: 'write' },
    'the retry has other permissions',
  );
  assert.ok(!text.includes('secrets.'), 'the retry uses a secret');
  const steps = doc.jobs['retry']?.steps ?? [];
  // Both events run from the default branch, whose last commit is the commit of the run (journal §201).
  assert.equal(
    steps[0]?.with?.['ref'],
    '${{ github.sha }}',
    'the retry runs a script that is not the one of the commit of its run',
  );
  assert.equal(steps.at(-1)?.run, 'python3 -I scripts/ci_job_retry.py', 'the retry runs another command');
}

Then('the retry workflow runs from main alone, with the permissions it names', function () {
  assertRetryWorkflow(readFileSync(join(ROOT, RETRY), 'utf8'));
});

Then('it listens to every other workflow that starts by itself, and to no other', function () {
  const directory = join(ROOT, '.github/workflows');
  const others = readdirSync(directory)
    .map((file) => parse(readFileSync(join(directory, file), 'utf8')) as Workflow)
    .filter(({ on, name }) => Object.keys(on).join() !== 'workflow_call' && name !== 'Job retry');
  assert.deepEqual(
    parse(readFileSync(join(ROOT, RETRY), 'utf8')).on.workflow_run.workflows,
    others.map(({ name }) => name).sort(),
  );
});

Then(
  'a run that ended in {string} at attempt {int} {string} the retry',
  function (conclusion: string, run_attempt: number, wakes: string) {
    const jobs = jobsOf(readFileSync(join(ROOT, RETRY), 'utf8'));
    const github = { event_name: 'workflow_run', event: { workflow_run: { conclusion, run_attempt } } };
    assert.equal(runs(jobs, 'retry', github, {}), wakes === 'wakes');
    assert.ok(runs(jobs, 'retry', { event_name: 'schedule', event: {} }, {}), 'its schedule does not run it');
  },
);

const RETRY_BREAKS: Record<string, (yaml: string) => string> = {
  'triggered by a pull request too': (yaml) => yaml.replace('on:\n', 'on:\n  pull_request_target:\n'),
  'woken by the start of a run': (yaml) => yaml.replace('types: [completed]', 'types: [requested]'),
  'that reads the event of the run': (yaml) =>
    yaml.replace(
      '          GH_REPO: ${{ github.repository }}\n',
      () => '          GH_REPO: ${{ github.event.workflow_run.head_repository.full_name }}\n',
    ),
  'with a write permission on the contents': (yaml) =>
    yaml.replace('      contents: read\n', '      contents: write\n'),
  'where a run that skips the job takes a place in the queue': (yaml) =>
    yaml.replace('jobs:\n', 'concurrency:\n  group: job-retry\n\njobs:\n'),
  'with a secret': (yaml) => yaml.replace('${{ github.token }}', '${{ secrets.PAT }}'),
  'running the script of the pull request': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: refs/pull/7/head\n'),
  'running the script of a branch by its name': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: main\n'),
};

Then('a copy of the retry workflow {} is rejected', function (kind: string) {
  const breakIt = RETRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken retry named "${kind}"`);
  const committed = readFileSync(join(ROOT, RETRY), 'utf8');
  const broken = breakIt(committed);
  assert.notEqual(broken, committed);
  assert.throws(() => assertRetryWorkflow(broken));
});
