import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { brokeAlike, type Detection, type Finding, type Stop } from '../../src/domain/finding.js';
import {
  brokeIn,
  defectOf,
  failedScenarios,
  stopOf,
  type Begun,
  type RunResult,
} from '../../src/domain/replay.js';
import type { Attempt, ExecutedPickle } from '../../src/domain/run.js';
import { MutantJudge, type JudgeRun } from '../../src/infrastructure/mutant-judge.js';
import { concluded } from '../../src/infrastructure/mutant-work.js';
import { mutatedSource } from '../../src/infrastructure/mutated-source.js';
import {
  CUT_AT_START,
  CucumberRunner,
  sha256,
  type Runner,
  type Timed,
} from '../../src/infrastructure/replay.js';
import { Workspace } from '../../src/infrastructure/workspace.js';
import {
  HOLDS_THE_THREAD,
  boundsIn,
  brokenAfterTheThird,
  heldAtTheThirdStart,
  heldSpecs,
} from './held-run.js';
import { FIXTURES, GateRepository, Then, When, repository, type GateWorld } from './repository.js';

// Steps of features/mutant-judge.feature: the runs a judgement asks for, in order, each with the answer the scenario
// gives it, then a few judged by cucumber-js itself on the fixture suite.

const FILE = 'src/judged.mjs';
const ORIGINAL = 'export const judged = true;\n';
const MUTATED = 'export const judged = false;\n';
/** A text of the file that no inventory was made from. */
const OTHER = 'export const judged = 1;\n';

const hook = (status: string): RunResult => ({
  run: { pickles: [], runHooks: [{ name: 'hook h', status }] },
  timedOut: false,
});

/** The answers that are no list of scenarios. */
const ANSWERS: Record<string, RunResult> = {
  timeout: { run: { pickles: [], runHooks: [] }, timedOut: true, incomplete: true },
  unreadable: { run: { failure: 'illisible' }, timedOut: false },
  selection: {
    run: { pickles: [], runHooks: [] },
    timedOut: false,
    selectionFailure: 'sélection refusée',
  },
  'cut at its start': {
    run: { failure: 'cucumber-js n’a écrit aucun rapport : aucun diagnostic' },
    timedOut: true,
    incomplete: true,
    badExit: true,
    selectionFailure: CUT_AT_START,
  },
  'hook FAILED': hook('FAILED'),
};

/** The attempts of a scenario that did not run as one does: once, first, to its end. */
const ATTEMPTS: Record<string, readonly Pick<Attempt, 'attempt' | 'willBeRetried'>[]> = {
  '2 attempts: ': [
    { attempt: 0, willBeRetried: false },
    { attempt: 1, willBeRetried: false },
  ],
  unfinished: [{ attempt: 0, willBeRetried: null }],
  retried: [{ attempt: 0, willBeRetried: true }],
  second: [{ attempt: 1, willBeRetried: false }],
};

function pickleOf(text: string, index: number): ExecutedPickle {
  const kind = Object.keys(ATTEMPTS).find((name) => text.startsWith(name));
  const statuses = kind === undefined ? text : text.slice(kind.length) || 'PASSED';
  const steps = text === 'no step' ? [] : statuses.split(' ').map((status) => ({ name: 's', status }));
  const attempts = ATTEMPTS[kind ?? ''] ?? [{ attempt: 0, willBeRetried: false }];
  return {
    id: `p${index + 1}`,
    pickleSteps: steps.length,
    attempts: attempts.map((attempt) => ({ ...attempt, steps })),
  };
}

function runOf(text: string): RunResult {
  const [scenarios, end] = text.split(', then ') as [string, string | undefined];
  const known = ANSWERS[scenarios];
  if (known !== undefined) return known;
  return {
    run: { pickles: scenarios.split(' | ').map(pickleOf), runHooks: [] },
    timedOut: false,
    ...(end === 'no end' ? { incomplete: true } : {}),
    ...(end === 'badExit' ? { badExit: true } : {}),
  };
}

Then(
  'the run {string} over {int} scenario\\(s) reads {string}',
  function (run: string, n: number, read: string) {
    const defect = defectOf(runOf(run), n);
    const said = defect === null ? 'clean' : `${defect.failed ? 'failed' : 'broken'} : ${defect.why}`;
    assert.equal(said, read);
  },
);

