import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { ROOT, Then, stored } from './helpers.js';
import { freeJobs } from '../../tools/test-gate/src/domain/full-pass.js';
import { parseThroughput } from '../../tools/test-gate/src/infrastructure/full-throughput.js';
import { FULL_THROUGHPUT } from '../../tools/test-gate/src/infrastructure/hosted-lots.js';
import { GATE_LANE_CALL, assertGateLane, workflow } from './workflows.js';

// The full mutation pass as a campaign of the gate's lots (docs/design/journal/268.md): a plan job under the scope
// `full`, a matrix of gate-lane.yml under that scope, then the judge `mutation-full` that Maintain reads.

const PLAN = 'mutation-full-plan';
const LANE = 'mutation-full-lane';
const JUDGE = 'mutation-full';
const ANNOUNCED = '${{ needs.mutation-full-plan.outputs.lanes }}';
const HOSTED = (command: string) =>
  'sh tools/runtime/gate-job.sh -- node --import tsx tools/test-gate/src/hosted.ts ' + command;

/**
 * How many lanes the matrix runs at once: the free jobs of the throughput of the full pass, by which its planner counts
 * the lanes and estimates their wall clock (tools/test-gate/src/domain/full-pass.ts, `freeJobs`).
 */
function freeJobsOfThroughput(): number {
  const throughput = parseThroughput(readFileSync(join(ROOT, FULL_THROUGHPUT), 'utf8'));
  assert.ok(!('failure' in throughput), 'the throughput of the full pass does not load');
  return freeJobs(throughput);
}

/** A job of the campaign, as `workflow` reads it. */
type Job = ReturnType<typeof workflow>['jobs'][string];

const scoped = (job: Job, id: string) =>
  assert.equal(job.env?.['AOS_MUTATION_SCOPE'], 'full', id + ' does not run under the scope full');

function assertWeekly(text: string): void {
  // Weekly: a refused pass holds a new intent only when what decides it changed within the seven days before
  // (tools/test-gate/src/infrastructure/hosted-refusal.ts, `refused`), so the period of the schedule is part of that
  // rule.
  const triggers = (parse(text) as { on?: { schedule?: unknown } }).on;
  assert.deepEqual(
    triggers?.schedule,
    [{ cron: '0 3 * * 1' }],
    'the full pass is not scheduled once a week, the period its refusal is held by',
  );
}

function assertOnePassAtATime(text: string): void {
  // One full pass at a time, the running one never cancelled, a waiting one never cancelled by a later one: a second
  // pass would double the jobs that max-parallel bounds, and the default queue of one would drop a scheduled pass that
  // waits behind a dispatched one. A literal group at workflow level, on no job. Each property is its own assertion,
  // so that each broken copy below is refused for its own fault (features/descriptive/workflows.feature).
  const raw = parse(text) as { concurrency?: unknown; jobs: Record<string, { concurrency?: unknown }> };
  const group = raw.concurrency;
  assert.ok(
    typeof group === 'object' && group !== null,
    'the full pass declares no concurrency group at workflow level',
  );
  const declared = group as Record<string, unknown>;
  assert.equal(
    declared['group'],
    'mutation-full',
    'the group of the full pass is not the literal mutation-full',
  );
  assert.equal(
    declared['cancel-in-progress'],
    false,
    'a running pass is not kept: cancel-in-progress is not false',
  );
  assert.equal(
    declared['queue'],
    'max',
    'a waiting pass is cancelled by the next: the queue of the group is not max',
  );
  assert.deepEqual(
    Object.keys(declared).sort(),
    ['cancel-in-progress', 'group', 'queue'],
    'the concurrency of the full pass holds another key',
  );
  for (const [id, job] of Object.entries(raw.jobs))
    assert.equal(job.concurrency, undefined, 'the job ' + id + ' declares a concurrency key');
}

function assertPlanJob(plan: Job): void {
  // The plan job derives the lanes of the full scope and announces them; it decides only what starts.
  scoped(plan, PLAN);
  assert.deepEqual(
    plan.outputs,
    { lanes: '${{ steps.plan.outputs.lanes }}', refused: '${{ steps.plan.outputs.refused }}' },
    'the plan job does not give the matrix the lanes it announced',
  );
  const planRuns = plan.steps.map(({ run }) => run);
  const derived = planRuns.indexOf(HOSTED('lanes'));
  assert.ok(derived >= 0, 'the plan job does not derive the lanes');
  assert.deepEqual(
    plan.steps[derived + 1],
    {
      name: 'Announce the lanes to the matrix',
      id: 'plan',
      env: { AOS_GATE_CONTEXT_SHA: '${{ steps.runtime.outputs.context_sha }}' },
      run: 'sh tools/runtime/gate-job.sh -- node tools/test-gate/report-files.mjs announce',
    },
    'the plan job does not announce the lanes right after deriving them',
  );
}

