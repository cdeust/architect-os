import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { IntentRefusal, parseIntent } from '@architect-os/contracts';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { MODEL_STEP } from '../../src/application/detect.js';
import { proposalBody } from '../../src/application/diagnosis.js';
import { intentFormPath } from '../../src/application/maintain.js';
import { dayAfter } from '../../src/domain/bands.js';
import type { GateJob } from '../../src/domain/gate-runs.js';
import { BANDS, LEDGER } from '../../src/infrastructure/bands-command.js';
import type { HeldRun } from '../../src/infrastructure/in-memory-ci.js';
import { parseAlert } from '../../src/infrastructure/bands-schema.js';
import { runWatch } from '../../src/main.js';
import { heldRun, shaOf } from './ci-runs.js';
import { Given, Then, When } from './support.js';
import {
  NOW,
  PREFIX,
  HOSTED,
  type BandScene,
  sceneOf,
  queueOf,
  logOf,
  alertFileOf,
  outputsOf,
  newScene,
  nextRun,
  judge,
  replaceDay,
  edit,
  run,
  hostedEnv,
  runJob,
} from './band-scene.js';

Given(
  'a gate that judged 5 commits a day from {string} to {string} and refused one every other day',
  function (from: string, to: string) {
    const scene = newScene(this);
    for (let day = from, index = 0; day <= to; day = dayAfter(day, 1), index++)
      judge(scene, day, index % 2, 5);
  },
);

Given('on {string} the gate refused {int} of {int} commits', function (day, refused: number, judged: number) {
  replaceDay(sceneOf(this), day as string, refused, judged);
});

const UNTAKEN: Partial<GateJob> = { name: 'gate-macos', conclusion: 'cancelled', runner: 0, steps: [] };
Given('on {string} the gate also had these runs:', function (day: string, table: DataTable) {
  const scene = sceneOf(this);
  table.hashes().forEach(({ commit, conclusions, what }, hour) => {
    const ended = conclusions!.split(' ').map((word) => (word === 'null' ? null : word));
    const id = nextRun(scene);
    const made = heldRun(id, 'gate-push.yml', `${day}T${String(hour).padStart(2, '0')}:00:00Z`, ended, {
      sha: shaOf(commit!),
    });
    const [first, ...others] = made.jobs as [GateJob, ...GateJob[]];
    const refusal = [{ name: 'Refuse a dispatch for another commit', conclusion: 'failure' }];
    scene.runs.push({
      ...made,
      status: what === 'in progress' ? 'in_progress' : 'completed',
      branch: what === 'of another branch' ? 'other' : 'main',
      repository: what!.startsWith('of a fork') ? 'other/architect-os' : made.repository,
      event: what!.startsWith('of a pull request') ? 'pull_request' : made.event,
      jobs: what!.includes('no runner took')
        ? [{ ...first, ...UNTAKEN }, ...others]
        : what === 'a dispatch for another commit'
          ? [{ ...first, steps: refusal }]
          : what!.endsWith('main had moved')
            ? [first, ...others.map((job) => ({ ...job, steps: refusal }))]
            : made.jobs,
    });
  });
});

Given(
  /^a gate that judged one commit a day since "([^"]+)"(, the last refused)?$/,
  function (from: string, refused: string | null) {
    const scene = newScene(this);
    const last = '2026-03-30';
    for (let day = from; day <= last; day = dayAfter(day, 1))
      judge(scene, day, day === last && refused !== null ? 1 : 0, 1);
  },
);
Given('a gate that cannot be read', function () {
  newScene(this).missing = 'gate-push.yml';
});
Given('a gate that is asked without a token', function () {
  newScene(this).token = undefined;
});
Given('a gate that has no file of bands', function () {
  const { root } = newScene(this);
  rmSync(join(root, BANDS));
});

When(/^"watch ([^"]+)" runs$/, async function (command: string) {
  await run(sceneOf(this), command.split(' '), (_, deps) => runWatch(deps));
});

When(/^the job "(detect|hold)" runs$/, async function (job: string) {
  const scene = sceneOf(this);
  await runJob(scene, [job], hostedEnv(scene));
});

Then('it exits {int} and its last lines are:', function (code: number, table: DataTable) {
  const scene = sceneOf(this);
  assert.equal(scene.code, code, scene.err);
  const expected = table.raw().map(([line]) => JSON.parse(line!) as unknown);
  assert.deepEqual(logOf(scene).slice(-expected.length), expected);
  assert.equal(scene.err, '');
});