/** The names of a list written with commas. */
const listed = (list: string) => (list === '' ? [] : list.split(', '));

Then(
  'the run {string} that began {string} failed in {string}',
  function (run: string, begun: string, failed: string) {
    assert.deepEqual(failedScenarios(runOf(run), listed(begun)), listed(failed));
  },
);

/** How a scenario that a run began came to its end, in a list as `s1 passed, s2 unended`. */
const ENDS: Record<string, boolean | null> = { passed: true, failed: false, unended: null };

Then(
  'a run that began {string} and failed in {string} broke in {string} and stopped at {string}',
  function (list: string, failed: string, broke: string, stop: string) {
    const begun = listed(list).map((one): Begun => {
      const [location, end] = one.split(' ') as [string, string];
      return { location, passed: ENDS[end] as boolean | null };
    });
    assert.deepEqual(
      { broke: brokeIn(begun), stop: stopOf(begun, listed(failed)) },
      { broke: broke || undefined, stop: stop || undefined },
    );
  },
);

/** Where a run broke, in a table: `no scenario` when it had begun one and was in none, nothing when it had begun none. */
const stopped = (failed: string, broke: string): Stop => ({
  failed: listed(failed),
  began: broke !== '',
  brokeIn: broke === '' || broke === 'no scenario' ? undefined : broke,
});

Then(
  'a run that failed in {string} and broke in {string}, then one that failed in {string} and broke in {string}, broke alike: {word}',
  function (failed: string, broke: string, thenFailed: string, thenBroke: string, alike: string) {
    const said = brokeAlike(
      provedIn('mutant_finding'),
      stopped(failed, broke),
      stopped(thenFailed, thenBroke),
    );
    assert.equal(said, alike === 'yes');
  },
);

interface Scene {
  repo: GateRepository;
  judge: MutantJudge;
  /** The runs the judge must ask for, in order. */
  expected: Record<string, string>[];
  told: JudgeRun[];
  finding?: Finding;
  thrown?: Error;
}

/**
 * What a run of `tests` began: all of them when it is a clean pass or says which ones `failed`. Otherwise `last` is the one
 * it was in when it broke, or `after` one that passed.
 */
function begunIn(tests: readonly string[], clean: boolean, failed: readonly string[], last: string): Begun[] {
  if (clean || failed.length > 0)
    return tests.map((location) => ({ location, passed: !failed.includes(location) }));
  const [name, after] = last.split(' ').reverse();
  return tests
    .slice(0, tests.indexOf(name as string) + 1)
    .map((location) => ({ location, passed: location === name && after === undefined ? null : true }));
}

/** The runner of a scene: it answers the next expected run, and refuses any other. */
function scripted(scene: Pick<Scene, 'repo' | 'expected'>): Runner {
  const answer =
    (discover: boolean) =>
    async (tests: readonly string[], limitMs: number): Promise<Timed> => {
      const row = scene.expected.shift();
      assert.ok(row, `a run of ${tests.join(', ')} was not expected`);
      const { run, on, scenarios, limit, answers, ms = '1', 'stops at': stops = '', last = '' } = row;
      assert.deepEqual(
        { tests: tests.join(', '), limitMs, text: scene.repo.read(FILE), discover },
        {
          tests: scenarios,
          limitMs: Number(limit),
          text: on === 'mutant' ? MUTATED : ORIGINAL,
          discover: run === 'look' || run === 'alone',
        },
      );
      const failed = listed(stops);
      const result = runOf(answers as string);
      const begun = begunIn(tests, defectOf(result, tests.length) === null, failed, last);
      const stop = stopOf(begun, failed);
      const played = stop === undefined ? tests : tests.slice(0, tests.indexOf(stop) + 1);
      return { result, ms: Number(ms), failed, began: begun.length > 0, brokeIn: brokeIn(begun), played };
    };
  return { run: answer(false), discover: answer(true) };
}