function assertLaneJob(lane: Job): void {
  // One lane of gate-lane.yml per announced lane, under the scope full, a bounded number at once, none cancelling
  // another: the judge needs the receipts of all of them. Its name is how the judge's download finds its producers.
  assert.equal(
    lane.name,
    'mutation-full-lane-${{ matrix.lane }}',
    'the name of the producers of the download',
  );
  assert.equal(lane.uses, GATE_LANE_CALL, 'the lanes do not call gate-lane.yml');
  assert.equal(lane.needs, PLAN, 'the lanes do not wait for the plan');
  // A pass refused by its estimate announces no lane: no lane starts, and the judge names the refusal.
  assert.equal(
    lane.if,
    "${{ needs.mutation-full-plan.outputs.refused == 'no' }}",
    'the lanes start behind a plan its estimate refused',
  );
  assert.deepEqual(
    lane.with,
    { lane: '${{ matrix.lane }}', scope: 'full' },
    'the lanes do not run under the scope full',
  );
  assert.deepEqual(
    lane.permissions,
    { contents: 'read', actions: 'read' },
    'the lanes may do more than read the contents and the runs',
  );
  const strategy = (lane.strategy ?? {}) as Record<string, unknown>;
  assert.equal(strategy['fail-fast'], false, 'a failed lane cancels the others');
  assert.equal(
    strategy['max-parallel'],
    freeJobsOfThroughput(),
    'the lanes at once are not the free jobs of the throughput of the full pass',
  );
  assert.deepEqual(
    strategy['matrix'],
    { lane: '${{ fromJSON(needs.mutation-full-plan.outputs.lanes) }}' },
    'the matrix is not the announced lanes',
  );
  assert.deepEqual(
    Object.keys(strategy).sort(),
    ['fail-fast', 'matrix', 'max-parallel'],
    'the strategy of the lanes holds another key',
  );
}

function assertJudgeAdmission(judge: Job): void {
  // The judge runs whatever the lanes did, unless the run is cancelled, and is red unless every producer is green.
  scoped(judge, JUDGE);
  assert.deepEqual(judge.needs, [PLAN, LANE], 'the judge does not wait for the plan and every lane');
  assert.equal(
    judge.if,
    '${{ !cancelled() }}',
    'the judge does not run whatever the lanes did, short of a cancellation',
  );
  assert.deepEqual(
    judge.permissions,
    { contents: 'read', actions: 'read' },
    'the judge may do more than read the contents and the runs',
  );
  assert.deepEqual(
    judge.steps[0],
    {
      name: 'Require all producers',
      id: 'admission',
      env: {
        PLAN_RESULT: '${{ needs.mutation-full-plan.result }}',
        PLAN_REFUSED: '${{ needs.mutation-full-plan.outputs.refused }}',
        LANES_RESULT: '${{ needs.mutation-full-lane.result }}',
      },
      run: 'test "$PLAN_RESULT" = success && { test "$LANES_RESULT" = success || { test "$LANES_RESULT" = skipped && test "$PLAN_REFUSED" = yes; }; }',
    },
    'the judge does not first require every producer green',
  );
}

