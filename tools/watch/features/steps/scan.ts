import assert from 'node:assert/strict';
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { IntentRefusal, parseIntent } from '@architect-os/contracts';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { SCAN, publishedBy } from '../../src/application/scan.js';
import { intentFormPath } from '../../src/application/maintain.js';
import { BandsRefusal, dayAfter } from '../../src/domain/bands.js';
import type { GateJob } from '../../src/domain/gate-runs.js';
import { filesOf } from '../../src/domain/scan.js';
import type { HeldRun } from '../../src/infrastructure/in-memory-ci.js';
import { SCANS } from '../../src/infrastructure/scan-command.js';
import { parseScans } from '../../src/infrastructure/scan-schema.js';
import { runScanJob } from '../../src/main.js';
import { changed, committed } from './bands-files.js';
import { hostedEnv, logOf, newScene, outputsOf, queueOf, run, sceneOf } from './band-scene.js';
import { heldRun } from './ci-runs.js';
import { Given, REPOSITORY, Then, When } from './support.js';

const WORKFLOW = 'codebase-scan.yml';
const HOSTED = {
  GITHUB_WORKFLOW_REF: `cdeust/architect-os/.github/workflows/${WORKFLOW}@refs/heads/main`,
  GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
};
const COMMITTED = 'run/state/committed.txt';
/** The step of the model, as `codebase-scan.yml` names it. */
const SCAN_STEP = 'Ask Claude to read the area';

/** What `git ls-files` lists: two files of each area, and two no area reads. */
const LISTED = [
  '.github/workflows/gate.yml',
  'README.md',
  'data/sql/one.sql',
  'gateway/src/main.ts',
  'modules/broker/src/main.ts',
  'packages/contracts/src/intent.ts',
  'packages/sandbox/features/step.feature',
  'packages/sandbox/profiles/reviewer.json',
  'packages/sandbox/prompts/build.md.txt',
  'packages/sandbox/src/builder.ts',
  'packages/sandbox/src/step.ts',
  'platform.json',
  'plugins/deliver/hook.mjs',
  'scripts/one.mjs',
  'stryker.config.mjs',
  'tools/deliver/src/main.ts',
  'tools/evidence/src/main.ts',
  'tools/plan/src/main.ts',
  'tools/test-gate/src/main.ts',
  'tools/watch/src/main.ts',
];

type Ended = 'success' | 'failure' | 'skipped';
const jobOf = (name: string, conclusion: Ended, steps: GateJob['steps']): GateJob => ({
  name,
  attempt: 1,
  conclusion,
  runner: 7,
  completedAt: '2026-03-01T03:00:00Z',
  steps,
});
/** The jobs of one run by what became of its scan: how its step of the model and the publication of its alerts ended. */
const OUTCOMES: Record<string, { model?: Ended; publication: Ended }> = {
  published: { model: 'success', publication: 'success' },
  unpublished: { model: 'success', publication: 'failure' },
  failed: { model: 'failure', publication: 'skipped' },
  skipped: { model: 'skipped', publication: 'skipped' },
  absent: { publication: 'skipped' },
};
function jobsOf(area: string, outcome: string): GateJob[] {
  const { model, publication } = OUTCOMES[outcome]!;
  const asked = model === undefined ? [] : [{ name: SCAN_STEP, conclusion: model }];
  return [
    // Neither another job with a step of that name nor another area is a scan of this one.
    jobOf('Select', 'success', [{ name: SCAN_STEP, conclusion: 'success' }]),
    jobOf(`${SCAN}${area}`, model ?? 'failure', [{ name: 'Checkout', conclusion: 'success' }, ...asked]),
    jobOf(`Report ${area} / Validate`, 'success', []),
    jobOf(publishedBy(area), publication, []),
    jobOf(publishedBy('another'), 'success', []),
  ];
}

const ORIGINS: Record<string, Partial<HeldRun>> = {
  '': {},
  ' from a fork': { repository: 'other/architect-os' },
  ' from another branch': { branch: 'other' },
  ' from a pull request': { event: 'pull_request' },
};
Given(/^a repository that was scanned(.*) as "(.*)"$/, function (from: string, calls: string) {
  const scene = newScene(this);
  cpSync(join(REPOSITORY, SCANS), join(scene.root, SCANS));
  writeFileSync(join(scene.root, COMMITTED), `${LISTED.join('\n')}\n`);
  const origin = ORIGINS[from];
  assert.ok(origin !== undefined, from);
  for (const [index, call] of calls.split(' ').filter(Boolean).entries()) {
    const [area, outcome, day] = call.split(':') as [string, string, string];
    const jobs = jobsOf(area, outcome);
    scene.runs.push(
      heldRun(String(index + 1), WORKFLOW, `2026-03-${day}T02:17:00Z`, ['success'], { ...origin, jobs }),
    );
  }
});

Given('GitHub does not give the runs of the scan', function () {
  sceneOf(this).missing = WORKFLOW;
});
Given('the file of the areas is gone', function () {
  rmSync(join(sceneOf(this).root, SCANS));
});
Given('the list of the committed files is gone', function () {
  rmSync(join(sceneOf(this).root, COMMITTED));
});
Given('no committed file is in the area', function () {
  writeFileSync(join(sceneOf(this).root, COMMITTED), 'README.md\n');
});