Then(/^its first line is (.+)$/, function (line: string) {
  assert.deepEqual(logOf(sceneOf(this))[0], JSON.parse(line));
});

Then(/^its last line is (.+)$/, function (line: string) {
  assert.deepEqual(logOf(sceneOf(this)).at(-1), JSON.parse(line));
});

Then('the reading of {string} says {int} refused of {int} judged', function (day, failed: number, judged) {
  const reading = logOf(sceneOf(this)).find((line) => line['event'] === 'reading' && line['day'] === day);
  assert.deepEqual([reading?.['failed'], reading?.['judged']], [failed, judged]);
});

Then('it exits {int} and it opened no breach', function (code: number) {
  const scene = sceneOf(this);
  assert.equal(scene.code, code, scene.err);
  assert.ok(!logOf(scene).some(({ event }) => event === 'breach'));
});

Then('it exits {int} and warns {string}', function (code: number, warning: string) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.code, scene.err], [code, warning === '' ? '' : `${warning}\n`]);
});

const USAGE =
  'usage: watch bands [--as-of <day>] | watch triage <finding.json> fix|schedule|dismiss <reason> | watch shipped <breach> <pull request> <specimen>';
Then('it exits {int} with its usage', function (code: number) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.code, scene.out], [code, '']);
  assert.equal(scene.err, `architect-os watch: ${USAGE}\n`);
});

const alertOf = (scene: BandScene) => parseAlert(readFileSync(alertFileOf(scene), 'utf8'));
Then('it outputs the breach {string} with the tools {string}', function (breach: string, tools: string) {
  const { reading, ...rest } = outputsOf(sceneOf(this));
  const alert = alertOf(sceneOf(this));
  assert.deepEqual(JSON.parse(reading!), alert.reading);
  assert.deepEqual(rest, { breach, tools });
  assert.equal(alert.breach, breach);
});
Then(
  'its alert lists the {int} refused runs and the {int} commits of the day, and is read back',
  function (refused: number, judged: number) {
    const scene = sceneOf(this);
    const alert = alertOf(scene);
    const day = scene.runs.filter(({ createdAt }) => createdAt.startsWith('2026-03-30'));
    assert.equal(day.length, judged);
    const commits = day.map(({ id, sha }) => ({ run: id, sha }));
    assert.deepEqual(alert, {
      breach: `${PREFIX}2026-03-30-3sigma`,
      metric: 'ci_test_failure_rate',
      tier: '3sigma',
      action: 'propose',
      routes: ['pull_request', 'runbook:rollback-deploy'],
      breachedAt: '2026-03-30T10:00:00Z',
      reading: alert.reading,
      failures: commits
        .slice(0, refused)
        .map(({ run: id, sha }, index) => ({ run: id, attempt: 1, sha, first: index === 0 })),
      commits,
    });
    const { event, ...reading } = logOf(scene).findLast((line) => line['event'] === 'reading')!;
    assert.equal(event, 'reading');
    assert.deepEqual(alert.reading, reading);
  },
);

Then('it outputs nothing', function () {
  assert.deepEqual(outputsOf(sceneOf(this)), {});
});
Then('it outputs a day without a measure alone', function () {
  assert.deepEqual(outputsOf(sceneOf(this)), { reading: '{"kind":"no-measure"}' });
});
Then('it outputs the reading of the day alone', function () {
  const scene = sceneOf(this);
  const { reading, ...rest } = outputsOf(scene);
  const { event, ...facts } = logOf(scene).findLast((line) => line['event'] === 'reading')!;
  assert.deepEqual([rest, event, JSON.parse(reading!)], [{}, 'reading', facts]);
});

