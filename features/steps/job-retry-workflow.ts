import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { jobsOf, runs } from '../support/merge-chain.js';
import { ROOT, Then } from './helpers.js';

/**
 * What scripts/ci_job_retry.py, with the files it loads, and the workflows know of each other, and the workflow that runs
 * it, job-retry.yml.
 */

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}
interface Job {
  name?: string;
  if?: string;
  uses?: string;
  needs?: string | string[];
  steps?: Step[];
}
const jobsIn = (file: string) =>
  (parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as { jobs: Record<string, Job> }).jobs;

/** The jobs of a run of a workflow, by the name GitHub gives each: those of a file it calls come under the call. */
const namedIn = (file: string, prefix = ''): { id: string; name: string; job: Job }[] =>
  Object.entries(jobsIn(file)).flatMap(([id, job]) => {
    // The part of a name that a matrix fills in.
    const name = prefix + (job.name ?? id).replace(/\$\{\{.*?\}\}/g, 'one');
    const called = job.uses?.replace('./.github/workflows/', '');
    return called ? namedIn(called, `${name} / `).map((one) => ({ ...one, id })) : [{ id, name, job }];
  });

/** The jobs that one waits for, and those that they wait for. */
function awaitedBy(jobs: Record<string, Job>, id: string): string[] {
  const near = [jobs[id]!.needs ?? []].flat();
  return [...new Set(near.flatMap((one) => [one, ...awaitedBy(jobs, one)]))];
}