function sceneOf(world: GateWorld): Scene {
  const known = world.state['judge'] as Scene | undefined;
  if (known !== undefined) return known;
  const repo = new GateRepository(world.admitFixture);
  world.cleanups.push(() => repo.remove('.'));
  repo.write(FILE, ORIGINAL);
  const expected: Scene['expected'] = [];
  const told: JudgeRun[] = [];
  const judge = new MutantJudge(repo.workspace(), scripted({ repo, expected }), (run) => told.push(run));
  const scene = { repo, judge, expected, told };
  world.state['judge'] = scene;
  return scene;
}

/** A mutant with `scenarios`, which lasted `recordedMs` together on the original, each as long as the others. */
const trial = (scenarios: readonly string[], recordedMs: number) => ({
  file: FILE,
  sourceSha256: sha256(ORIGINAL),
  mutate: () => MUTATED,
  scenarios,
  durations: new Map(scenarios.map((scenario) => [scenario, recordedMs / scenarios.length])),
});

When(
  'a mutant with the scenarios {string}, {int} ms on the original, is judged by the runs:',
  async function (scenarios: string, recordedMs: number, table: DataTable) {
    const scene = sceneOf(this);
    const rows = table.hashes();
    scene.expected.push(...rows);
    scene.told.length = 0;
    scene.finding = await scene.judge.judge(trial(scenarios.split(', '), recordedMs));
    assert.deepEqual(scene.expected, [], 'every expected run was asked for');
    assert.deepEqual(
      scene.told,
      rows.map(({ run, scenarios, limit, answers, ms = '1' }) => ({
        file: FILE,
        kind: run,
        scenarios: (scenarios as string).split(', ').length,
        limitMs: Number(limit),
        elapsedMs: Math.round(Number(ms)),
        timedOut: answers === 'timeout' || answers === 'cut at its start',
      })),
    );
    assert.equal(scene.repo.read(FILE), ORIGINAL);
  },
);

When(
  /^a mutant of a file that (changed|was lost) since its inventory is judged by no run$/,
  async function (fate: string) {
    const scene = sceneOf(this);
    if (fate === 'changed') scene.repo.write(FILE, OTHER);
    else scene.repo.remove(FILE);
    scene.finding = await scene.judge.judge(trial(['s1'], 100));
    assert.deepEqual(scene.told, []);
    assert.equal(scene.repo.exists(FILE) ? scene.repo.read(FILE) : null, fate === 'changed' ? OTHER : null);
  },
);

const said = (finding: Finding): string => {
  if (finding.outcome === 'passes') return 'passes';
  if (finding.outcome === 'unproven') return `unproven : ${finding.why}`;
  return [finding.how, ...finding.by.map((scenario) => `by ${scenario}`)].join(' ');
};

Then('its finding is {string}', function (finding: string) {
  assert.equal(said(sceneOf(this).finding as Finding), finding);
});

/** The findings written as `said` writes them, separated by commas. */
const findingsOf = (list: string): Finding[] =>
  list === ''
    ? []
    : list.split(', ').map((text) => {
        const [kind, detail] = text.split(/ : | by /) as [string, string | undefined];
        if (kind === 'passes') return { outcome: 'passes' };
        return kind === 'unproven'
          ? { outcome: 'unproven', why: String(detail) }
          : { outcome: 'detected', how: kind as Detection, by: [String(detail)] };
      });

Then(
  'a look {string} and the parts {string} of a mutant say together {string}',
  function (look: string, parts: string, together: string) {
    const looked = new Map(findingsOf(look).map((finding) => ['the mutant', finding]));
    const judged = findingsOf(parts).map((finding) => ['the mutant', finding] as const);
    const found = concluded(looked, [['another', { outcome: 'passes' }], ...judged]);
    assert.deepEqual([...found.keys()].sort(), ['another', 'the mutant']);
    assert.equal(said(found.get('the mutant') as Finding), together);
    assert.deepEqual(
      [...looked.values()],
      findingsOf(look),
      'the findings of the lanes are read, never written',
    );
  },
);

When('the runner throws on a mutant', async function () {
  const scene = sceneOf(this);
  const seen: string[] = [];
  const failing = async (): Promise<Timed> => {
    seen.push(scene.repo.read(FILE));
    throw new Error('the runner is gone');
  };
  const judge = new MutantJudge(scene.repo.workspace(), { run: failing, discover: failing }, () => {});
  await assert.rejects(judge.judge(trial(['s1'], 100)), /^Error: the runner is gone$/);
  assert.deepEqual(seen, [MUTATED]);
});

