import assert from 'node:assert/strict';
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { IntentRefusal, parseIntent } from '@architect-os/contracts';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { intentFormPath } from '../../src/application/maintain.js';
import { BandsRefusal } from '../../src/domain/bands.js';
import type { GateJob } from '../../src/domain/gate-runs.js';
import { filesOf } from '../../src/domain/scan.js';
import type { HeldRun } from '../../src/infrastructure/in-memory-ci.js';
import { PARTS, SCANS } from '../../src/infrastructure/scan-command.js';
import { parseCommitted, parseScans } from '../../src/infrastructure/scan-schema.js';
import { runScanJob } from '../../src/main.js';
import { changed, committed } from './bands-files.js';
import {
  hostedEnv,
  logOf,
  newScene,
  outputsOf,
  queueOf,
  run,
  sceneOf,
  type BandScene,
} from './band-scene.js';
import { heldRun } from './ci-runs.js';
import { Given, REPOSITORY, Then, When, type WatchWorld } from './support.js';

const WORKFLOW = 'codebase-scan.yml';
/** As the workflow writes them, and not as the code under test says: `codebase-scan-workflow.feature` holds both to it. */
const SCAN = 'Scan';
const SCAN_STEP = 'Ask Claude to read the part';
const PUBLISH = 'Report / Publish / Alerts';
const UNSENT = 'Unsent';
const WHOLE = 'Whole';
const WHOLE_STEP = 'Say that the part was read whole';
const HOSTED = {
  GITHUB_WORKFLOW_REF: `cdeust/architect-os/.github/workflows/${WORKFLOW}@refs/heads/main`,
  GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
};
const COMMITTED = 'run/state/committed.txt';
/** Half of what one session reads: two such files fill a part, and a third is in the next one. */
const HALF = 262_144;
/** What `git ls-tree` lists: files of each area, and two no area reads. */
const LISTED: [path: string, bytes: number][] = [
  ['.github/workflows/gate.yml', 9],
  ['README.md', 9],
  ['data/sql/one.sql', 9],
  ['gateway/src/main.ts', 9],
  ['modules/broker/src/main.ts', 9],
  ['packages/contracts/src/intent.ts', 9],
  ['packages/sandbox/features/step.feature', 9],
  ['packages/sandbox/profiles/reviewer.json', 9],
  ['packages/sandbox/prompts/build.md.txt', HALF],
  ['packages/sandbox/src/builder.ts', 9],
  ['packages/sandbox/src/start.ts', HALF],
  ['packages/sandbox/src/step.ts', 1],
  ['platform.json', 9],
  ['plugins/deliver/hook.mjs', 9],
  ['scripts/one.mjs', 9],
  ['stryker.config.mjs', 9],
  ['tools/deliver/src/main.ts', 9],
  ['tools/evidence/src/main.ts', 9],
  ['tools/plan/src/main.ts', 9],
  ['tools/test-gate/src/main.ts', 9],
  ['tools/watch/src/main.ts', 9],
];
const entry = (path: string, size: number | string, mode = '100644', type = 'blob'): string =>
  `${mode} ${type} ${'a'.repeat(40)} ${String(size).padStart(7)}\t${path}\0`;
const list = ({ root }: BandScene, ...entries: string[]): void =>
  writeFileSync(join(root, COMMITTED), entries.join(''));

type Ended = 'success' | 'failure' | 'cancelled' | 'skipped';
const jobOf =
  (attempt: number, startedAt: string) =>
  (name: string, conclusion: Ended, steps: GateJob['steps']): GateJob => ({
    name,
    attempt,
    conclusion,
    runner: 7,
    startedAt,
    completedAt: startedAt,
    steps,
  });
/**
 * The jobs of a part by what became of it: how its step of the model, the publication and the step that says it was read
 * whole ended. The job of that last step has none when it was lost or stopped.
 */