When('the job "select" of the scan runs', async function () {
  const scene = sceneOf(this);
  await run(scene, ['select'], runScanJob, { ...hostedEnv(scene), ...HOSTED });
});
When(
  /^the job "hold" of the scan runs for the area "([^"]+)" with the alerts "(.+)"$/,
  async function (area: string, alerts: string) {
    const scene = sceneOf(this);
    const env = { ...hostedEnv(scene), ...HOSTED, AREA: area, ALERTS: alerts };
    await run(scene, ['hold'], runScanJob, env);
  },
);
const PLACES: Record<string, string> = {
  'the workflow bands': HOSTED.GITHUB_WORKFLOW_REF.replace(WORKFLOW, 'bands.yml'),
  'another branch': HOSTED.GITHUB_WORKFLOW_REF.replace('heads/main', 'heads/next'),
};
When(
  /^the job "select" of the scan runs with (the workflow bands|another branch)$/,
  async function (place: string) {
    const scene = sceneOf(this);
    const reference = PLACES[place];
    assert.ok(reference !== undefined, place);
    await run(scene, ['select'], runScanJob, {
      ...hostedEnv(scene),
      ...HOSTED,
      GITHUB_WORKFLOW_REF: reference,
    });
  },
);

Then('it exits {int}, reads the area {string} and gives its files', function (code: number, area: string) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.code, scene.err], [code, '']);
  const { files, ...rest } = outputsOf(scene);
  assert.deepEqual(rest, { area });
  const scans = parseScans(committed(SCANS));
  const held = scans.areas.find(({ id }) => id === area)!;
  assert.deepEqual(JSON.parse(files!), filesOf(held, scans.unscanned, LISTED));
});
Then('the files it gives are {string}', function (files: string) {
  assert.deepEqual(JSON.parse(outputsOf(sceneOf(this))['files']!), files.split(' '));
});
Then(/^it exits (\d), reads no area and says (.+)$/, function (code: string, line: string) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.code, scene.err], [Number(code), '']);
  assert.deepEqual(outputsOf(scene), {});
  assert.deepEqual(logOf(scene).at(-1), JSON.parse(line));
});
Then('it exits {int}, warns {string} and outputs nothing', function (code: number, warning: string) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.code, scene.err], [code, `${warning}\n`]);
  assert.deepEqual(outputsOf(scene), {});
});
Then('the log of the scan says:', function (table: DataTable) {
  assert.deepEqual(
    logOf(sceneOf(this)),
    table.raw().map(([line]) => JSON.parse(line!) as unknown),
  );
});
Then('it asked for the runs from {string} to {string}', function (from: string, to: string) {
  // The adapter asks for a long time in parts, each beginning on the day after the end of the one before.
  const parts = sceneOf(this).asked.map((url) => new URL(url).searchParams.get('created')!.split('..'));
  assert.deepEqual([parts[0]![0], parts.at(-1)![1]], [from, to]);
  for (const [index, [start]] of parts.slice(1).entries())
    assert.equal(start, dayAfter(parts[index]![1]!, 1));
});

Then(
  'it exits {int} and its one intent {string} is one the Plan reads, whose problem ends with:',
  function (code: number, name: string, evidence: string) {
    const scene = sceneOf(this);
    assert.deepEqual([scene.code, scene.err], [code, '']);
    assert.deepEqual(readdirSync(queueOf(scene)), [name]);
    const text = readFileSync(join(queueOf(scene), name), 'utf8');
    const form = parseIntentForm(JSON.parse(committed(intentFormPath())));
    // Held as a draft: the owner's triage alone makes it ready.
    assert.throws(() => parseIntent(form, text), IntentRefusal);
    parseIntent(form, text.replace('Status: draft', 'Status: ready'));
    const problem = text.split('\n## ').find((part) => part.startsWith('Problem\n'))!;
    const { intent } = parseScans(committed(SCANS));
    assert.equal(problem.trim(), `Problem\n\n${intent.sections['Problem']}\n\n${evidence}`);
  },
);

Then('every part of the intent of a scan is a part of the form of the Plan', function () {
  const { sections } = parseIntentForm(JSON.parse(committed(intentFormPath())));
  const titles = sections.map(({ title }) => title as string);
  for (const title of Object.keys(parseScans(committed(SCANS)).intent.sections))
    assert.ok(titles.includes(title), title);
});

const copyWith = (path: string, value: string): string =>
  changed(JSON.parse(committed(SCANS)), path, JSON.parse(value));
Then(
  /^a copy of the areas with (\S+) set to (.+) is refused as "([^"]+)"$/,
  function (path: string, value: string, message: string) {
    assert.throws(() => parseScans(copyWith(path, value)), { constructor: BandsRefusal, message });
  },
);
Then(/^a copy of the areas with (\S+) set to (.+) loads$/, function (path: string, value: string) {
  parseScans(copyWith(path, value));
});