Then('each job that repeats what others came to is red for them at the step the retry knows', function () {
  const driver = `import json, sys; sys.path.insert(0, sys.argv[1]); import ci_job_end as end
kept = lambda one: [name for name in json.loads(sys.argv[2])[one] if end.AGGREGATES[one].jobs.fullmatch(name)]
print(json.dumps({one: [step, asks, kept(one)] for one, (step, _, asks) in end.AGGREGATES.items()}))`;
  // The jobs that run whatever the others came to, and what each repeats: of the jobs of its run, those it waits for, or
  // the one whose end it reads from GitHub.
  const repeating = (file: string, prefix: string, isOne: (job: Job, id: string) => boolean) => {
    const jobs = jobsIn(file);
    const all = namedIn(file, prefix);
    return Object.entries(jobs)
      .filter(([id, job]) => isOne(job, id))
      .map(([id, { name = id, steps = [] }]) => {
        const awaited = awaitedBy(jobs, id);
        const { name: step, run = '', env = {} } = file === 'specimens.yml' ? steps.at(-1)! : steps[0]!;
        const asks = run.includes('gh api');
        const repeated = all.filter((one) => (asks ? one.name === env['JOB'] : awaited.includes(one.id)));
        return { name: prefix + name, step, asks, repeated: repeated.map((one) => one.name), all };
      });
  };
  const always = (job: Job, id: string) => job.if === '${{ always() }}' && id !== 'gate-linux-admission';
  const found = [
    // The admission says `refused` and stays green (gate-run.yml): it is never red for the others.
    ...repeating('gate-run.yml', 'gate / ', always),
    // Red at its last step for what the replays of its run did not settle, once it has kept what they played.
    ...repeating('specimens.yml', '', (_, id) => id === 'deliver'),
  ];
  for (const entry of ['gate.yml', 'gate-push.yml']) {
    const every = [...found, ...repeating(entry, '', always)];
    const names = Object.fromEntries(every.map(({ name, all }) => [name, all.map((one) => one.name)]));
    const run = spawnSync('python3', ['-B', '-c', driver, join(ROOT, 'scripts'), JSON.stringify(names)], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    for (const { name, repeated } of every) assert.ok(repeated.length > 0, `${entry} ${name}`);
    assert.deepEqual(
      Object.fromEntries(every.map(({ name, step, asks, repeated }) => [name, [step, asks, repeated]])),
      JSON.parse(run.stdout),
      entry,
    );
  }
});

Then(
  'the retry knows each step that only asks GitHub by its name, and no other step has such a name',
  function () {
    const directory = join(ROOT, '.github/workflows');
    const steps = readdirSync(directory).flatMap((file) => {
      const { jobs } = parse(readFileSync(join(directory, file), 'utf8')) as {
        jobs: Record<string, Job>;
      };
      return Object.values(jobs).flatMap(({ steps = [] }) => steps);
    });
    const ofGate = 'sh tools/runtime/gate-job.sh -- sh tools/test-gate/fetch-';
    const isAsking = ({ uses = '', run = '' }: Step) => uses.startsWith('actions/') || run.startsWith(ofGate);
    const names = (kept: typeof steps) =>
      [...new Set(kept.map(({ name, uses }) => name ?? `Run ${uses}`))].sort();
    const others = names(steps.filter((step) => !isAsking(step)));
    // Of the names of the other steps, those that the retry would take for one that asks, or for one that GitHub adds.
    const driver = `import json, sys; sys.path.insert(0, sys.argv[1]); import ci_job_end as end
taken = [name for name in json.loads(sys.argv[2]) if end.asks(name)]
print(json.dumps({"known": sorted(end.asking_steps()), "taken": taken}))`;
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

Then('the retry knows each job that GitHub runs for the owner alone, and no other', function () {
  const files = readdirSync(join(ROOT, '.github/workflows'));
  // The jobs of a run of this file whose condition asks who started the attempt, for this file or for any: a job that a
  // file calls for has the condition of the call too.
  const ofOwner = (job: Job, file: string) =>
    (job.if ?? '').split('||').some((clause) => {
      const [, named = file] = /\/([a-z-]+\.yml)@/.exec(clause) ?? [];
      return clause.includes('github.triggering_actor == github.repository_owner') && named === file;
    });
  const jobs = Object.fromEntries(
    files.map((file) => [
      `.github/workflows/${file}`,
      namedIn(file).map(({ id, name, job }) => ({
        name,
        owned: ofOwner(job, file) || ofOwner(jobsIn(file)[id]!, file),
      })),
    ]),
  );
  const driver = `import json, sys; sys.path.insert(0, sys.argv[1]); import ci_job_end as end
runs = json.loads(sys.argv[2])
print(json.dumps({path: [one["name"] for one in runs[path] if names.fullmatch(one["name"])] for path, names in end.OWNED.items()}))`;
  const run = spawnSync('python3', ['-B', '-c', driver, join(ROOT, 'scripts'), JSON.stringify(jobs)], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  const wanted = Object.entries(jobs)
    .map(([path, all]) => [path, all.filter((one) => one.owned).map((one) => one.name)] as const)
    // A file that others call alone has no run of its own.
    .filter(([path, names]) => names.length > 0 && !path.endsWith('/stage-delivery.yml'));
  assert.deepEqual(JSON.parse(run.stdout), Object.fromEntries(wanted));
});

/** What the function of scripts/ci_run_awaited.py that this Python calls gives. */
function awaitedSays(expression: string, given: unknown): unknown {
  const driver = `import json, sys; sys.path.insert(0, sys.argv[1]); import ci_run_awaited as retry
given = json.loads(sys.argv[2])
print(json.dumps(${expression}))`;
  const operands = [join(ROOT, 'scripts'), JSON.stringify(given)];
  const run = spawnSync('python3', ['-B', '-c', driver, ...operands], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

/** The `run-name` of a workflow, with what GitHub gives in the event in the place of each expression. */
function titled(file: string, github: object): string {
  const { 'run-name': name } = parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as {
    'run-name': string;
  };
  return name.replace(/\$\{\{ github\.([a-z_.]+) \}\}/g, (_, path: string) =>
    String(path.split('.').reduce<unknown>((held, key) => (held as Record<string, unknown>)[key], github)),
  );
}

Then('the title of a run of each workflow is the one that the retry reads', function () {
  const head = 'a'.repeat(40);
  const pull_request = { number: 12, title: 'gate of #13: a title' };
  const workflow_run = { head_branch: 'step/#1', head_sha: head };
  const github = { event: { pull_request, issue: { number: 14 }, workflow_run } };
  const read: [string, string, unknown][] = [
    ['gate.yml', 'retry.number_of(given)', 12],
    ['claude.yml', 'retry.ASKED.fullmatch(given["display_title"]).groups()', ['14']],
    [
      'loop-stage.yml',
      'retry.runs_module.BOUND.fullmatch(given["display_title"].removeprefix(retry.STAGED)).groups()',
      ['step/#1', head],
    ],
    ['claude-review.yml', 'retry.review_of(given)', ['step/#1', head]],
    ['claude-security-review.yml', 'retry.review_of(given)', ['step/#1', head]],
  ];
  for (const [file, expression, expected] of read) {
    const run = {
      path: `.github/workflows/${file}`,
      event: 'workflow_run',
      display_title: titled(file, github),
    };
    assert.deepEqual(awaitedSays(expression, run), expected, file);
  }
  // Every workflow that names its runs, and the constant by which the retry knows each file.
  const named = readdirSync(join(ROOT, '.github/workflows')).filter((file) =>
    /^run-name:/m.test(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')),
  );
  // The title of the push entry is for the resolver (features/descriptive/gate-concurrency.feature): a run of it on main
  // is for nothing that can go.
  assert.deepEqual(['gate-push.yml', ...read.map(([file]) => file)].sort(), named.sort());
  assert.deepEqual(
    awaitedSays('[retry.GATE, retry.REQUESTS, retry.STAGES, *retry.runs_module.REVIEWS]', {}),
    [...read.map(([file]) => file)],
  );
});

Then('the retry knows each workflow whose newer run cancels the older one', function () {
  const directory = join(ROOT, '.github/workflows');
  type Held = { concurrency?: { group: string; 'cancel-in-progress'?: unknown } };
  const held = readdirSync(directory).map((file) => {
    const whole = parse(readFileSync(join(directory, file), 'utf8')) as Held & { jobs: Record<string, Held> };
    return { file, whole, jobs: Object.values(whole.jobs) };
  });
  const cancels = ({ concurrency }: Held) =>
    ![undefined, false].includes(concurrency?.['cancel-in-progress'] as false);
  // A group of the pull request, by its number: what the retry asks of GitHub, by the branch, holds each of its runs.
  const cancelling = held.filter(({ whole }) => cancels(whole));
  assert.deepEqual(
    cancelling.map(({ file, whole }) => [file, whole.concurrency]),
    [['gate.yml', { group: 'gate-pr-${{ github.event.pull_request.number }}', 'cancel-in-progress': true }]],
  );
  assert.deepEqual(
    held.filter(({ jobs }) => jobs.some(cancels)).map(({ file }) => file),
    [],
  );
  const known = awaitedSays(
    'sorted(file.name for file in retry.WORKFLOWS.glob("*.yml") if retry.CANCELS.search(file.read_text("utf-8")))',
    {},
  );
  assert.deepEqual(known, ['gate.yml']);
});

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
    {
      contents: 'read',
      actions: 'write',
      checks: 'read',
      'pull-requests': 'read',
      issues: 'read',
      statuses: 'write',
    },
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