function assertJudgeOrder(judge: Job): void {
  const runs = judge.steps.map(({ run }) => run ?? '');
  const again = runs.indexOf(HOSTED('lanes'));
  const fetch = runs.indexOf('sh tools/runtime/gate-job.sh -- sh tools/test-gate/fetch-ci-artifacts.sh');
  const collect = judge.steps.findIndex(({ id }) => id === 'replay');
  // Each step of the order is its own assertion, so that each broken copy below is refused for its own fault.
  assert.ok(again > 0, 'the judge does not derive the plan again');
  // Right after it derives the plan, the judge names a refusal by estimate, red, before any download; it needs the
  // whole history to tell whether what decides the refusal changed this week.
  assert.deepEqual(
    judge.steps[again + 1],
    {
      name: 'Name a pass refused by its estimate',
      id: 'refused',
      env: { AOS_GATE_CONTEXT_SHA: '${{ steps.runtime.outputs.context_sha }}' },
      run: HOSTED('refused'),
    },
    'the judge does not name a refusal by estimate right after it derives the plan',
  );
  const checkout = judge.steps.find(({ uses }) => uses?.startsWith('actions/checkout@'));
  assert.equal(
    checkout?.with?.['fetch-depth'],
    0,
    'the judge cannot tell whether what decides a refusal changed: its checkout is shallow',
  );
  assert.ok(fetch > again, 'the judge does not download after it derives the plan again');
  assert.ok(collect > fetch, 'the judge does not collect after it downloads');
  assert.equal(
    judge.steps[fetch]?.env?.['GH_TOKEN'],
    '${{ github.token }}',
    'the download does not read the runs with the token of this run',
  );
  // What the plan job announced reaches the judge through the environment only, never inside the command.
  assert.equal(
    runs[collect],
    HOSTED('collect "$AOS_ANNOUNCED_LANES"'),
    'the announced lanes reach the collect otherwise than through the environment',
  );
  assert.equal(
    judge.steps[collect]?.env?.['AOS_ANNOUNCED_LANES'],
    ANNOUNCED,
    'the collect does not compare its plan with the lanes the plan job announced',
  );
  // The judge mutates nothing and replays nothing itself: the lanes did, each on its runners.
  assert.ok(
    runs.every((run) => !/stryker|main\.ts replay|hosted\.ts (?:inventory|verify|replay)/.test(run)),
    'the judge runs a mutation or a replay of its own',
  );
}

export function assertFullPassCampaign(text: string): void {
  const doc = workflow(text);
  assertWeekly(text);
  assert.deepEqual(Object.keys(doc.jobs), [PLAN, LANE, JUDGE, 'maintain'], 'the jobs of the campaign');
  assertOnePassAtATime(text);
  assertPlanJob(doc.jobs[PLAN]!);
  assertLaneJob(doc.jobs[LANE]!);
  assertJudgeAdmission(doc.jobs[JUDGE]!);
  assertJudgeOrder(doc.jobs[JUDGE]!);
}

Then('it runs the full pass as a campaign of the gate lanes under the scope full', function () {
  assertFullPassCampaign(stored<{ text: string }>(this, 'workflow').text);
});