const OUTCOMES: Record<string, { model?: Ended; publication: Ended; unsent?: Ended; whole: Ended }> = {
  finished: { model: 'success', publication: 'success', whole: 'success' },
  again: { model: 'success', publication: 'success', whole: 'skipped' },
  unsent: { model: 'success', publication: 'success', unsent: 'failure', whole: 'skipped' },
  stopped: { model: 'success', publication: 'success', unsent: 'cancelled', whole: 'cancelled' },
  lost: { model: 'success', publication: 'success', whole: 'failure' },
  unpublished: { model: 'success', publication: 'failure', whole: 'skipped' },
  unjudged: { model: 'success', publication: 'skipped', whole: 'skipped' },
  failed: { model: 'failure', publication: 'skipped', whole: 'skipped' },
  skipped: { model: 'skipped', publication: 'skipped', whole: 'skipped' },
  absent: { publication: 'skipped', whole: 'skipped' },
};
function jobsOf(part: string, outcome: string, at: string, attempt = 1): GateJob[] {
  const job = jobOf(attempt, at);
  const { model, publication, unsent = 'skipped', whole } = OUTCOMES[outcome]!;
  const asked = model === undefined ? [] : [{ name: SCAN_STEP, conclusion: model }];
  const answered = [{ name: SCAN_STEP, conclusion: 'success' }];
  const taken = { name: 'Decide whether the part was read whole', conclusion: 'success' };
  const said = (conclusion: Ended) => [taken, { name: WHOLE_STEP, conclusion }];
  const ran = whole === 'success' || whole === 'skipped';
  return [
    // No other job with a step of that name, and no other part, is a scan of this one.
    job('Select', 'success', answered),
    job(`${part} / ${SCAN} / ${SCAN}`, 'success', answered),
    job(`${part} / Report / Validate`, 'success', answered),
    job(`${part} / ${SCAN}`, model ?? 'failure', [{ name: 'Checkout', conclusion: 'success' }, ...asked]),
    job(`${part} / ${PUBLISH}`, publication, []),
    job(`${part} / ${UNSENT}`, unsent, []),
    job(`${part} / ${WHOLE}`, ran ? 'success' : whole, ran ? said(whole) : [taken]),
    job(`another 1 / ${PUBLISH}`, 'success', []),
    job(`another 1 / ${WHOLE}`, 'success', said('success')),
  ];
}
/** One run that read some parts, each of which ended the same way. */
const scanned = (scene: BandScene, at: string, parts: string[], outcome: string, over = {}): void => {
  const jobs = parts.flatMap((part) => jobsOf(part, outcome, at));
  scene.runs.push(heldRun(String(scene.runs.length + 1), WORKFLOW, at, ['success'], { ...over, jobs }));
};
function newScan(world: WatchWorld): BandScene {
  const scene = newScene(world);
  cpSync(join(REPOSITORY, SCANS), join(scene.root, SCANS));
  list(scene, ...LISTED.map(([path, bytes]) => entry(path, bytes)));
  return scene;
}
/** The calls of a scenario: `<area>/<rank>:<outcome>:<day>`. */
function calls(scene: BandScene, text: string, over = {}): void {
  for (const call of text.split(' ').filter(Boolean)) {
    const [part, outcome, day] = call.split(':') as [string, string, string];
    scanned(scene, `2026-03-${day}T02:17:00Z`, [part.replace('/', ' ')], outcome, over);
  }
}

const ORIGINS: Record<string, Partial<HeldRun>> = {
  '': {},
  ' from a fork': { repository: 'other/architect-os' },
  ' from another branch': { branch: 'other' },
  ' from a pull request': { event: 'pull_request' },
};
Given(/^a repository that was scanned(.*) as "(.*)"$/, function (from: string, text: string) {
  const origin = ORIGINS[from];
  assert.ok(origin !== undefined, from);
  calls(newScan(this), text, origin);
});
const EVERY =
  'isolation 1, steps 1, steps 2, workflows 1, credentials 1, data 1, delivery 1, planning 1, gate 1, maintain 1';
Given(
  /^a repository whose parts were all read on the (\d+) with nothing new, then "(.*)"$/,
  function (day: string, text: string) {
    const scene = newScan(this);
    scanned(scene, `2026-03-${day}T02:17:00Z`, EVERY.split(', '), 'finished');
    calls(scene, text);
  },
);
Given(
  'a run of {string} that read {string}, {word}, and was started again on {string}, {word}',
  function (created: string, part: string, first: string, again: string, second: string) {
    const { runs } = sceneOf(this);
    const [at, later] = [created, again].map((day) => `${day}T02:17:00Z`) as [string, string];
    const jobs = [...jobsOf(part, first, at), ...jobsOf(part, second, later, 2)];
    const over = { jobs, updatedAt: later };
    runs.push(heldRun(String(runs.length + 1), WORKFLOW, at, ['success', 'success'], over));
  },
);
Then('it asked for the jobs of {int} run(s)', function (count: number) {
  const { code, err, asked } = sceneOf(this);
  assert.deepEqual([code, err], [0, '']);
  assert.equal(asked.filter((url) => url.includes('/jobs')).length, count);
});
Given(/^(\d+) files? as large as a session in the area "workflows"$/, function (count: string) {
  const large = Array.from({ length: Number(count) }, (_, index) => entry(`scripts/z${index}.mjs`, 2 * HALF));
  list(sceneOf(this), ...LISTED.map(([path, bytes]) => entry(path, bytes)), ...large);
});

Given('GitHub does not give the runs of the scan', function () {
  sceneOf(this).missing = WORKFLOW;
});
Given('GitHub asks for {int} seconds before it gives the runs of the scan', function (seconds: number) {
  sceneOf(this).limited = [seconds];
});
/** What the job writes on its error output while it waits for the limit above. */
const WAITS = 'architect-os watch: waiting for GitHub: status 403\n';
Then('it waited {int} seconds, exits 0 and gives the parts of a first pass', function (seconds: number) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.waited, scene.code, scene.err], [[seconds * 1000], 0, WAITS]);
  assert.equal(given(scene).length, 10);
});
Given('the file of the areas is gone', function () {
  rmSync(join(sceneOf(this).root, SCANS));
});
Given('the list of the committed files is gone', function () {
  rmSync(join(sceneOf(this).root, COMMITTED));
});
Given('no committed file is in the first area', function () {
  list(sceneOf(this), entry('README.md', 9), entry('tools/watch/src/main.ts', 9));
});
Given('the only file of an area is a link', function () {
  list(sceneOf(this), entry('packages/sandbox/src/builder.ts', 9, '120000'));
});
Given('a committed file has no size', function () {
  list(sceneOf(this), entry('packages/sandbox/src/builder.ts', ''));
});
Given('the list of the committed files is cut', function () {
  list(sceneOf(this), entry('packages/sandbox/src/builder.ts', 9), '100644 blob');
});