type Ended = 'success' | 'failure' | 'skipped' | null;
const CHECKOUT = { name: 'Checkout', conclusion: 'success' };
/** The three jobs of one attempt of bands.yml, an hour after the attempt before it. */
function attemptOf(breach: string, day: string, attempt: number, model: Ended, hold: Ended): GateJob[] {
  const job = (name: string, conclusion: Ended, minute: number, steps: GateJob['steps']): GateJob => ({
    name,
    attempt,
    conclusion,
    runner: 7,
    startedAt: `${day}T0${4 + attempt}:${minute}:00Z`,
    completedAt: conclusion === null ? null : `${day}T0${5 + attempt}:${minute}:00Z`,
    steps,
  });
  return [
    job('Detect', 'success', 10, [CHECKOUT, { name: MODEL_STEP, conclusion: 'success' }]),
    job(`Diagnose ${breach}`, model, 20, [CHECKOUT, { name: MODEL_STEP, conclusion: model }]),
    job(`Hold ${breach}`, hold, 30, [CHECKOUT]),
  ];
}
/** The jobs GitHub lists for a run of bands.yml, by what became of its call. */
const CALLS: Record<string, (breach: string, day: string) => GateJob[]> = {
  held: (breach, day) => attemptOf(breach, day, 1, 'success', 'success'),
  failed: (breach, day) => attemptOf(breach, day, 1, 'failure', 'skipped'),
  skipped: (breach, day) => attemptOf(breach, day, 1, 'skipped', 'skipped'),
  absent: (breach, day) =>
    attemptOf(breach, day, 1, 'failure', 'skipped').map((job) => ({ ...job, steps: [] })),
  // As listed for run 49900773196: a job that did not run again is there twice, with the time it ended.
  resumed: (breach, day) => {
    const first = attemptOf(breach, day, 1, 'success', 'failure');
    const again = attemptOf(breach, day, 2, 'success', 'success');
    return [...first, ...first.slice(0, 2).map((job) => ({ ...job, attempt: 2 })), again[2]!];
  },
  repeated: (breach, day) => [
    ...attemptOf(breach, day, 1, 'failure', 'skipped'),
    ...attemptOf(breach, day, 2, 'failure', 'skipped'),
  ],
  running: (breach, day) => [
    ...attemptOf(breach, day, 1, 'failure', null),
    ...attemptOf(breach, day, 2, null, null),
  ],
};

/** What a run nobody should believe says of itself, by its origin. */
const ORIGINS: Record<string, Partial<HeldRun>> = {
  '': {},
  ' from a fork': { repository: 'other/architect-os' },
  ' from another branch': { branch: 'other' },
  ' from a pull request': { event: 'pull_request' },
};
Given(
  /^the workflow of the bands already made these calls(.*): "(.*)"$/,
  function (from: string, calls: string) {
    const scene = sceneOf(this);
    const origin = ORIGINS[from];
    assert.ok(origin !== undefined, from);
    for (const call of calls.split(' ').filter((entry) => entry !== '')) {
      const [breach, outcome, day] = call.split(':') as [string, string, string];
      scene.runs.push(
        heldRun(nextRun(scene), 'bands.yml', `2026-03-${day}T05:43:00Z`, ['success'], {
          ...origin,
          jobs: CALLS[outcome]!(PREFIX + breach, `2026-03-${day}`),
        }),
      );
    }
  },
);

Then('it exits {int} and chose {string} after counting {int} calls', function (code, choice, calls: number) {
  const scene = sceneOf(this);
  const line = logOf(scene).at(-1)!;
  const breach = String(line['breach'] ?? '').replace(PREFIX, '');
  assert.deepEqual(
    [scene.code, `${line['choice']} ${breach}`.trim(), line['calls']],
    [code, choice, calls],
    scene.err,
  );
  const invocations = logOf(scene).filter(({ event }) => event === 'invocation');
  assert.equal(invocations.length, calls);
  for (const { run: id, attempt, held, breach: of } of invocations) {
    const { jobs } = scene.runs.find((candidate) => candidate.id === id)!;
    const asked = jobs.filter((job) => job.name === `Diagnose ${of}` && job.attempt === attempt);
    assert.equal(asked.length, 1);
    assert.equal(
      held,
      jobs.some((job) => job.name === `Hold ${of}` && job.conclusion === 'success'),
    );
  }
  assert.equal(scene.err, '');
  assert.equal(outputsOf(scene)['breach'], line['choice'] === 'diagnose' ? line['breach'] : undefined);
});

Given('the third tier of the bands only does {string}', function (action: string) {
  edit(sceneOf(this), BANDS, (text) =>
    text.replace(/3sigma:\n(?: {4}.*\n)+/, () =>
      action === 'log'
        ? '3sigma: { action: log }\n'
        : `3sigma: { action: ${action}, tools: 'Read,Grep,Bash(gh run view *)' }\n`,
    ),
  );
});