type Doc = { concurrency?: any; jobs: Record<string, Record<string, any>> };
const BREAKS: Record<string, (doc: Doc) => void> = {
  'a lane under no scope': (doc) => delete doc.jobs[LANE]!['with'].scope,
  'a lane under the scope diff': (doc) => (doc.jobs[LANE]!['with'].scope = 'diff'),
  'lanes that are not the announced ones': (doc) => (doc.jobs[LANE]!['strategy'].matrix.lane = [1, 2, 3]),
  'no bound on the lanes at once': (doc) => delete doc.jobs[LANE]!['strategy']['max-parallel'],
  'every simultaneous job of the account': (doc) => (doc.jobs[LANE]!['strategy']['max-parallel'] = 20),
  'a failed lane that cancels the others': (doc) => (doc.jobs[LANE]!['strategy']['fail-fast'] = true),
  'lanes named apart from their download': (doc) => (doc.jobs[LANE]!['name'] = 'lane-${{ matrix.lane }}'),
  'a plan under no scope': (doc) => delete doc.jobs[PLAN]!['env'].AOS_MUTATION_SCOPE,
  'a judge under no scope': (doc) => delete doc.jobs[JUDGE]!['env'].AOS_MUTATION_SCOPE,
  'a judge skipped when a lane fails': (doc) => delete doc.jobs[JUDGE]!['if'],
  'a judge that runs after a cancellation': (doc) => (doc.jobs[JUDGE]!['if'] = '${{ always() }}'),
  'a judge that waits for no lane': (doc) => (doc.jobs[JUDGE]!['needs'] = [PLAN]),
  'a judge without its admission': (doc) => doc.jobs[JUDGE]!['steps'].shift(),
  'an admission that takes a failed lane': (doc) =>
    (doc.jobs[JUDGE]!['steps'][0].run = 'test "$PLAN_RESULT" = success'),
  'the announced lanes inside the command': (doc) => {
    const collect = doc.jobs[JUDGE]!['steps'].find((step: { id?: string }) => step.id === 'replay');
    collect.run = HOSTED('collect "' + ANNOUNCED + '"');
  },
  'a judge that trusts the announced plan': (doc) => {
    const steps = doc.jobs[JUDGE]!['steps'];
    doc.jobs[JUDGE]!['steps'] = steps.filter((step: { run?: string }) => step.run !== HOSTED('lanes'));
  },
  'no concurrency group': (doc) => delete doc.concurrency,
  'a running pass cancelled by the next': (doc) => (doc.concurrency['cancel-in-progress'] = true),
  'no word on cancelling in progress': (doc) => delete doc.concurrency['cancel-in-progress'],
  'a group per run': (doc) => (doc.concurrency.group = 'mutation-full-${{ github.run_id }}'),
  'a group per branch': (doc) => (doc.concurrency.group = 'mutation-full-${{ github.ref }}'),
  'a group on the lanes': (doc) => (doc.jobs[LANE]!['concurrency'] = { ...doc.concurrency }),
  'no queue': (doc) => delete doc.concurrency.queue,
  'a queue of one': (doc) => (doc.concurrency.queue = 'single'),
  'another key in the group': (doc) => (doc.concurrency['cancel-pending'] = false),
  'a campaign with a job of its own': (doc) =>
    (doc.jobs['extra'] = { 'runs-on': 'ubuntu-24.04', steps: [{ run: 'true' }] }),
  'a plan that gives the matrix no lanes': (doc) => delete doc.jobs[PLAN]!['outputs'],
  'a plan that hides its refusal': (doc) => delete doc.jobs[PLAN]!['outputs'].refused,
  'lanes behind a refused plan': (doc) => delete doc.jobs[LANE]!['if'],
  'an admission that takes skipped lanes': (doc) =>
    (doc.jobs[JUDGE]!['steps'][0].run =
      'test "$PLAN_RESULT" = success && { test "$LANES_RESULT" = success || test "$LANES_RESULT" = skipped; }'),
  'a judge that does not name a refusal': (doc) => {
    const steps = doc.jobs[JUDGE]!['steps'];
    doc.jobs[JUDGE]!['steps'] = steps.filter((step: { id?: string }) => step.id !== 'refused');
  },
  'a judge with a shallow checkout': (doc) => {
    const checkout = doc.jobs[JUDGE]!['steps'].find((step: { uses?: string }) =>
      step.uses?.startsWith('actions/checkout@'),
    );
    checkout.with['fetch-depth'] = 2;
  },
  'a daily schedule': (doc: any) => (doc.on.schedule = [{ cron: '0 3 * * *' }]),
  'no schedule': (doc: any) => delete doc.on.schedule,
  'a plan that does not derive the lanes': (doc) => {
    const steps = doc.jobs[PLAN]!['steps'];
    doc.jobs[PLAN]!['steps'] = steps.filter((step: { run?: string }) => step.run !== HOSTED('lanes'));
  },
  'a plan that announces underived lanes': (doc) => {
    const steps = doc.jobs[PLAN]!['steps'];
    const derived = steps.findIndex((step: { run?: string }) => step.run === HOSTED('lanes'));
    steps.splice(derived + 1, 0, { run: 'echo \'lanes=[1]\' >> "$GITHUB_OUTPUT"' });
  },
  'lanes that call another workflow': (doc) => (doc.jobs[LANE]!['uses'] = './.github/workflows/gate-run.yml'),
  'lanes that do not wait for the plan': (doc) => delete doc.jobs[LANE]!['needs'],
  'lanes that may write the contents': (doc) => (doc.jobs[LANE]!['permissions'].contents = 'write'),
  'another key in the lane strategy': (doc) => (doc.jobs[LANE]!['strategy']['continue-on-error'] = true),
  'a judge that may write the contents': (doc) => (doc.jobs[JUDGE]!['permissions'].contents = 'write'),
  'a download under a stored token': (doc) => {
    const fetch = doc.jobs[JUDGE]!['steps'].find(
      (step: { env?: Record<string, string> }) => step.env?.['GH_TOKEN'],
    );
    fetch.env.GH_TOKEN = '${{ secrets.GH_TOKEN }}';
  },
  'a collect without the announced lanes': (doc) => {
    const collect = doc.jobs[JUDGE]!['steps'].find((step: { id?: string }) => step.id === 'replay');
    delete collect.env.AOS_ANNOUNCED_LANES;
  },
  'a judge that downloads before it plans': (doc) => {
    const steps = doc.jobs[JUDGE]!['steps'];
    const [fetch] = steps.splice(steps.findIndex(fetchStep), 1);
    steps.splice(steps.findIndex(laneStep), 0, fetch);
  },
  'a judge that downloads nothing': (doc) => {
    const steps = doc.jobs[JUDGE]!['steps'];
    steps.splice(steps.findIndex(fetchStep), 1);
  },
  'a judge that collects before it downloads': (doc) => {
    const steps = doc.jobs[JUDGE]!['steps'];
    const [collect] = steps.splice(steps.findIndex(collectStep), 1);
    steps.splice(steps.findIndex(fetchStep), 0, collect);
  },
  'a judge that mutates': (doc) =>
    doc.jobs[JUDGE]!['steps'].splice(2, 0, { run: 'sh tools/runtime/gate-job.sh -- npx stryker run' }),
  'a judge that replays with the gate': (doc) =>
    doc.jobs[JUDGE]!['steps'].splice(2, 0, { run: 'node --import tsx tools/test-gate/src/main.ts replay' }),
  'a judge that takes the inventory of a lane': (doc) =>
    doc.jobs[JUDGE]!['steps'].splice(2, 0, { run: HOSTED('inventory 1') }),
  'a judge that verifies a lane': (doc) =>
    doc.jobs[JUDGE]!['steps'].splice(2, 0, { run: HOSTED('verify 1') }),
  'a judge that replays a lane': (doc) => doc.jobs[JUDGE]!['steps'].splice(2, 0, { run: HOSTED('replay 1') }),
};