Then('of a file, a program, a link and a module, the list of the committed files keeps the first two', () => {
  const listed = [
    entry('a file\nof two lines', 12),
    entry('run.sh', 3, '100755'),
    entry('link', 9, '120000'),
    entry('module', '-', '160000', 'commit'),
  ];
  assert.deepEqual(parseCommitted(listed.join('')), [
    { path: 'a file\nof two lines', bytes: 12 },
    { path: 'run.sh', bytes: 3 },
  ]);
});
Then('a list of committed files {string} is refused', (listed: string) => {
  const file = entry('README.md', 9);
  const broken: Record<string, string> = {
    'with an empty entry': `${file}\0${file}`,
    'with a word before a mode': `${file}x${file}`,
    'with a file of no name': file.replace('README.md', ''),
  };
  assert.throws(() => parseCommitted(broken[listed]!), new BandsRefusal('SCAN_FILES_REFUSED'));
});

const select = (scene: BandScene): Promise<void> =>
  run(scene, ['select'], runScanJob, { ...hostedEnv(scene), ...HOSTED });
When('the job "select" of the scan runs', async function () {
  await select(sceneOf(this));
});
/** The parts the last `select` gave to the matrix. */
const given = (scene: BandScene): { name: string; area: string }[] =>
  JSON.parse(outputsOf(scene)['parts']!) as { name: string; area: string }[];
When('the scan runs until no part is due', async function () {
  const scene = sceneOf(this);
  const read: string[][] = [];
  for (;;) {
    rmSync(join(scene.root, 'outputs'), { force: true });
    await select(scene);
    const parts = given(scene).map(({ name }) => name);
    if (parts.length === 0) break;
    read.push(parts);
    scanned(scene, `2026-03-31T0${read.length}:17:00Z`, parts, 'finished');
  }
  this.state['read'] = read;
});
When(
  /^the job "hold" of the scan runs for the part "([^"]+)" with the alerts "(.+)"$/,
  async function (part: string, alerts: string) {
    const scene = sceneOf(this);
    const env = { ...hostedEnv(scene), ...HOSTED, PART: part, ALERTS: alerts };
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

Then('it exits {int} and gives the parts {string}', function (code: number, parts: string) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.code, scene.err], [code, '']);
  assert.deepEqual(Object.keys(outputsOf(scene)), ['parts']);
  assert.deepEqual(
    given(scene),
    parts
      .split(', ')
      .filter(Boolean)
      .map((name) => ({ name, area: name.split(' ')[0] })),
  );
});
Then('its runs read {} parts, no part twice', function (counts: string) {
  const read = this.state['read'] as string[][];
  assert.deepEqual(
    read.map((parts) => parts.length),
    counts.split(', ').map(Number),
  );
  assert.equal(new Set(read.flat()).size, read.flat().length);
});
Then(
  'it wrote down when it chose, {string}, for each area all its files, and for each part:',
  function (time: string, table: DataTable) {
    const scene = sceneOf(this);
    const written = readFileSync(join(scene.root, 'run/state', PARTS), 'utf8');
    const { at, areas, parts } = JSON.parse(written) as { at: string } & Record<
      'areas' | 'parts',
      Record<string, string[]>
    >;
    assert.equal(at, time);
    const scans = parseScans(committed(SCANS));
    const paths = LISTED.map(([path]) => ({ path }));
    const all = scans.areas.map((area) => [
      area.id,
      filesOf(area, scans.unscanned, paths).map(({ path }) => path),
    ]);
    assert.deepEqual(areas, Object.fromEntries(all));
    assert.deepEqual(Object.keys(parts), EVERY.split(', '));
    for (const [part, files] of table.raw()) assert.deepEqual(parts[part!], files!.split(', '));
  },
);
Then('it exits {int}, warns {string} and outputs nothing', function (code: number, warning: string) {
  const scene = sceneOf(this);
  // A job that waited said so before.
  assert.deepEqual([scene.code, scene.err.replace(WAITS, '')], [code, `${warning}\n`]);
  assert.deepEqual(outputsOf(scene), {});
});
Then('the log of the scan says:', function (table: DataTable) {
  assert.deepEqual(
    logOf(sceneOf(this)),
    table.raw().map(([line]) => JSON.parse(line!) as unknown),
  );
});
Then('it asked for the runs from {string} to {string}', function (from: string, to: string) {
  assert.deepEqual(
    sceneOf(this).asked.map((url) => new URL(url).searchParams.get('created')),
    [`${from}T00:00:00Z..${to}T23:59:59Z`],
  );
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