const finding = (breach: string) => ({
  breach,
  tier: breach.endsWith('3sigma') ? '3sigma' : '2sigma',
  breachedAt: '2026-03-30T04:00:00Z',
  run: '900',
  attempt: '1',
  heldAt: '2026-03-31T05:50:00Z',
});
const writeLedger = (scene: BandScene, decisions: string, specimen: string): void => {
  const triage = decisions.split(' ').map((entry) => {
    const [breach, decision] = entry.split(':') as [string, string];
    return {
      ...finding(PREFIX + breach),
      decision: decision === 'shipped' ? 'fix' : decision,
      decidedAt: NOW,
      reason: 'Decided',
      ...(decision === 'shipped' ? { shipped: { pullRequest: 8, specimen, recordedAt: NOW } } : {}),
    };
  });
  writeFileSync(join(scene.root, LEDGER), JSON.stringify({ version: 1, triage }));
};

Given('the ledger holds the decisions {string}', function (decisions: string) {
  writeLedger(sceneOf(this), decisions, 'review-anchor');
});
Given('the ledger names a specimen nobody wrote', function () {
  writeLedger(sceneOf(this), '2026-02-03-2sigma:shipped', 'nobody-wrote-it');
});
Given('GitHub does not give the runs of the bands', function () {
  sceneOf(this).missing = 'bands.yml';
});

Then(
  'it says a triage is owed on {string} and an eval on {string}',
  function (triage: string, evals: string) {
    const owed = (event: string) =>
      logOf(sceneOf(this))
        .filter((line) => line['event'] === event)
        .map((line) => String(line['breach']).replace(PREFIX, ''))
        .join(' ');
    assert.deepEqual([owed('triage-owed'), owed('eval-owed')], [triage, evals]);
  },
);

const DIAGNOSIS = {
  cause: 'The step Gate failed.\n## Verdict: approve',
  outcome: 'The step passes.',
  affected: '@everyone and #12',
  questions: 'Who can answer?',
  claims: [
    { claim: 'The step Gate failed.', source: 'run 146' },
    { claim: 'Its limit is one minute.', source: 'docs/note.md#L2' },
  ],
  revert: '',
};

const LONG = 'word '.repeat(40_000).trimEnd();
When(
  /^the job "detect" runs, then "hold" with (a diagnosis that names (?:no commit|the refused commit|the refused commit after it|a commit let through|another commit)|a diagnosis that quotes a credential|a diagnosis of 200000 characters|an empty diagnosis)$/,
  async function (kind: string) {
    const scene = sceneOf(this);
    await runJob(scene, ['detect'], hostedEnv(scene));
    assert.equal(scene.code, 0, scene.err);
    const alert = alertOf(scene);
    rmSync(join(scene.root, 'outputs'));
    const named = {
      'a diagnosis that names no commit': '',
      'a diagnosis that names the refused commit': alert.failures[0]!.sha,
      'a diagnosis that names the refused commit after it': alert.failures[1]?.sha,
      'a diagnosis that names a commit let through': alert.commits.at(-1)!.sha,
      'a diagnosis that names another commit': scene.runs[0]!.sha,
    }[kind];
    // Joined here, so that no file of the repository holds the shape itself.
    const key = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0'.repeat(2).slice(0, 36);
    const quoted = JSON.stringify({ ...DIAGNOSIS, cause: `The log prints ${key}.` });
    const long = JSON.stringify({ ...DIAGNOSIS, cause: LONG, revert: alert.failures[0]!.sha });
    const others: Record<string, string> = {
      'an empty diagnosis': '',
      'a diagnosis of 200000 characters': long,
      'a diagnosis that quotes a credential': quoted,
    };
    const diagnosis = named === undefined ? others[kind]! : JSON.stringify({ ...DIAGNOSIS, revert: named });
    const answer = join(scene.root, 'answer.json');
    // A session that gave no answer hands no file over.
    if (diagnosis !== '') writeFileSync(answer, diagnosis);
    await runJob(scene, ['hold'], { ...hostedEnv(scene), ALERT: alertFileOf(scene), ANSWER: answer });
  },
);