const laneStep = (step: { run?: string }) => step.run === HOSTED('lanes');
const fetchStep = (step: { env?: Record<string, string> }) => step.env?.['GH_TOKEN'] !== undefined;
const collectStep = (step: { id?: string }) => step.id === 'replay';

Then(
  'a copy of mutation-full.yml with {string} is refused by the rules of the full pass, saying {string}',
  function (fault: string, refusal: string) {
    const original = stored<{ text: string }>(this, 'workflow').text;
    // The committed file holds: the refusal below is the fault's, not one the file already had.
    assertFullPassCampaign(original);
    const doc = parse(original) as Doc;
    const edit = BREAKS[fault];
    assert.ok(edit !== undefined, 'no such fault: ' + fault);
    edit(doc);
    const broken = stringify(doc);
    assert.notEqual(broken, stringify(parse(original)));
    // Refused by the check of its own fault, never by another that the copy breaks too.
    // Node adds the compared values after the message of a deep comparison: its first line is the message given.
    let refused: unknown;
    try {
      assertFullPassCampaign(broken);
    } catch (error) {
      refused = error;
    }
    assert.ok(refused instanceof assert.AssertionError, 'the copy with ' + fault + ' is accepted');
    assert.equal(refused.message.split('\n')[0], refusal);
  },
);

/** The scope of a lane: `diff` unless its caller says `full`, and every command of the plan or the download under it. */
const LANE_BREAKS: Record<string, (doc: Doc & { on: any }) => void> = {
  'a scope that defaults to full': (doc) => (doc.on.workflow_call.inputs.scope.default = 'full'),
  'a scope its caller must give': (doc) => (doc.on.workflow_call.inputs.scope.required = true),
  'no scope': (doc) => delete doc.on.workflow_call.inputs.scope,
  'a mutation producer under no scope': (doc) =>
    delete doc.jobs['mutation']!['steps'].find(scopedStep).env.AOS_MUTATION_SCOPE,
  'a replay under no scope': (doc) => {
    const steps = doc.jobs['replay']!['steps'].filter(scopedStep);
    delete steps[steps.length - 1].env.AOS_MUTATION_SCOPE;
  },
  'a download under the scope full': (doc) =>
    (doc.jobs['replay']!['steps'].find(scopedStep).env.AOS_MUTATION_SCOPE = 'full'),
};

function scopedStep(step: { env?: Record<string, string> }): boolean {
  return step.env?.['AOS_MUTATION_SCOPE'] !== undefined;
}

Then(
  'a copy of gate-lane.yml with {string} is refused by the rules of the native lane',
  function (fault: string) {
    const original = stored<{ text: string }>(this, 'workflow').text;
    assertGateLane(original);
    const doc = parse(original) as Doc & { on: any };
    const edit = LANE_BREAKS[fault];
    assert.ok(edit !== undefined, 'no such fault: ' + fault);
    edit(doc);
    const broken = stringify(doc);
    assert.notEqual(broken, stringify(parse(original)));
    assert.throws(() => assertGateLane(broken), assert.AssertionError);
  },
);