When('a mutant is judged in a tree without its lease', async function () {
  const scene = sceneOf(this);
  const judge = new MutantJudge(new Workspace(scene.repo.dir), scripted(scene), () => {});
  scene.thrown = await judge.judge(trial(['s1'], 100)).then(
    () => assert.fail('the mutant was judged'),
    (error: Error) => error,
  );
});

Then('the judge throws {string}', function (message: string) {
  assert.equal(sceneOf(this).thrown?.message, message);
});

Then('the file of the mutant holds its original text', function () {
  assert.equal(sceneOf(this).repo.read(FILE), ORIGINAL);
});

type Position = readonly [line: number, column: number, endLine: number, endColumn: number];

function mutantText(file: string, position: Position, source: string, replacement: string): string {
  const [line, column, endLine, endColumn] = position;
  const mutant = { start: { line, column }, end: { line: endLine, column: endColumn }, replacement };
  return mutatedSource(file, source, mutant);
}

Then(
  'the mutant of {string} whose {int}:{int} to {int}:{int} in {string} becomes {string} reads {string}',
  function (
    file: string,
    line: number,
    column: number,
    endLine: number,
    endColumn: number,
    source: string,
    replacement: string,
    mutated: string,
  ) {
    assert.equal(mutantText(file, [line, column, endLine, endColumn], source, replacement), mutated);
  },
);

Then(
  'the mutant of {string} whose {int}:{int} to {int}:{int} in {string} becomes {string} is refused with {string}',
  function (
    file: string,
    line: number,
    column: number,
    endLine: number,
    endColumn: number,
    source: string,
    replacement: string,
    message: string,
  ) {
    const written = () => mutantText(file, [line, column, endLine, endColumn], source, replacement);
    assert.throws(written, { message });
  },
);

/** The source of the fixture suite with one mutant in it, by what the mutant does. */
const REAL: Record<string, readonly [string, string]> = {
  'never gives its thread back': HOLDS_THE_THREAD,
  'multiplies instead of adding': ['a + b', 'a * b'],
  'subtracts instead of adding': ['a + b', 'a - b'],
  'is no JavaScript': ['a + b', 'a +'],
};

/** The scenarios of the fixture suite that such a mutant is judged by. */
const SCENARIOS: Record<string, (repo: GateRepository) => string[]> = {
  'one scenario': () => ['specs/second.feature:3'],
  'one scenario, that the third run never comes to': (repo) => {
    heldAtTheThirdStart(repo);
    return ['specs/second.feature:3'];
  },
  'one scenario that passes in the third run, before its last hook fails': (repo) =>
    brokenAfterTheThird(repo, 'its last hook fails'),
  'one scenario that passes in the third run, whose process never ends': (repo) =>
    brokenAfterTheThird(repo, 'its process never ends'),
  'a scenario that waits for a file and those after it': heldSpecs,
};

When(
  /^the mutant "(.+)" of "(.+)" is judged with cucumber-js over (.+)$/,
  { timeout: 120_000 },
  async function (what: string, file: string, over: string) {
    const repo = repository(this);
    repo.holdSpecs(['second.feature']);
    const scenarios = (SCENARIOS[over] as (typeof SCENARIOS)[string])(repo);
    const source = readFileSync(join(FIXTURES, 'suite', file), 'utf8');
    repo.write(file, source);
    const mutated = source.replace(...(REAL[what] as [string, string]));
    assert.notEqual(mutated, source);
    const told: JudgeRun[] = [];
    const { bound } = boundsIn(repo);
    const runner = new CucumberRunner(repo.dir, 'replay', repo.path('reports/mutants'), undefined, bound);
    const judge = new MutantJudge(repo.workspace(), runner, (run) => told.push(run));
    const finding = await judge.judge({
      file,
      sourceSha256: sha256(source),
      mutate: () => mutated,
      scenarios,
      durations: new Map(scenarios.map((scenario) => [scenario, 20_000])),
    });
    assert.ok(told.every(({ elapsedMs }) => elapsedMs > 0));
    assert.equal(repo.read(file), source);
    this.state['judge'] = { finding };
  },
);