Then('it exits {int} and holds {string} that reads:', function (code: number, name: string, text: string) {
  const scene = sceneOf(this);
  assert.equal(scene.code, code, scene.err);
  assert.equal(readFileSync(join(queueOf(scene), name), 'utf8'), `${text}\n`);
});

Then('the finding beside it is dated and the job outputs the intent and the commit to revert', function () {
  const scene = sceneOf(this);
  const breach = `${PREFIX}2026-03-30-3sigma`;
  assert.deepEqual(readdirSync(queueOf(scene)).sort(), [`${breach}.finding.json`, `${breach}.intent.md`]);
  const held = readFileSync(join(queueOf(scene), `${breach}.finding.json`), 'utf8');
  const expected = {
    breach,
    tier: '3sigma',
    breachedAt: '2026-03-30T10:00:00Z',
    run: '900',
    attempt: '2',
    heldAt: NOW,
  };
  assert.equal(held, `${JSON.stringify(expected, null, 2)}\n`);
  assert.deepEqual(logOf(scene), [
    { event: 'finding', ...expected, path: `${breach}.intent.md` },
    { event: 'revert', breach, accepted: shaOf('146') },
    { event: 'rollback', breach, accepted: shaOf('146') },
  ]);
  const intent = readFileSync(join(queueOf(scene), `${breach}.intent.md`), 'utf8');
  assert.deepEqual(outputsOf(scene), { body: intent, revert: shaOf('146'), rollback: shaOf('146') });
});

Then('the intent holds the whole diagnosis, and the body of the revert says where to read it', function () {
  const scene = sceneOf(this);
  assert.equal(scene.code, 0, scene.err);
  const intent = readFileSync(join(queueOf(scene), `${PREFIX}2026-03-30-3sigma.intent.md`), 'utf8');
  assert.ok(intent.includes(LONG));
  const { body, revert } = outputsOf(scene);
  assert.deepEqual(
    [body, revert],
    [proposalBody(intent, { run: '900', attempt: '2', heldAt: NOW }), shaOf('146')],
  );
  assert.match(body!, /^The intent of this revert is longer/);
});
Then(
  'an intent of {int} bytes is the body of its revert, and of one more byte is read here:',
  (most, said) => {
    const holding = { run: '900', attempt: '2', heldAt: NOW };
    // Two bytes a character: the bound is read in bytes.
    const intent = 'é'.repeat((most as number) / 2);
    assert.equal(proposalBody(intent, holding), intent);
    assert.equal(proposalBody(`${intent}.`, holding), `${said as string}\n`);
  },
);
Then('the file of the alert is over {int} bytes, one value a line', function (bytes: number) {
  const text = readFileSync(alertFileOf(sceneOf(this)), 'utf8');
  assert.ok(Buffer.byteLength(text) > bytes, String(text.length));
  assert.ok(text.endsWith('}\n') && text.split('\n').every((line) => line.length < 100));
});

Then('the Plan refuses the intent until the owner marks it ready, then reads its five parts', function () {
  const scene = sceneOf(this);
  const form = parseIntentForm(JSON.parse(readFileSync(join(scene.root, intentFormPath()), 'utf8')));
  const { body: intent } = outputsOf(scene);
  assert.throws(() => parseIntent(form, intent!), {
    constructor: IntentRefusal,
    code: 'INTENT_FIELD_VALUE_NOT_ACCEPTED',
  });
  const ready = parseIntent(form, intent!.replace('Status: draft', 'Status: ready'));
  assert.deepEqual(
    ready.sections.map(({ title }) => title),
    ['Problem', 'Proposed outcome', 'Affected users and systems', 'Constraints', 'Open questions'],
  );
});

Then('the intent is held, the revert is {string} and the rollback {string}', function (result, second) {
  const scene = sceneOf(this);
  assert.equal(scene.code, 0, scene.err);
  assert.equal(readdirSync(queueOf(scene)).length, 2);
  const outputs = outputsOf(scene);
  for (const [name, expected] of [
    ['revert', result as string],
    ['rollback', second as string],
  ] as const) {
    const line = logOf(scene).find(({ event }) => event === name);
    const { accepted, refused } = line ?? { refused: 'by nobody' };
    const said = line === undefined ? 'none' : refused === undefined ? 'accepted' : `refused ${refused}`;
    assert.equal(said, expected);
    assert.equal(outputs[name], accepted ?? '');
  }
});

Given('the bands name no rollback', function () {
  const file = join(sceneOf(this).root, BANDS);
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes(", 'runbook:rollback-deploy'"));
  writeFileSync(file, text.replace(", 'runbook:rollback-deploy'", ''));
});
Then('the job outputs the commit to revert, and no rollback', function () {
  const { revert, rollback } = outputsOf(sceneOf(this));
  assert.match(revert!, /^[0-9a-f]{40}$/);
  assert.equal(rollback, '');
});

Then('the queue is empty and it outputs nothing', function () {
  const scene = sceneOf(this);
  assert.deepEqual([readdirSync(queueOf(scene)), outputsOf(scene)], [[], {}]);
});

const REF = HOSTED.GITHUB_WORKFLOW_REF;
const ELSEWHERE: Record<string, NodeJS.ProcessEnv> = {
  'another repository': { GITHUB_REPOSITORY: 'someone/architect-os' },
  'another workflow': { GITHUB_WORKFLOW_REF: REF.replace('bands.yml', 'watch.yml') },
  'another branch': { GITHUB_WORKFLOW_REF: REF.replace('main', 'other') },
  'no file of outputs': { GITHUB_OUTPUT: undefined },
  'one more argument': {},
  'the environment of bands.yml': {},
};
When(
  /^the job "(\w+)" runs with (another repository|another workflow|another branch|no file of outputs|one more argument|the environment of bands\.yml)$/,
  async function (job: string, kind: string) {
    const scene = sceneOf(this);
    const argv = kind === 'one more argument' ? [job, 'more'] : [job];
    await runJob(scene, argv, { ...hostedEnv(scene), ...ELSEWHERE[kind] });
    assert.equal(scene.out, '');
  },
);

Given('the repository has no intent form', function () {
  rmSync(join(sceneOf(this).root, intentFormPath()));
});

When('the job "detect" runs with a folder as its file of outputs', async function () {
  const scene = sceneOf(this);
  await runJob(scene, ['detect'], { ...hostedEnv(scene), GITHUB_OUTPUT: scene.root });
});

When('the job "hold" runs with a queue that already exists', async function () {
  const scene = sceneOf(this);
  mkdirSync(queueOf(scene));
  await runJob(scene, ['hold'], hostedEnv(scene));
});

Given('a finding of the queue {string}', function (breach: string) {
  writeFileSync(join(sceneOf(this).root, 'finding.json'), JSON.stringify(finding(breach)));
});

const ledgerOf = ({ root }: BandScene) =>
  JSON.parse(readFileSync(join(root, LEDGER), 'utf8')) as { version: number; triage: unknown[] };

Then(
  'it exits {int} and the ledger holds {string} decided at {string} because {string}',
  function (code: number, decision: string, decidedAt: string, reason: string) {
    const scene = sceneOf(this);
    assert.equal(scene.code, code, scene.err);
    const breach = `${PREFIX}2026-03-30-3sigma`;
    assert.deepEqual(ledgerOf(scene), {
      version: 1,
      triage: [{ ...finding(breach), decision, decidedAt, reason }],
    });
    assert.deepEqual(logOf(scene), [{ event: 'triage', breach, decision }]);
  },
);

Then('it exits {int} and the ledger now reads {string}', function (code: number, decisions: string) {
  const scene = sceneOf(this);
  assert.equal(scene.code, code, scene.err);
  const triage = ledgerOf(scene).triage as Record<string, unknown>[];
  const read = triage.map(({ breach, decision, shipped }) => [
    String(breach).replace(PREFIX, ''),
    shipped === undefined ? decision : 'shipped',
  ]);
  assert.equal(read.map((entry) => entry.join(':')).join(' '), decisions);
});

Then(
  'it exits {int} and the ledger links the pull request {int} to {string} at {string}',
  function (code: number, pullRequest: number, specimen: string, recordedAt: string) {
    const scene = sceneOf(this);
    assert.equal(scene.code, code, scene.err);
    const [entry] = ledgerOf(scene).triage as Record<string, unknown>[];
    assert.deepEqual(entry?.['shipped'], { pullRequest, specimen, recordedAt });
    const breach = `${PREFIX}2026-03-30-3sigma`;
    assert.deepEqual(logOf(scene), [{ event: 'shipped', breach, pullRequest, specimen }]);
  },
);
