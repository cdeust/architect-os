import type { CodexModel } from '../../src/step-file.js';
import { measureSession } from '../../src/measure.js';
import { readPlanFormText } from '../../src/intent-source.js';
import type { DeliveryDemands } from '../../src/delivery-target.js';
import { ClaudeBuilder, type Builder } from '../../src/builder.js';
import assert from 'node:assert/strict';
import { codexModels, unseenCharacters } from '@architect-os/contracts';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os, { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { mock } from 'node:test';
import { createHash } from 'node:crypto';
import { buildOpenAIStep, nativeHostPolicy, reviewOpenAIStep } from '../../src/openai-step.js';
import { PassThrough } from 'node:stream';
import {
  processDependencies,
  srtOptions,
  type CodeProcess,
  type CodeToolDependencies,
} from '../../src/code-tool.js';
import { SandboxError } from '../../src/port.js';
import { parseRubric, renderRubric, type RubricDimension } from '../../src/review-rubric.js';
import { inMemoryDestinationTree, readReviewPolicy } from '../../src/review-policy.js';
import { readTargetSkills } from '../../src/target-skills.js';
import {
  freezeStepLauncher,
  requireStepAdmission,
  stepAdmissionAuthority,
  parseStepAdmissionPayload,
} from '../../src/step-admission.js';
import { create as boundRun } from './bound-run.js';
import { admittedFixture } from './admission-fixture.js';
import { factsJsonSchema } from '../../src/scout-facts.js';
import { stepRecordSchema } from '../../src/step-record.js';
import { stepsFolder } from '../../src/steps-folder.js';
import { inMemoryFreshStage } from '../../src/fresh-stage.js';
import { repoOf } from './runner.js';
import { parseStepFile, readsChange } from '../../src/step-file.js';
import { FileStepStore } from '../../src/step-store-file.js';
import { SrtSandboxRunner } from '../../src/srt-runner.js';
import type { SessionPlace } from '../../src/responses-agent.js';
import type { ResponseReceipt } from '../../src/responses-proxy.js';
import type { ChangedFile, TreeChange, TreeFingerprint } from '../../src/tree-fingerprint.js';
import { InMemoryPassRepository } from '../../src/in-memory-pass-repository.js';
import {
  codeToolSession,
  launcherFiles,
  runStep,
  stepDependencies,
  toolDependencies,
  type StepDependencies,
  type ToolFile,
} from '../../src/step-tool.js';
import { renderChange } from '../../src/step-change.js';
import type { DataTable } from '@cucumber/cucumber';
import { baseFromRows, written } from './error-base.js';
import { runEntry } from '../fresh-entry.js';
import { gitInFixture } from '../git-fixture.js';
import { Given, PKG, Then, When, stored, type SandboxWorld, withFs } from './helpers.js';

const [ASTRA, SOL] = codexModels;

interface Call {
  tool: string;
  argv: readonly string[];
  brief: string;
  limitSeconds: number;
}
interface Behaviour {
  fixture?: string;
  /** A stream written by the scenario itself, in place of a fixture. */
  text?: string;
  stopped?: boolean;
  nativeExit?: number;
  failure?: Error;
  /** The session does not return until the scenario ends it. */
  held?: boolean;
  /** A check: what it returns, and how long it lasts on the clock of the step. */
  exitCode?: number | null;
  output?: string;
  cut?: boolean;
  durationMs?: number;
}
/** A promise the scenario resolves itself: no delay, no timer. */
interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}
const deferred = (): Deferred => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};
/** What one phase of sessions (the scouts, the reviews) shows: the sessions differ by the order in which they start (1 is the first). */
interface Phase {
  behaviours: Map<number, Behaviour>;
  started: Map<number, Deferred>;
  ended: Map<number, Deferred>;
  running: number;
  maxRunning: number;
  runningWhenStarted: number[];
}
type Phased = 'scout.json' | 'review.json';
const newPhase = (): Phase => ({
  behaviours: new Map(),
  started: new Map(),
  ended: new Map(),
  running: 0,
  maxRunning: 0,
  runningWhenStarted: [],
});
/** What the host reads the build changed, each time it read it, and what each check was given of it. */
interface StepChange {
  files: ChangedFile[];
  readonly reads: { readonly change: TreeChange; readonly sessions: number }[];
  readonly given: (TreeChange | undefined)[];
  /** What the checks and the reviews do to the worktree while they run: no real one can write in it. */
  onCheck: () => void;
  onReview: () => void;
}
interface Step {
  fixtureBuilder?: Builder;
  fixtureDocker?: StepDependencies['dockerTarget'];
  fixtureChange?: StepDependencies['change'];
  fixtureReviewer?: StepDependencies['reviewNative'];
  fixtureReviewReady?: StepDependencies['reviewNativeReady'];
  refusedAdmission?: string;
  /** What the destination of the admitted target holds; without it, a commit with no REVIEW.md. */
  destination?: Parameters<typeof inMemoryDestinationTree>[0] | 'absent';
  /** How many times the Step read the review policy. */
  policyReads?: number;
  /** The skills the admitted target declares, and what its destination holds; without it, "none". */
  skills?: { declared: string[]; destination?: Parameters<typeof inMemoryDestinationTree>[0] | 'absent' };
  /** How many times the Step read the skills of the target. */
  skillReads?: number;
  acceptedAdmission?: string;
  folder: string;
  outputs: { retained: string; streams: string };
  calls: Call[];
  behaviours: Record<ToolFile, Behaviour>;
  phases: Record<Phased, Phase>;
  /** The checks, which the step plays one at a time: they differ by the order in which they start (1 is the first). */
  checks: Phase;
  checkCalls: { command: readonly string[]; limitSeconds: number; inputs?: string }[];
  change: StepChange;
  /** The clock of the step, in milliseconds: only a check moves it. */
  clock: number;
  /** The files of the worktree the step runs in, as `readSource` gives them. */
  source: Map<string, string>;
  /** What the step published, by step name, and the names that already have a folder in `steps/`. */
  published: Map<string, Record<string, string>>;
  taken: Set<string>;
  /** The count of sessions started when the folder steps/ was prepared, once per call. */
  prepared: number[];
  /** The error the root of the worktree throws, when the step is not launched from it. */
  rootRefusal?: Error;
  /** The error the Plan form of the launcher throws when the step reads it, when the scenario breaks it. */
  formRefusal?: Error;
  /** What the admitted target asks of the delivery, `{ gate: 'none', ci: 'none' }` unless a scenario says. */
  demands?: DeliveryDemands;
  /** The target description is no longer the one the admission bound. */
  targetChanged?: boolean;
  /** The fingerprint of the worktree, or the error its computation throws, and how many times it was asked. */
  fingerprint: TreeFingerprint | Error;
  fingerprints: number;
  /** The repository of the worktree, where the host commits the pass; its first commit is the one of `fingerprint`. */
  repository: InMemoryPassRepository;
  date: Date;
  publication?: Error;
  /** A file of the published folder that the worktree keeps with other bytes than those the host published. */
  altered?: string;
  drift?: 'before' | 'during';
  /** The files of the launcher that the step cannot read. */
  missing: Set<string>;
  /** The files of the launcher that a scenario replaces, by path. */
  replaced: Map<string, string>;
  /** The files of the worktree that `locateSource` cannot name, though `readSource` reads them. */
  unlocated: Set<string>;
  /** The files of the commit the build started from, as `readCommitted` gives them, and the commits it was asked for. */
  committed: Map<string, string>;
  committedAt: string[];
  /** The files of every older commit `readCommitted` is asked for: the one the step started from. */
  committedBefore: Map<string, string>;
  /** Whether git fails to list the commit the build started from. */
  /** What git says when it cannot list the commit the build started from; the commit is listed when absent. */
  committedUnreadable?: string;
  /** Where the step stages the scenarios of the fresh inputs, and what was staged when each check started. */
  stage: ReturnType<typeof inMemoryFreshStage>;
  staged: string[][];
  stageWrites: number;
  stageRemovals: number;
  /** What the build session changes in the worktree while it runs: a new text, or the file removed. */
  sourceChanges: { path: string; text: string | undefined }[];
  /** A real on-disk runner file reader and build-time disk mutations, for symlink-rejection scenarios. */
  realRunnerReader?: (path: string) => string | undefined;
  onBuild: (() => void)[];
  /** The files already in the retained folder when the step reserves it: a write of one fails in the system. */
  retainedBefore?: string[];
  /** The files that the build session rewrites in the step folder while it runs. */
  rewrites: { file: string; content: string }[];
  finished: boolean;
  run?: Promise<void>;
  stdout: string;
  stderr: string;
  code?: number;
}
const gate = (gates: Map<number, Deferred>, n: number): Deferred => {
  const known = gates.get(n);
  if (known !== undefined) return known;
  const created = deferred();
  gates.set(n, created);
  return created;
};
/** One turn of the event loop, so that what a wrong implementation would start by now has started. */
const turn = () => new Promise((resolve) => setImmediate(resolve));
/** The commit the destination of the admitted target names, in the scenarios that say nothing of it. */
export const DESTINATION_COMMIT = 'd'.repeat(40);
const step = (world: SandboxWorld) => stored<Step>(world, 'step');
const fixture = (name: string) => readFileSync(join(PKG, 'fixtures', name), 'utf8');

const newStepFolder = (world: SandboxWorld, name: string) => {
  const parent = mkdtempSync(join(tmpdir(), 'aos-step-'));
  world.cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  const folder = join(parent, name);
  mkdirSync(folder);
  adoptStepFolder(world, folder, parent);
};

/** What a step left: its published files, by step name, and the folder of its retained outputs. */
export function playedStep(world: SandboxWorld): {
  published: ReadonlyMap<string, Record<string, string>>;
  retained: string;
} {
  const s = step(world);
  return { published: s.published, retained: s.outputs.retained };
}

/**
 * The commit the build of a step started from, as `readCommitted` reads it: its files, which a scenario sets, the
 * commits the step asked it for, and the commit of the fingerprint the step took before any session.
 */
export function startingCommit(world: SandboxWorld): {
  files: Map<string, string>;
  older: Map<string, string>;
  asked: readonly string[];
  fingerprint: string;
} {
  const s = step(world);
  assert.ok(!(s.fingerprint instanceof Error), 'the fingerprint of the step throws');
  return {
    files: s.committed,
    older: s.committedBefore,
    asked: s.committedAt,
    fingerprint: s.fingerprint.commit,
  };
}

/** The failure of `hostGit` when git cannot list a commit: its words, and what git said in `cause`. */
const unreadable = (said: string) =>
  new Error('la lecture du commit a échoué : git ls-tree', { cause: Buffer.from(said) });

/** Git fails to list the commit the build started from. */
export function startingCommitUnreadable(world: SandboxWorld, said: string): void {
  step(world).committedUnreadable = said;
}

/** The change of a pass as its host reads it, and what the step wrote for its sessions. */
export function stepChange(world: SandboxWorld) {
  const { change, calls, repository } = step(world);
  return { change, calls, writeFile: () => repository.files.set('written.ts', 'by no build') };
}

/** What the step wrote on its error output. */
export const stepStderr = (world: SandboxWorld): string => step(world).stderr;

/** Whether the folder `steps/` of the worktree was prepared. */
export const stepsPrepared = (world: SandboxWorld): boolean => step(world).prepared.length > 0;

/** No scripted behaviour yet, for any tool a step can start. */
const noBehaviours = (): Step['behaviours'] => ({
  'code.json': {},
  'review.json': {},
  'scout.json': {},
  'fresh.json': {},
  'ci-review.json': {},
  'reflect.json': {},
  'spec.json': {},
});

/**
 * A fresh step whose folder is `folder`, written by someone else (the next pass of a refused step); its outputs go
 * under `parent`, which the caller cleans up. It starts from `commit`, which holds the files `committed`.
 */
export function adoptStepFolder(
  world: SandboxWorld,
  folder: string,
  parent: string,
  commit = 'a'.repeat(40),
  committed = new Map<string, string>(),
): void {
  world.state['step'] = {
    folder,
    outputs: { retained: join(parent, 'retained-output'), streams: join(parent, 'raw-streams') },
    calls: [],
    behaviours: noBehaviours(),
    stage: inMemoryFreshStage('/the/run/tmp/fresh/demo'),
    staged: [],
    stageWrites: 0,
    stageRemovals: 0,
    sourceChanges: [],
    onBuild: [],
    phases: { 'scout.json': newPhase(), 'review.json': newPhase() },
    checks: newPhase(),
    checkCalls: [],
    change: {
      files: [{ status: 'M', path: 'src/a.ts' }],
      reads: [],
      given: [],
      onCheck: () => {},
      onReview: () => {},
    },
    clock: 0,
    // The committed base of errors: empty, so that every brief is the one it was before the base. And the line the
    // review fixtures cite, `src/a.ts:3` quoting "x": the host finds every line a verdict cites (journal, §287). Its
    // first two lines hold none of the quotations of the scout fixtures, which the host still rejects.
    source: new Map([
      ['reflection/errors.json', readFileSync(join(PKG, '..', '..', 'reflection', 'errors.json'), 'utf8')],
      ['src/a.ts', '// The line the review fixtures cite is the third.\n// journal, §287\nx\n'],
    ]),
    published: new Map(),
    taken: new Set(),
    prepared: [],
    fingerprint: { commit, tree: 'b'.repeat(40), clean: true },
    fingerprints: 0,
    repository: new InMemoryPassRepository({ branch: 'step/demo', commit, tree: 'b'.repeat(40) }),
    date: new Date('2026-11-18T09:30:00.000Z'),
    rewrites: [],
    missing: new Set(),
    replaced: new Map(),
    unlocated: new Set(),
    committed,
    committedAt: [],
    committedBefore: new Map(),
    finished: false,
    stdout: '',
    stderr: '',
  } satisfies Step;
}

Given('a step folder', function () {
  newStepFolder(this, 'demo');
});

Given('a step folder named {string}', function (name: string) {
  newStepFolder(this, name);
});

Given(
  'the step folder holds the file {string} with the content {string}',
  function (name: string, content: string) {
    writeFileSync(join(step(this).folder, name), content);
  },
);

Given('the step folder holds the file {string}:', function (name: string, content: string) {
  writeFileSync(join(step(this).folder, name), content);
});

interface ReviewRow {
  name: string;
  model: string;
}
/** A check of a step.json: `launcher:<name>` is the one of the launcher, any other name a script of the worktree. */
const checkNamed = (named: string) => {
  const [name, launcher] = named.split(':').reverse();
  const command = launcher ? ['node', '${launcher}/change-check.mjs', name] : ['npm', 'run', name];
  return { name, command };
};
const writeStep = (
  s: Step,
  reviews: readonly ReviewRow[],
  parallel?: number,
  scouts: readonly ReviewRow[] = [],
  checks: readonly string[] = [],
  acceptance?: readonly string[],
  fresh?: { enabled: boolean; count: number; validate?: boolean },
) => {
  writeFileSync(
    join(s.folder, 'step.json'),
    JSON.stringify({
      build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 },
      ...(scouts.length > 0
        ? { scouts: scouts.map((scout) => ({ ...scout, effort: 'low', limitSeconds: 300 })) }
        : {}),
      ...(checks.length > 0
        ? {
            checks: checks.map((name) => ({ ...checkNamed(name), limitSeconds: 120 })),
          }
        : {}),
      ...(fresh === undefined
        ? {}
        : {
            freshInputs: {
              enabled: fresh.enabled,
              count: fresh.count,
              ...(fresh.validate === true
                ? {
                    validate: {
                      command: ['npx', 'cucumber-js', '--profile', 'replay', '--dry-run'],
                      limitSeconds: 60,
                    },
                  }
                : {}),
              runnerFiles: ['cucumber.mjs', 'features/support/world.ts'],
              model: 'claude-opus-5-5',
              effort: 'high',
              limitSeconds: 1200,
              runner: { command: ['npx', 'cucumber-js', '--profile', 'replay'], limitSeconds: 600 },
            },
          }),
      ...(reviews.length > 0
        ? { reviews: reviews.map((review) => ({ ...review, effort: 'high', limitSeconds: 900 })) }
        : {}),
      ...(parallel === undefined ? {} : { parallel }),
      ...(acceptance === undefined ? {} : { acceptance }),
    }),
  );
  writeFileSync(join(s.folder, 'brief.md'), 'Build the thing.\n');
  // The configuration of the runner of the fresh inputs, as the worktree holds it at the start of the step.
  if (fresh !== undefined) {
    s.source.set('cucumber.mjs', 'export default { strict: true };\n');
    s.source.set('features/support/world.ts', 'export class World {}\n');
  }
};

Given('the step folder holds a step.json with a build and {string}', function (review: string) {
  writeStep(step(this), review === 'a review' ? [{ name: 'quality', model: 'claude-opus-5-5' }] : []);
});

const rows = (text: string): ReviewRow[] =>
  text.split(' ').map((pair) => ({ name: pair.split('=')[0]!, model: pair.split('=')[1]! }));

Given('the step folder holds a step.json with a build and the reviews {string}', function (text: string) {
  writeStep(step(this), rows(text));
});

Given(
  'the step folder holds a step.json with a build, the reviews {string} and the parallel {int}',
  function (text: string, parallel: number) {
    writeStep(step(this), rows(text), parallel);
  },
);

const behaviour = (s: Step, phase: Phased, n: number): Behaviour => {
  const known = s.phases[phase].behaviours.get(n);
  if (known !== undefined) return known;
  const created: Behaviour = {};
  s.phases[phase].behaviours.set(n, created);
  return created;
};

Given('the review session {int} writes the fixture {string}', function (n: number, name: string) {
  behaviour(step(this), 'review.json', n).fixture = name;
});

Given('the review session {int} is held until I end it', function (n: number) {
  behaviour(step(this), 'review.json', n).held = true;
});

Given(
  'the review session {int} fails with the sandbox error {string} {string}',
  function (n: number, code: string, message: string) {
    behaviour(step(this), 'review.json', n).failure = new SandboxError(
      code as 'ISOLATION_UNAVAILABLE',
      message,
    );
  },
);

Given('the scout session {int} writes the fixture {string}', function (n: number, name: string) {
  behaviour(step(this), 'scout.json', n).fixture = name;
});

Given('the scout session {int} is held until I end it', function (n: number) {
  behaviour(step(this), 'scout.json', n).held = true;
});

Given('the scout session {int} is stopped by its limit', function (n: number) {
  behaviour(step(this), 'scout.json', n).stopped = true;
});

Given(
  'the scout session {int} fails with the sandbox error {string} {string}',
  function (n: number, code: string, message: string) {
    behaviour(step(this), 'scout.json', n).failure = new SandboxError(
      code as 'ISOLATION_UNAVAILABLE',
      message,
    );
  },
);

Given('the scout session writes the fixture {string}', function (name: string) {
  step(this).behaviours['scout.json'].fixture = name;
});

Given('the step folder holds a step.json with a build and the scouts {string}', function (text: string) {
  writeStep(step(this), [], undefined, rows(text));
});

Given(
  'the step folder holds a step.json with a build, the scouts {string} and the reviews {string}',
  function (scouts: string, reviews: string) {
    writeStep(step(this), rows(reviews), undefined, rows(scouts));
  },
);

Given(
  'the step folder holds a step.json with a build, the scouts {string} and the parallel {int}',
  function (text: string, parallel: number) {
    writeStep(step(this), [], parallel, rows(text));
  },
);

Given('the step folder holds a step.json with a build and the checks {string}', function (names: string) {
  writeStep(step(this), [], undefined, [], names.split(' '));
});

Given(
  'the step folder holds a step.json with a build, the checks {string} and the reviews {string}',
  function (names: string, reviews: string) {
    writeStep(step(this), rows(reviews), undefined, [], names.split(' '));
  },
);

Given(
  'the step folder holds a step.json with a build, the scouts {string}, the checks {string} and the reviews {string}',
  function (scouts: string, names: string, reviews: string) {
    writeStep(step(this), rows(reviews), undefined, rows(scouts), names.split(' '));
  },
);

const checkBehaviour = (s: Step, n: number): Behaviour => {
  const known = s.checks.behaviours.get(n);
  if (known !== undefined) return known;
  const created: Behaviour = {};
  s.checks.behaviours.set(n, created);
  return created;
};

Given('the check {int} ends with the exit code {int}', function (n: number, code: number) {
  checkBehaviour(step(this), n).exitCode = code;
});

Given('the check {int} ends on a signal, with no exit code', function (n: number) {
  checkBehaviour(step(this), n).exitCode = null;
});

Given('the check {int} is stopped by its limit', function (n: number) {
  const own = checkBehaviour(step(this), n);
  own.exitCode = null;
  own.stopped = true;
});

Given('the check {int} prints {string}', function (n: number, output: string) {
  checkBehaviour(step(this), n).output = JSON.parse(`"${output}"`);
});

Given('the check {int} cuts its output', function (n: number) {
  checkBehaviour(step(this), n).cut = true;
});

Given('the check {int} lasts {int} milliseconds', function (n: number, ms: number) {
  checkBehaviour(step(this), n).durationMs = ms;
});

Given('the check {int} is held until I end it', function (n: number) {
  checkBehaviour(step(this), n).held = true;
});

Given(
  'the check {int} fails with the sandbox error {string} {string}',
  function (n: number, code: string, message: string) {
    checkBehaviour(step(this), n).failure = new SandboxError(code as 'ISOLATION_UNAVAILABLE', message);
  },
);

Given('the step folder holds the questions of the scouts {string}', function (names: string) {
  for (const name of names.split(' ')) {
    writeFileSync(join(step(this).folder, `scout.${name}.md`), `Question of ${name}.\n`);
  }
});

Given('the step file of the step is tagged {string}', function (tags: string) {
  const file = join(step(this).folder, 'step.json');
  const policy = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...policy, tags: tags.split(' ') }));
});

Given('the worktree of the step holds a base of errors whose entries are:', function (table: DataTable) {
  step(this).source.set('reflection/errors.json', written(baseFromRows(table.hashes())));
});

Given('the worktree of the step holds no base of errors', function () {
  step(this).source.delete('reflection/errors.json');
});

Then(
  'the published inputs of the step {string} are its brief, its step file and its question {string}, as read',
  function (name: string, scout: string) {
    const s = step(this);
    const files = s.published.get(name)!;
    assert.deepEqual(Object.keys(files).sort(), [
      'brief.md',
      'record.json',
      'report.md',
      `scout.${scout}.md`,
      'step.json',
    ]);
    for (const file of ['brief.md', 'step.json', `scout.${scout}.md`])
      assert.equal(files[file], readFileSync(join(s.folder, file), 'utf8'), file);
  },
);

Given('the worktree of the step holds the file {string}:', function (path: string, content: string) {
  step(this).source.set(path, content);
});

Given('the build session writes the fixture {string}', function (name: string) {
  step(this).behaviours['code.json'].fixture = name;
});

Given('the review session writes the fixture {string}', function (name: string) {
  step(this).behaviours['review.json'].fixture = name;
});

Given('the build session is stopped by its limit', function () {
  step(this).behaviours['code.json'].stopped = true;
});

Given(
  'the build session fails with the sandbox error {string} {string}',
  function (code: string, message: string) {
    step(this).behaviours['code.json'].failure = new SandboxError(code as 'ISOLATION_UNAVAILABLE', message);
  },
);

Given('the build session fails with the plain error {string}', function (message: string) {
  step(this).behaviours['code.json'].failure = new Error(message);
});

Given('the build session exits with {int}', function (code: number) {
  step(this).behaviours['code.json'].nativeExit = code;
});

Given('the scout session {int} exits with {int}', function (n: number, code: number) {
  behaviour(step(this), 'scout.json', n).nativeExit = code;
});

Given('the review session {int} exits with {int}', function (n: number, code: number) {
  behaviour(step(this), 'review.json', n).nativeExit = code;
});

Given('the review session {int} is stopped by its limit', function (n: number) {
  behaviour(step(this), 'review.json', n).stopped = true;
});

/**
 * The files of the launcher as the scenarios see them: the four tool files, the rubrics and the schema of the fresh
 * inputs as committed, unless a scenario replaces one, the others fixed.
 */
const launcherFile =
  (s: Step) =>
  (file: string): string => {
    if (s.missing.has(file)) throw new Error(`missing launcher file ${file}`);
    const replaced = s.replaced.get(file);
    if (replaced !== undefined) return replaced;
    return /^((code|review|scout|fresh|scenario-suites)\.json|rubrics\/[a-z]+\.json|prompts\/fresh-inputs\.schema\.json)$/.test(
      file,
    )
      ? readFileSync(join(PKG, file), 'utf8')
      : `fixed:${file}`;
  };

Given('the step has {string} admission evidence', function (reason: string) {
  step(this).refusedAdmission = reason;
});

/** The in-memory `locateSource`: a file by its key; nothing else is a file. */
const memoryLocator =
  (source: ReadonlyMap<string, string>) =>
  (path: string): string | undefined =>
    source.has(path) ? path : undefined;

const start = (s: Step, args: string): Promise<void> => {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdout.on('data', (chunk: Buffer) => (s.stdout += chunk.toString()));
  stderr.on('data', (chunk: Buffer) => (s.stderr += chunk.toString()));
  // The adapter of the files over the folders of the scenario: what the step retains is read back from them.
  const store = new FileStepStore((_name, place) => {
    // The trees the state may not overlap are those of the step: its folder and its worktree.
    assert.deepEqual(
      { ...place, intake: resolve(place.intake) },
      { intake: s.folder, worktree: '/the/worktree' },
    );
    mkdirSync(s.outputs.retained);
    for (const file of s.retainedBefore ?? []) writeFileSync(join(s.outputs.retained, file), 'there before');
    mkdirSync(s.outputs.streams);
    return { ...s.outputs, run: 'r0fixture' };
  });
  const deps: StepDependencies = {
    folderArguments: args === '' ? [] : args.split(' ').map((arg) => arg.replace('<folder>', s.folder)),
    readFile: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined),
    readSource: (path) => s.source.get(path),
    readCommitted: (commit) => {
      // As `hostGit` fails: its words, git's error output in `cause`.
      if (s.committedUnreadable !== undefined) throw unreadable(s.committedUnreadable);
      s.committedAt.push(commit);
      const older = s.fingerprint instanceof Error || s.fingerprint.commit !== commit;
      return (path) => (older ? s.committedBefore : s.committed).get(path);
    },
    locateSource: (path) => (s.unlocated.has(path) ? undefined : memoryLocator(s.source)(path)),
    readRunnerFile: (path) => (s.realRunnerReader ? s.realRunnerReader(path) : s.source.get(path)),
    writeFile: (path, content) => writeFileSync(path, content),
    store,
    streams: (name) => store.streams(name),
    run: (name) => store.run(name),
    appendFile: (path, content) => writeFileSync(path, content, { flag: 'a' }),
    check: async (command, limitSeconds, inputs, change) => {
      s.change.given.push(change);
      s.change.onCheck();
      s.checkCalls.push({ command, limitSeconds, ...(inputs === undefined ? {} : { inputs }) });
      s.staged.push([...s.stage.files.keys()]);
      const n = s.checkCalls.length;
      const own = s.checks.behaviours.get(n) ?? {};
      gate(s.checks.started, n).resolve();
      s.checks.running++;
      s.checks.maxRunning = Math.max(s.checks.maxRunning, s.checks.running);
      // One turn of the loop: a caller that would start another check meanwhile has started it by now.
      await turn();
      s.checks.running--;
      if (own.held) await gate(s.checks.ended, n).promise;
      if (own.failure) throw own.failure;
      s.clock += own.durationMs ?? 0;
      return {
        exitCode: own.exitCode === undefined ? 0 : own.exitCode,
        stopped: own.stopped ?? false,
        // The program of the launcher names the tree it judged, unless the scenario writes its output.
        output: own.output ?? (readsChange(command) ? `It judged the tree ${change!.tree}.\n` : ''),
        cut: own.cut ?? false,
      };
    },
    now: () => s.clock,
    date: () => s.date,
    root: () => {
      if (s.rootRefusal !== undefined) throw s.rootRefusal;
      return '/the/worktree';
    },
    fingerprint: (writeObjects) => {
      if (writeObjects && s.drift === 'before') s.repository.files.set('review.ts', 'changed');
      s.fingerprints++;
      if (s.fingerprint instanceof Error) throw s.fingerprint;
      // The first is the one the scenario gives; the one after the publication is the tree the folder made.
      return s.fingerprints === 1 ? s.fingerprint : s.repository.snapshot();
    },
    ...(s.fixtureDocker && { dockerTarget: s.fixtureDocker }),
    // What a build changed, as the repository of the scenario would commit it.
    change: (start) => {
      const change = s.fixtureChange?.(start) ?? {
        start,
        tree: s.repository.snapshot().tree,
        files: s.change.files,
      };
      s.change.reads.push({ change, sessions: s.calls.length });
      return change;
    },
    readLauncher: launcherFile(s),
    planForm: () => {
      if (s.formRefusal !== undefined) throw s.formRefusal;
      return readPlanFormText();
    },
    // What the admitted target asks of the delivery; `undefined` once its description is no longer the admitted one.
    deliveryDemands: () => (s.targetChanged ? undefined : (s.demands ?? { gate: 'none', ci: 'none' })),
    admit: (subject) => {
      const evidence = admittedFixture(subject);
      if (s.refusedAdmission === 'missing') return requireStepAdmission(undefined, subject);
      // A specimen receipt, well formed for its own kind: a Step refuses it by its name (step-admission.ts).
      if (s.refusedAdmission === 'specimen')
        return requireStepAdmission(
          { version: 1, kind: 'specimen', approved_sha256: 'a'.repeat(64) },
          subject,
        );
      if (s.refusedAdmission === 'missing approval') {
        const { approval: _approval, ...payload } = evidence.payload;
        return requireStepAdmission({ ...evidence, payload }, subject);
      }
      if (s.refusedAdmission === 'stale') evidence.payload.inputs_sha256['brief.md'] = 'a'.repeat(64);
      if (s.refusedAdmission === 'no fresh specimen') {
        evidence.payload.specimens = evidence.payload.specimens.filter(({ role }) => role !== 'fresh');
        evidence.approved_sha256 = createHash('sha256')
          .update(JSON.stringify(evidence.payload))
          .digest('hex');
      }
      // A receipt sealed for the same manifest but another document than the folder's plan.md (journal, §282).
      if (s.refusedAdmission === 'another plan document') {
        evidence.payload.approval = { ...evidence.payload.approval, document_sha256: 'b'.repeat(64) };
        evidence.approved_sha256 = createHash('sha256')
          .update(JSON.stringify(evidence.payload))
          .digest('hex');
      }
      if (s.refusedAdmission === 'failed specimen') {
        evidence.payload.specimens[0]!.results[0]!.observed = { verdict: 'refuse', findings: [] };
        evidence.approved_sha256 = createHash('sha256')
          .update(JSON.stringify(evidence.payload))
          .digest('hex');
      }
      s.acceptedAdmission = requireStepAdmission(evidence, subject);
      return s.acceptedAdmission;
    },
    reviewPolicy: () => {
      s.policyReads = (s.policyReads ?? 0) + 1;
      assert.ok(s.acceptedAdmission !== undefined, 'the policy was read before the admission');
      assert.equal(s.calls.length, 0, 'the policy was read after a session started');
      return readReviewPolicy(
        inMemoryDestinationTree(
          s.destination === 'absent' ? undefined : (s.destination ?? { commit: DESTINATION_COMMIT }),
        ),
      );
    },
    targetSkills: () => {
      s.skillReads = (s.skillReads ?? 0) + 1;
      assert.ok(s.acceptedAdmission !== undefined, 'the skills were read before the admission');
      assert.equal(s.calls.length, 0, 'the skills were read after a session started');
      if (s.skills === undefined) return 'none';
      const { declared, destination } = s.skills;
      return readTargetSkills(
        inMemoryDestinationTree(
          destination === 'absent' ? undefined : (destination ?? { commit: DESTINATION_COMMIT }),
        ),
        declared,
      );
    },
    stage: () => ({
      folder: s.stage.folder,
      write: (files) => {
        s.stageWrites++;
        return s.stage.write(files);
      },
      remove: () => {
        s.stageRemovals++;
        s.stage.remove();
      },
    }),
    steps: {
      prepare: () => void s.prepared.push(s.calls.length),
      exists: (name) => s.taken.has(name),
      publish: (name, files) => {
        if (s.publication !== undefined) throw s.publication;
        s.published.set(name, { ...files });
        for (const [file, text] of Object.entries(files))
          s.repository.files.set(`steps/${name}/${file}`, text);
        if (s.drift === 'during') s.repository.files.set('after.ts', 'changed');
        if (s.altered !== undefined) s.repository.files.set(`steps/${name}/${s.altered}`, 'other bytes\n');
      },
    },
    repository: s.repository,
    builder: s.fixtureBuilder ?? new ClaudeBuilder((...args) => deps.session(...args)),
    get reviewNative() {
      return s.fixtureReviewer;
    },
    reviewNativeReady: s.fixtureReviewReady,
    session: async (tool, argv, brief, limitSeconds, onOutput) => {
      s.calls.push({ tool, argv, brief, limitSeconds });
      const phase = tool === 'review.json' || tool === 'scout.json' ? s.phases[tool] : undefined;
      const n = s.calls.filter((call) => call.tool === tool).length;
      const own = { ...s.behaviours[tool], ...phase?.behaviours.get(n) };
      if (phase !== undefined) {
        phase.runningWhenStarted.push(phase.running);
        phase.running++;
        phase.maxRunning = Math.max(phase.maxRunning, phase.running);
        gate(phase.started, n).resolve();
      }
      try {
        if (own.held) await gate((phase as Phase).ended, n).promise;
        if (own.failure) throw own.failure;
        if (tool === 'review.json') s.change.onReview();
        if (tool === 'code.json') {
          for (const { file, content } of s.rewrites) writeFileSync(join(s.folder, file), content);
          for (const { path, text } of s.sourceChanges) {
            if (text === undefined) s.source.delete(path);
            else s.source.set(path, text);
          }
          for (const action of s.onBuild) action();
        }
        const text = own.text ?? (own.fixture === undefined ? '' : fixture(own.fixture));
        // In two chunks, as a stream arrives.
        onOutput(Buffer.from(text.slice(0, 10)));
        onOutput(Buffer.from(text.slice(10)));
        return { exitCode: own.nativeExit ?? 0, stopped: own.stopped ?? false };
      } finally {
        if (phase !== undefined) phase.running--;
      }
    },
    stdout,
    stderr,
  };
  s.run = runStep(deps).then((code) => {
    s.code = code;
    s.finished = true;
  });
  return s.run;
};

When('I run the step with the arguments {string}', async function (args: string) {
  await start(step(this), args);
  await turn();
});

When('I start the step with the arguments {string}', function (args: string) {
  void start(step(this), args);
});

When('I wait for the step to finish', async function () {
  await step(this).run;
  await turn();
});

When('I end the review session {int}', function (n: number) {
  gate(step(this).phases['review.json'].ended, n).resolve();
});

async function awaitPhaseStart(s: Step, phase: Phase, n: number): Promise<void> {
  assert.ok(s.run);
  const started = await Promise.race([
    gate(phase.started, n).promise.then(() => true),
    s.run.then(() => false),
  ]);
  assert.ok(started, 'Step finished before the expected phase started: ' + s.stderr);
  await turn();
}

When('I wait for the review session {int} to start', async function (n: number) {
  const s = step(this);
  await awaitPhaseStart(s, s.phases['review.json'], n);
});

When('I end the check {int}', function (n: number) {
  gate(step(this).checks.ended, n).resolve();
});

When('I wait for the check {int} to start', async function (n: number) {
  const s = step(this);
  await awaitPhaseStart(s, s.checks, n);
});

When('I end the scout session {int}', function (n: number) {
  gate(step(this).phases['scout.json'].ended, n).resolve();
});

When('I wait for the scout session {int} to start', async function (n: number) {
  const s = step(this);
  await awaitPhaseStart(s, s.phases['scout.json'], n);
});

Then('the checks started were {string}', function (commands: string) {
  assert.equal(
    step(this)
      .checkCalls.map((call) => call.command.join(' '))
      .join(', '),
    commands,
  );
});

Then('no check was started', function () {
  assert.deepEqual(step(this).checkCalls, []);
});

Then(
  'the check {int} was started with the argv {string} and the limit {int}',
  function (n: number, argv: string, limit: number) {
    const call = step(this).checkCalls[n - 1];
    assert.equal(call?.command.join(' '), argv);
    assert.equal(call.limitSeconds, limit);
  },
);

Then('the step is still running', function () {
  assert.equal(step(this).finished, false);
});

Then('the review sessions saw {string} review sessions running when they started', function (counts: string) {
  assert.equal(step(this).phases['review.json'].runningWhenStarted.join(' '), counts);
});

Then('at most {int} review sessions ran at the same time', function (count: number) {
  assert.equal(step(this).phases['review.json'].maxRunning, count);
});

Then('the scout sessions saw {string} scout sessions running when they started', function (counts: string) {
  assert.equal(step(this).phases['scout.json'].runningWhenStarted.join(' '), counts);
});

Then('at most {int} scout sessions ran at the same time', function (count: number) {
  assert.equal(step(this).phases['scout.json'].maxRunning, count);
});

Then('the scout sessions started with the models {string}', function (models: string) {
  const asked = step(this)
    .calls.filter((call) => call.tool === 'scout.json')
    .map((call) => call.argv[call.argv.indexOf('--model') + 1]);
  assert.equal(asked.join(' '), models);
});

Then('the review sessions started with the models {string}', function (models: string) {
  const asked = step(this)
    .calls.filter((call) => call.tool === 'review.json')
    .map((call) => call.argv[call.argv.indexOf('--model') + 1]);
  assert.equal(asked.join(' '), models);
});

const here = (s: Step, text: string) => text.replaceAll('<folder>', s.folder);

Then('the step exits with {int}', function (code: number) {
  assert.equal(step(this).code, code);
});

Then('the step stderr is {string}', function (text: string) {
  const s = step(this);
  assert.equal(s.stderr, `${here(s, text)}\n`);
});

Then('the step stderr is empty', function () {
  assert.equal(step(this).stderr, '');
});

Then('the step stdout is empty', function () {
  assert.equal(step(this).stdout, '');
});

Then('the step stdout is the line:', function (text: string) {
  assert.equal(step(this).stdout, `${text}\n`);
});

Then('no session was started', function () {
  assert.deepEqual(step(this).calls, []);
});

Then('the sessions started were {string}', function (tools: string) {
  assert.equal(
    step(this)
      .calls.map((call) => call.tool)
      .join(' '),
    tools,
  );
});

/** A brief as a scenario writes it: one line stands for the block of the change (features/step-change.feature). */
function writtenBrief(s: Step, text: string): string {
  const [change] = s.change.reads;
  return text.replace('[the change, read by the host]', () =>
    renderChange({ ...change!.change, checked: false }).trimEnd(),
  );
}

Then('the session {int} got exactly the brief:', function (n: number, brief: string) {
  assert.equal(step(this).calls[n - 1]?.brief, writtenBrief(step(this), `${brief}\n`));
});

Then(
  'the session {int} got the brief {string} and the limit {int}',
  function (n: number, brief: string, limit: number) {
    const call = step(this).calls[n - 1];
    assert.equal(call?.brief, writtenBrief(step(this), brief.replaceAll('\\n', '\n')));
    assert.equal(call.limitSeconds, limit);
  },
);

Then('the session {int} got exactly the arguments {string}', function (n: number, args: string) {
  assert.deepEqual(step(this).calls[n - 1]?.argv, args.split(' '));
});

Then(
  'the session {int} got the arguments {string} and then the draft-07 schema of the verdict',
  function (n: number, args: string) {
    const argv = step(this).calls[n - 1]?.argv ?? [];
    assert.deepEqual(argv.slice(0, -1), args.split(' '));
    const schema: unknown = JSON.parse(argv.at(-1) as string);
    const committed: unknown = JSON.parse(
      readFileSync(join(PKG, 'prompts', 'review-verdict.schema.json'), 'utf8'),
    );
    assert.deepEqual(schema, committed);
    assert.equal((schema as Record<string, unknown>)['$schema'], 'http://json-schema.org/draft-07/schema#');
  },
);

Then(
  'the session {int} got the arguments {string} and then the draft-07 schema of the facts',
  function (n: number, args: string) {
    const argv = step(this).calls[n - 1]?.argv ?? [];
    assert.deepEqual(argv.slice(0, -1), args.split(' '));
    const schema = JSON.parse(argv.at(-1) as string) as Record<string, any>;
    assert.equal(schema['$schema'], 'http://json-schema.org/draft-07/schema#');
    assert.deepEqual(schema, JSON.parse(factsJsonSchema()));
    assert.equal(schema['properties']['facts']['maxItems'], 40);
  },
);

function stepFile(s: Step, name: string): string {
  if (name === 'brief.md') return join(s.folder, name);
  return join(name.endsWith('.stream.jsonl') ? s.outputs.streams : s.outputs.retained, name);
}

Then('the approved Step intake still matches the Plan manifest byte for byte', function () {
  const { folder } = step(this);
  const { files_sha256: expected } = stored<{ files_sha256: Record<string, string> }>(this, 'planManifest');
  // plan.md stands beside the bundle the manifest binds: it shows the digest of the manifest (journal, §282).
  assert.deepEqual(readdirSync(folder).sort(), [...Object.keys(expected), 'plan.md'].sort());
  for (const [file, digest] of Object.entries(expected)) {
    assert.equal(
      createHash('sha256')
        .update(readFileSync(join(folder, file)))
        .digest('hex'),
      digest,
    );
  }
});

Then('the step file {string} is the same as the step file {string}', function (name: string, other: string) {
  assert.equal(
    readFileSync(stepFile(step(this), name), 'utf8'),
    readFileSync(stepFile(step(this), other), 'utf8'),
  );
});

Then('the step file {string} is the brief of the session {int}', function (name: string, n: number) {
  assert.equal(readFileSync(stepFile(step(this), name), 'utf8'), step(this).calls[n - 1]?.brief);
});

Then('the step file {string} is the fixture {string}', function (name: string, file: string) {
  assert.equal(readFileSync(stepFile(step(this), name), 'utf8'), fixture(file));
});

Then('the step file {string} is:', function (name: string, content: string) {
  assert.equal(readFileSync(stepFile(step(this), name), 'utf8'), `${content}\n`);
});

Then(
  'the step file {string} holds no character a person cannot see but its line breaks',
  function (name: string) {
    const text = readFileSync(stepFile(step(this), name), 'utf8');
    assert.deepEqual(
      [...text.matchAll(unseenCharacters())].filter(([character]) => character !== '\n'),
      [],
    );
  },
);

Then(
  'the output kept in the step file {string} reads back into what the check {int} printed',
  function (name: string, n: number) {
    const kept = JSON.parse(readFileSync(stepFile(step(this), name), 'utf8')) as { output: string };
    assert.equal(kept.output, checkBehaviour(step(this), n).output);
  },
);

Then('the step file {string} names the invalid text {string}', function (name: string, code: string) {
  const kept = JSON.parse(readFileSync(stepFile(step(this), name), 'utf8')) as { invalid?: string };
  assert.ok(kept.invalid?.includes(code), String(kept.invalid));
});

Then('the step file {string} is exactly {string}', function (name: string, content: string) {
  assert.equal(readFileSync(stepFile(step(this), name), 'utf8'), content);
});

Then('the retained measure {string} includes:', function (name: string, fields: string) {
  const measure = JSON.parse(readFileSync(stepFile(step(this), name), 'utf8')) as Record<string, unknown>;
  for (const [key, expected] of Object.entries(JSON.parse(fields) as Record<string, unknown>)) {
    assert.deepEqual(measure[key], expected, key);
  }
});

Then(
  'the step summary lists outcome {string} and the session {string} includes:',
  function (outcome: string, path: string, fields: string) {
    const summary = JSON.parse(step(this).stdout);
    assert.equal(summary.outcome, outcome);
    const session = path.split('.').reduce((entry, key) => entry[key], summary);
    for (const [key, expected] of Object.entries(JSON.parse(fields))) {
      assert.deepEqual(session[key], expected, key);
    }
  },
);

Given(
  'the step folder holds the file {string} with the escaped content {string}',
  function (name: string, content: string) {
    writeFileSync(join(step(this).folder, name), JSON.parse(`"${content}"`));
  },
);

Then('the step file {string} ends with:', function (name: string, text: string) {
  const content = readFileSync(stepFile(step(this), name), 'utf8');
  assert.ok(content.endsWith(text), content);
});

Then('the step stdout contains {string}', function (text: string) {
  assert.ok(step(this).stdout.includes(text), step(this).stdout);
});

Then('the check {int} was started with the limit {int}', function (n: number, limit: number) {
  assert.equal(step(this).checkCalls[n - 1]?.limitSeconds, limit);
});

Then('the step file {string} contains {string}', function (name: string, text: string) {
  assert.ok(readFileSync(stepFile(step(this), name), 'utf8').includes(text));
});

Then('the step file {string} does not contain {string}', function (name: string, text: string) {
  assert.ok(!readFileSync(stepFile(step(this), name), 'utf8').includes(text));
});

Then('the brief of the session {int} does not contain {string}', function (n: number, text: string) {
  assert.ok(!(step(this).calls[n - 1]?.brief ?? '').includes(text));
});

Then('the step folder has no file {string}', function (name: string) {
  assert.equal(existsSync(stepFile(step(this), name)), false);
});

// --- codeToolSession ----------------------------------------------------------------------------------------

interface Real {
  received?: CodeToolDependencies;
  stdin: string;
  output: string[];
  tool?: string;
  scheduled: { fire: () => void; ms: number }[];
  cancelled: number;
  fires: boolean;
  handScheduled: boolean;
  result?: { exitCode: number; stopped: boolean };
}
const real = (world: SandboxWorld) => stored<Real>(world, 'realSession');

Given('a step session over a fake code tool, whose limit is scheduled by hand', function () {
  this.state['realSession'] = {
    stdin: '',
    output: [],
    scheduled: [],
    cancelled: 0,
    fires: false,
    handScheduled: true,
  };
});

Given('a step session over a fake code tool, whose limit is the real timer, faked', function () {
  this.state['realSession'] = {
    stdin: '',
    output: [],
    scheduled: [],
    cancelled: 0,
    fires: false,
    handScheduled: false,
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  this.cleanups.push(() => mock.timers.reset());
});

Given('the fake code tool fires the limit', function () {
  real(this).fires = true;
});

When(
  'the step session runs {string} with the arguments {string} and the brief {string} and the limit of {int} seconds',
  async function (tool: string, args: string, brief: string, seconds: number) {
    const r = real(this);
    const base = {
      cwd: '/work',
      stderr: new PassThrough(),
      ...(r.handScheduled
        ? {
            schedule: (fire: () => void, ms: number) => {
              r.scheduled.push({ fire, ms });
              return () => void r.cancelled++;
            },
          }
        : {}),
    } as unknown as CodeToolDependencies;
    const session = codeToolSession(
      (file) => {
        r.tool = file;
        return base;
      },
      async (deps) => {
        r.received = deps;
        const chunks: string[] = [];
        for await (const chunk of deps.stdin) chunks.push(String(chunk));
        r.stdin = chunks.join('');
        deps.stdout.write('one');
        deps.stdout.write('two');
        const cancel = deps.schedule!(() => void r.output.push('stopped'), deps.limitMs!);
        if (r.fires) {
          if (r.handScheduled) r.scheduled[0]!.fire();
          else mock.timers.tick(deps.limitMs!);
        }
        cancel();
        // A cancelled timer does not fire.
        if (!r.handScheduled) mock.timers.tick(deps.limitMs!);
        return 7;
      },
    );
    r.result = await session(tool as 'code.json', args.split(' '), brief, seconds, (chunk) =>
      r.output.push(Buffer.from(chunk).toString()),
    );
  },
);

Then('the fake code tool got the tool file {string}', function (tool: string) {
  assert.equal(real(this).tool, tool);
});

Then(
  'the fake code tool ran piped in the base directory with the arguments {string}',
  function (args: string) {
    const { received } = real(this);
    assert.equal(received?.terminal, false);
    assert.equal(received.cwd, '/work');
    assert.deepEqual(received.argv, args.split(' '));
  },
);

Then(
  'the fake code tool read the brief {string} and the limit is {int} milliseconds',
  function (brief: string, ms: number) {
    assert.equal(real(this).stdin, brief);
    assert.equal(real(this).received?.limitMs, ms);
  },
);

Then('the step session output is {string}', function (output: string) {
  assert.equal(real(this).output.join(','), output);
});

Then(
  'the step session result is the exit code {int} and stopped {string}',
  function (code: number, stopped: string) {
    assert.deepEqual(real(this).result, { exitCode: code, stopped: stopped === 'true' });
  },
);

Then(
  'the hand-scheduled limit was for {int} milliseconds and was cancelled {int} time',
  function (ms: number, count: number) {
    const r = real(this);
    assert.deepEqual(
      r.scheduled.map((limit) => limit.ms),
      [ms],
    );
    assert.equal(r.cancelled, count);
  },
);

// --- stepDependencies ---------------------------------------------------------------------------------------

When('I build the step dependencies of a process with the arguments {string}', function (args: string) {
  const proc = {
    argv: args.split(' '),
    env: {},
    cwd: () => '/elsewhere',
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  } as unknown as CodeProcess;
  this.state['stepDeps'] = { deps: stepDependencies(proc), proc };
});

Then(
  'the step dependencies read the folder arguments {string} and the streams of the process',
  function (args: string) {
    const { deps, proc } = stored<{ deps: StepDependencies; proc: CodeProcess }>(this, 'stepDeps');
    assert.deepEqual(deps.folderArguments, args.split(' '));
    assert.equal(deps.stdout, proc.stdout);
    assert.equal(deps.stderr, proc.stderr);
  },
);

Then(
  'the step dependencies write, append and read files of a folder, and read a missing one as undefined',
  function () {
    const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
    const folder = mkdtempSync(join(tmpdir(), 'aos-step-'));
    this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const file = join(folder, 'f.txt');
    deps.writeFile(file, 'ab');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.throws(() => deps.writeFile(file, 'replace'), { code: 'EEXIST' });
    assert.throws(() => deps.appendFile(join(folder, 'missing'), Buffer.from('x')), { code: 'ENOENT' });
    symlinkSync(file, join(folder, 'link'));
    assert.throws(() => deps.appendFile(join(folder, 'link'), Buffer.from('x')), { code: 'ELOOP' });
    const descriptors = readdirSync('/dev/fd');
    deps.appendFile(file, Buffer.from('cd'));
    assert.deepEqual(readdirSync('/dev/fd'), descriptors);
    assert.equal(deps.readFile(file), 'abcd');
    assert.equal(deps.readFile(join(folder, 'missing')), undefined);
    mkdirSync(join(folder, 'dir'));
    assert.equal(deps.readFile(join(folder, 'dir')), undefined);
  },
);

Then('the step dependencies session is a function', function () {
  const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
  assert.equal(typeof deps.session, 'function');
});

Then('the step dependencies clock is the time of the host in milliseconds', function () {
  const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
  const before = Date.now();
  const now = deps.now();
  assert.ok(now >= before && now <= Date.now());
});

When(
  'I build the step dependencies of a process whose INIT_CWD is a folder that is not a worktree',
  function () {
    const folder = mkdtempSync(join(tmpdir(), 'aos-step-'));
    this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
    const proc = {
      argv: ['node', 'step.ts', '/a/b'],
      env: { INIT_CWD: folder },
      cwd: () => '/elsewhere',
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    } as unknown as CodeProcess;
    this.state['stepDeps'] = { deps: stepDependencies(proc), proc };
  },
);

Then('the check port refuses to start a process without admitted launcher bytes', function () {
  const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
  assert.throws(() => deps.check(['true'], 1), { message: 'STEP_ADMISSION_REQUIRED' });
});
Then(
  'the tool dependencies of a process for {string} describe the tool {string} in {string}',
  function (file: string, profile: string, cwd: string) {
    const proc = {
      argv: ['node', 'step.ts'],
      env: { INIT_CWD: cwd },
      cwd: () => '/elsewhere',
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdin: new PassThrough(),
    } as unknown as CodeProcess;
    const deps = toolDependencies(proc)(file as 'code.json');
    assert.equal(deps.tool.profile, profile);
    assert.equal(deps.cwd, cwd);
  },
);

// --- readSource, the real one ---------------------------------------------------------------------------------

Given('a worktree folder with a file, a directory, a link inside and links outside', function () {
  const root = mkdtempSync(join(tmpdir(), 'aos-source-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const worktree = join(root, 'worktree');
  mkdirSync(join(worktree, 'src'), { recursive: true });
  writeFileSync(join(worktree, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(root, 'outside.txt'), 'secret\n');
  mkdirSync(join(root, 'outside-dir'));
  writeFileSync(join(root, 'outside-dir', 'b.txt'), 'secret\n');
  // A sibling whose name begins with the name of the worktree is not inside it.
  mkdirSync(join(root, 'worktree-sibling'));
  writeFileSync(join(root, 'worktree-sibling', 's.txt'), 'secret\n');
  symlinkSync('src/a.ts', join(worktree, 'link-in.ts'));
  symlinkSync('src', join(worktree, 'link-dir'));
  symlinkSync(join(root, 'outside.txt'), join(worktree, 'link-out.txt'));
  symlinkSync(join(root, 'outside-dir'), join(worktree, 'link-out-dir'));
  symlinkSync('missing.txt', join(worktree, 'link-dangling.txt'));
  // A file this process may not read is not a source.
  writeFileSync(join(worktree, 'locked.txt'), 'secret\n');
  chmodSync(join(worktree, 'locked.txt'), 0o000);
  // A file up to the bound is a source; one byte more is not (R2: a review may cite up to ten proofs per criterion).
  writeFileSync(join(worktree, 'at-bound.txt'), 'x'.repeat(1_048_576));
  writeFileSync(join(worktree, 'past-bound.txt'), 'x'.repeat(1_048_577));
  // The worktree reached through a link: its real path is what a file is compared with.
  symlinkSync(worktree, join(root, 'worktree-link'));
  this.state['worktree'] = worktree;
});

When(
  'I build the step dependencies of a process running in that worktree, which it names by {string}',
  function (how: string) {
    const worktree = stored<string>(this, 'worktree');
    const proc = {
      argv: ['node', 'step.ts', '/a/b'],
      env: how === 'INIT_CWD' ? { INIT_CWD: worktree } : {},
      cwd: () =>
        how === 'INIT_CWD'
          ? '/elsewhere'
          : how === 'a link'
            ? join(worktree, '..', 'worktree-link')
            : worktree,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    } as unknown as CodeProcess;
    this.state['stepDeps'] = { deps: stepDependencies(proc), proc };
  },
);

Then('the step dependencies read the source {string} as {string}', function (path: string, text: string) {
  const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
  assert.equal(deps.readSource(path), text.replaceAll('\\n', '\n'));
});

Then('the step dependencies read the source {string} as undefined', function (path: string) {
  const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
  assert.equal(deps.readSource(path), undefined);
});

Then(
  'the step dependencies read the runner file {string} as {string}',
  function (path: string, text: string) {
    const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
    assert.equal(deps.readRunnerFile(path), text.replaceAll('\\n', '\n'));
  },
);

Then('the step dependencies read the runner file {string} as undefined', function (path: string) {
  const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
  assert.equal(deps.readRunnerFile(path), undefined);
});

Then(
  'the step dependencies read the runner file {string} whole, of {int} bytes',
  function (path: string, size: number) {
    const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
    assert.equal(deps.readRunnerFile(path)?.length, size);
  },
);

Given('the step uses the materialized Plan folder', function () {
  const s = step(this);
  s.folder = stored<string>(this, 'planFolder');
});

Then('the Step record binds the approved bundle and the plan.md beside it', function () {
  const expected = stored<{ step: string; files_sha256: Record<string, string> }>(this, 'planManifest');
  const archive = step(this).published.get(expected.step);
  assert.ok(archive);
  const record = stepRecordSchema().parse(JSON.parse(archive['record.json']!));
  // The bundle the manifest binds, and the plan.md beside it that the approval binds (journal, §282).
  const document = readFileSync(join(step(this).folder, 'plan.md'), 'utf8');
  assert.deepEqual(record.inputs, {
    ...expected.files_sha256,
    'plan.md': createHash('sha256').update(document).digest('hex'),
  });
  assert.equal(archive['plan.md'], document);
  assert.equal(record.admission_sha256, step(this).acceptedAdmission);
});

Then('the Step record preserves the approved tickets and builder model', function () {
  const expected = stored<{ step: string }>(this, 'planManifest');
  const state = step(this);
  const archive = state.published.get(expected.step);
  assert.ok(archive);
  const record = stepRecordSchema().parse(JSON.parse(archive['record.json']!));
  const approved = JSON.parse(readFileSync(join(state.folder, 'step.json'), 'utf8'));
  assert.deepEqual(Object(record).tickets, approved.tickets);
  assert.equal(record.sessions[0]?.model, 'operator-build');
});

Then('native launch reads the frozen launcher even after the original changes', function () {
  const target = mkdtempSync(join(tmpdir(), 'aos-freeze-target-'));
  const original = {
    'code.json': readFileSync(join(PKG, 'code.json'), 'utf8'),
    'prompts/build.md': 'Reviewed system prompt',
    'profiles/builder.json': 'Reviewed profile bytes',
  };
  const frozen = freezeStepLauncher(original, target);
  try {
    original['prompts/build.md'] = 'Modified system prompt';
    original['profiles/builder.json'] = 'Modified profile bytes';
    const native = processDependencies(process, () => false, 'code.json', frozen.dir);
    assert.equal(readFileSync(native.systemPrompt(), 'utf8'), 'Reviewed system prompt');
    const options = srtOptions(process, {}, frozen.dir);
    assert.equal(readFileSync(join(options.profilesDir, 'builder.json'), 'utf8'), 'Reviewed profile bytes');
    const manifest = join(PKG, '..', '..', 'package.json');
    assert.deepEqual(options.trusted, [PKG, frozen.dir, manifest, stepAdmissionAuthority()]);
    assert.deepEqual(srtOptions(process, {}).trusted, [PKG, manifest]);
    assert.equal(options.frozenLauncher, frozen.dir);
    assert.equal(srtOptions(process, {}).frozenLauncher, undefined);
  } finally {
    frozen.dispose();
    rmSync(target, { recursive: true });
  }
});

Then('the standalone code entry writes only its required Step diagnostic', async function () {
  assert.deepEqual(await runEntry(new URL('../../src/code.ts', import.meta.url)), {
    code: 2,
    err: 'architect-os code: STEP_ADMISSION_REQUIRED. Start the approved Step instead.\n',
  });
});

function fixtureStepHost(home: string, worktree: string) {
  const authority = stepAdmissionAuthority();
  mkdirSync(authority, { recursive: true, mode: 0o700 });
  const receipt = join(authority, 'fixture.json');
  const state = join(home, 'runtime', 'state', 'openai');
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const store = (file: string, value: string | Buffer) =>
    writeFileSync(join(state, file), value, { mode: 0o600 });
  store('backend.json', JSON.stringify({ backend: 'docker' }));
  store('host-id', 'urn:uuid:00000000-0000-4000-8000-000000000000');
  store(
    'registration.json',
    JSON.stringify({
      issuer: 'https://auth.openai.com',
      client_id: 'oaiapp_fixture',
      accountHash: 'a'.repeat(64),
    }),
  );
  const limits = (requests: number) =>
    store('limits.json', JSON.stringify({ bytes: 4096, requests, tokens: 14 }));
  const run = boundRun(join(home, 'runtime'), 'rHost01');
  chmodSync(join(run.run, 'tmp'), 0o700);
  const proc = {
    ...process,
    env: {
      ...process.env,
      INIT_CWD: worktree,
      ARCHITECT_OS_STEP_EVIDENCE: receipt,
      ...run.env,
      ARCHITECT_OS_RUNTIME_ROOT: join(home, 'runtime'),
    },
    cwd: () => worktree,
    argv: [] as string[],
    stderr: new PassThrough(),
    stdout: new PassThrough(),
    stdin: new PassThrough(),
  };
  return { home, worktree, receipt, state, store, limits, proc };
}

async function withStepHost(
  world: SandboxWorld,
  test: (host: ReturnType<typeof fixtureStepHost>) => Promise<void>,
) {
  const { worktree } = repoOf(world);
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'step-host-fixture-')));
  world.cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const user = os.userInfo();
  const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: home }));
  syncBuiltinESMExports();
  try {
    await test(fixtureStepHost(home, worktree));
  } finally {
    info.mock.restore();
    syncBuiltinESMExports();
  }
}

function writeHostReceipt(receipt: string, native: ReturnType<typeof admittedFixture>) {
  native.approved_sha256 = createHash('sha256')
    .update(JSON.stringify(parseStepAdmissionPayload(native.payload)))
    .digest('hex');
  writeFileSync(receipt, JSON.stringify(native), { mode: 0o600 });
}

Then('an isolated Step host binds its fixture receipt and releases the snapshot', async function () {
  await withStepHost(this, async ({ home, worktree, receipt, state, store, limits, proc }) => {
    let notified = '',
      called = 0,
      receiptSnapshot = '';
    proc.stderr.on('data', (chunk) => {
      notified += chunk.toString();
    });
    // The credential a hosted launcher gives: refused here, so a session that reads it stops before its proxy.
    const hosted = 'the credential of the launcher';
    const builder: Parameters<typeof stepDependencies>[1] = async (
      build,
      snapshot,
      launcher,
      runtime,
      _store,
      _run,
      backend,
    ) => {
      called++;
      assert.equal(backend, undefined);
      assert.equal(build.brief, 'fixture task');
      assert.equal(launcher, PKG);
      assert.equal(runtime, proc.env.ARCHITECT_OS_RUNTIME_ROOT);
      receiptSnapshot = snapshot;
      return {
        provider: 'openai',
        backend: 'docker',
        exitCode: 1,
        stopped: true,
        client: { version: 'fixture', sha256: 'd'.repeat(64) },
        measure: measureSession(''),
        receipts: [],
      };
    };
    const deps = stepDependencies(proc, builder, () => Promise.reject(Error(hosted)));
    const input = {
      config: {
        provider: 'openai' as const,
        model: SOL,
        effort: 'medium' as const,
        limitSeconds: 1,
      },
      worktree,
      brief: 'fixture task',
      systemPrompt: 'fixture',
      maxBytes: 255,
      onOutput: () => {},
    };

    const request = () => deps.session('never-launch.json' as ToolFile, [], '', 1, () => {});
    await assert.rejects(request, { message: 'STEP_ADMISSION_REQUIRED' });
    await assert.rejects(async () => deps.reviewNativeReady!(input.config), {
      message: 'STEP_ADMISSION_REQUIRED',
    });
    await assert.rejects(async () => deps.reviewNative!({ ...input, reviewSchema: '{}' }), {
      message: 'STEP_ADMISSION_REQUIRED',
    });
    deps.dispose!();
    const step = parseStepFile({ build: { model: 'fixture', effort: 'low', limitSeconds: 1 }, reviews: [] });
    const subject = {
      name: 'fixture',
      worktree,
      step,
      tree: deps.fingerprint(),
      inputs: { 'brief.md': 'Fixture only.', 'step.json': JSON.stringify(step) },
      launcher: launcherFiles(deps.readLauncher, step),
    };
    const witness = admittedFixture(subject);
    // Both native roles must agree with the host's private choice before it freezes a launcher.
    const nativeStep = parseStepFile({
      build: { ...input.config, model: ASTRA },
      reviews: [{ ...input.config, name: 'acceptance' }],
    });
    const nativeSubject = {
      ...subject,
      step: nativeStep,
      inputs: { ...subject.inputs, 'step.json': JSON.stringify(nativeStep) },
      launcher: launcherFiles(deps.readLauncher, nativeStep),
    };
    const native = admittedFixture(nativeSubject);
    const write = () => writeHostReceipt(receipt, native);
    const stale = { message: 'STEP_NATIVE_BACKEND_NOT_ADMITTED' };
    const [buildProof, reviewProof] = native.payload.specimens;
    const prove = (proof: typeof buildProof, native_backend: string, host_policy_sha256: string) =>
      Object.assign(proof!, { native_backend, host_policy_sha256 });
    {
      const engine = 'docker';
      store('backend.json', JSON.stringify({ backend: 'retired' }));
      limits(2);
      const nativeHost = stepDependencies(proc);
      try {
        assert.equal(nativeHost.dockerTarget!(), undefined);
        const refuses = () => assert.throws(() => nativeHost.admit(nativeSubject), stale);
        // An obsolete host setting stops admission before opening the private chain of decisions.
        const chain = engine + '-qualifications';
        prove(buildProof, engine, 'a'.repeat(64));
        prove(reviewProof, engine, 'a'.repeat(64));
        write();
        refuses();
        assert.throws(() => nativeHost.targetSkills(), { message: 'STEP_ADMISSION_REQUIRED' });
        assert.equal(existsSync(join(state, chain)), false);
        store('backend.json', JSON.stringify({ backend: engine }));
        const approved = nativeHostPolicy(proc.env.ARCHITECT_OS_RUNTIME_ROOT);
        prove(buildProof, engine, approved);
        prove(reviewProof, engine, 'a'.repeat(64));
        write();
        refuses();
        prove(reviewProof, engine, approved);
        write();
        limits(3);
        refuses();
        // The operator then approves a pair, and the limits it was approved under change.
        const value = {
          previous: null,
          launcher_commit: nativeSubject.tree.commit,
          host_policy_sha256: approved,
          build: nativeStep.build.model,
          review: input.config.model,
        };
        const digest = createHash('sha256').update(JSON.stringify(value)).digest('hex');
        store(chain + '/first.json', JSON.stringify({ value, digest }));
        prove(buildProof, engine, digest);
        prove(reviewProof, engine, digest);
        write();
        const drift = { message: 'NATIVE_SPECIMEN_CONTEXT_CHANGED' };
        assert.throws(() => nativeHostPolicy(proc.env.ARCHITECT_OS_RUNTIME_ROOT), drift);
        refuses();
        // Neither the content nor the path of a setting that does not read reaches the refusal of the Step.
        for (const unreadable of ['{', '{}', Buffer.from([0xff])]) {
          store('limits.json', unreadable);
          refuses();
        }
        rmSync(join(state, 'limits.json'));
        refuses();
        limits(2);
        store('backend.json', '{');
        refuses();
        store('backend.json', JSON.stringify({ backend: engine }));
        // A defect of the program is not a refusal of the host.
        const defect = TypeError('fixture defect');
        const broken = () => {
          throw defect;
        };
        await withFs({ readdirSync: broken }, async () =>
          assert.throws(() => nativeHost.admit(nativeSubject), defect),
        );
        assert.throws(() => nativeHost.targetSkills(), { message: 'STEP_ADMISSION_REQUIRED' });
        assert.doesNotThrow(() => assert.equal(nativeHost.admit(nativeSubject), native.approved_sha256));
        assert.equal(nativeHost.dockerTarget!(), 'cdeust/architect-os');
        const otherHost = stepDependencies(proc);
        const repository = native.payload.target.repository;
        try {
          native.payload.target.repository = 'other/architect-os';
          write();
          assert.equal(otherHost.admit(nativeSubject), native.approved_sha256);
          assert.equal(otherHost.dockerTarget!(), 'other/architect-os');
        } finally {
          native.payload.target.repository = repository;
          write();
          otherHost.dispose!();
        }
        // A Docker reviewer does not switch a Claude Build to checkout verification.
        const reviewerOnly = stepDependencies(proc);
        try {
          const mixed = parseStepFile({ build: step.build, reviews: nativeStep.reviews });
          const mixedSubject = {
            ...subject,
            step: mixed,
            inputs: { ...subject.inputs, 'step.json': JSON.stringify(mixed) },
            launcher: launcherFiles(deps.readLauncher, mixed),
          };
          const proof = admittedFixture(mixedSubject);
          prove(proof.payload.specimens[1], engine, digest);
          writeHostReceipt(receipt, proof);
          assert.equal(reviewerOnly.admit(mixedSubject), proof.approved_sha256);
          assert.equal(reviewerOnly.dockerTarget!(), undefined);
        } finally {
          write();
          reviewerOnly.dispose!();
        }
        limits(3);
        assert.equal(await nativeHost.reviewNativeReady!(input.config), false);
        await assert.rejects(nativeHost.builder.build({ ...input, config: nativeStep.build }), drift);
        await assert.rejects(nativeHost.reviewNative!({ ...input, reviewSchema: '{}' }), drift);
      } finally {
        nativeHost.dispose!();
      }
    }
    // Neither a private Docker selection nor a Claude credential authorizes the direct API host.
    const direct = {
      client: { version: 'responses-v1' as const, sha256: '6'.repeat(64) },
      ready: async () => true,
      play: async (request: object, place: SessionPlace) => {
        // The sandbox of a session is made from the frozen launcher of the admitted run, whatever its role.
        assert.equal(place.node, proc.execPath);
        assert.equal(place.lineBytes, 67108864);
        assert.ok(place.runner({}) instanceof SrtSandboxRunner);
        assert.equal(place.readLauncher('code.json'), nativeSubject.launcher['code.json']);
        throw Error('reviewSchema' in request ? 'direct review' : 'direct build');
      },
    };
    const wrongBackend = { message: 'STEP_NATIVE_BACKEND_NOT_ADMITTED' };
    const notAdmitted = { message: 'STEP_ADMISSION_REQUIRED' };
    assert.throws(
      () => stepDependencies(proc, builder, () => Promise.reject(Error(hosted)), direct),
      wrongBackend,
    );
    const api = stepDependencies(proc, builder, undefined, direct);
    const review = { ...input, reviewSchema: '{}' };
    try {
      assert.throws(() => api.builder.build(input), notAdmitted);
      assert.throws(() => api.reviewNativeReady!(input.config), notAdmitted);
      assert.throws(() => api.reviewNative!(review), notAdmitted);
      assert.throws(() => api.admit(nativeSubject), wrongBackend);
      writeFileSync(receipt, JSON.stringify(witness), { mode: 0o600 });
      assert.throws(() => api.admit(subject), wrongBackend);
      // An absent digest in both the driver and a legacy proof must never count as a match.
      const malformed = { ...direct, client: { ...direct.client } };
      Reflect.deleteProperty(malformed.client, 'sha256');
      const missing = stepDependencies(proc, builder, undefined, malformed);
      try {
        assert.throws(() => missing.admit(subject), wrongBackend);
      } finally {
        missing.dispose!();
      }
      for (const proof of native.payload.specimens) {
        Reflect.deleteProperty(proof, 'host_policy_sha256');
        Object.assign(proof, { native_backend: 'responses', native_client_sha256: '7'.repeat(64) });
      }
      write();
      assert.throws(() => api.admit(nativeSubject), wrongBackend);
      for (const proof of native.payload.specimens)
        Object.assign(proof, { native_client_sha256: direct.client.sha256 });
      write();
      assert.equal(api.admit(nativeSubject), native.approved_sha256);
      assert.equal(api.dockerTarget!(), undefined);
      assert.equal(await api.reviewNativeReady!(input.config), true);
      assert.throws(() => api.builder.build({ ...input, worktree: home }), wrongBackend);
      assert.throws(() => api.reviewNative!({ ...review, worktree: home }), wrongBackend);
      await assert.rejects(api.builder.build(input), { message: 'direct build' });
      await assert.rejects(api.reviewNative!(review), { message: 'direct review' });
    } finally {
      api.dispose!();
    }
    // A receipt sealed with the operator's selection retired in journal §282 is not admitted: no launcher is
    // materialized and no target is installed. Same private reader and subject as the control below.
    const retiredPayload = { ...witness.payload, publication: { version: 1 } };
    const retired = {
      ...witness,
      payload: retiredPayload,
      approved_sha256: createHash('sha256').update(JSON.stringify(retiredPayload)).digest('hex'),
    };
    writeFileSync(receipt, JSON.stringify(retired), { mode: 0o600 });
    const withdrawn = stepDependencies(proc);
    const before = new Set(readdirSync(tmpdir()));
    try {
      assert.throws(() => withdrawn.admit(subject), /publication/);
      assert.deepEqual(new Set(readdirSync(tmpdir())), before);
      assert.throws(() => withdrawn.targetSkills(), { message: 'STEP_ADMISSION_REQUIRED' });
    } finally {
      withdrawn.dispose!();
    }
    writeFileSync(receipt, JSON.stringify(witness), { mode: 0o600 });
    const original = new Set(readdirSync(tmpdir()));
    assert.equal(deps.admit(subject), witness.approved_sha256);
    assert.equal(deps.dockerTarget!(), undefined);
    let frozen: string | undefined;
    try {
      await assert.rejects(request, (error: NodeJS.ErrnoException) => {
        assert.equal(error.code, 'ENOENT');
        frozen = dirname(error.path!);
        assert.equal(dirname(frozen), realpathSync(tmpdir()));
        assert.ok(!original.has(frozen.split('/').at(-1)!));
        assert.equal(readFileSync(join(frozen, 'code.json'), 'utf8'), subject.launcher['code.json']);
        return true;
      });
      const claude = { ...input, config: { model: 'fixture', effort: 'low' as const, limitSeconds: 1 } };
      await assert.rejects(deps.builder.build(claude), (error: Error) => error.message.includes(hosted));
      assert.equal((await deps.builder.build(input)).provider, 'openai');
      assert.equal(called, 1);
      assert.equal(receiptSnapshot, frozen);
      assert.equal(notified, '');
      // This session has a checked launcher with a deliberately absent Claude tool file.
      const code = join(frozen!, 'code.json');
      fs.unlinkSync(code);
      await assert.rejects(
        deps.builder.build(claude),
        (e: NodeJS.ErrnoException) => e.code === 'ENOENT' && e.path === code,
      );
      assert.equal(called, 1);
    } finally {
      deps.dispose!();
    }
    assert.ok(frozen);
    assert.equal(existsSync(frozen), false);
    let released = 0;
    await runStep({
      ...deps,
      folderArguments: [],
      dispose: () => {
        released++;
      },
    });
    assert.equal(released, 1);
  });
});

function dockerInputs(model: CodexModel, reviewer: CodexModel) {
  const build = { provider: 'openai', model, effort: 'medium', limitSeconds: 30 };
  return {
    'brief.md': 'Write result.txt.',
    'step.json': JSON.stringify({ build, reviews: [{ ...build, name: 'acceptance', model: reviewer }] }),
  };
}

Then('the Step entry refuses the same OpenAI model for Build and acceptance', async function () {
  newStepFolder(this, 'native');
  const { folder } = step(this);
  for (const [file, text] of Object.entries(dockerInputs(ASTRA, ASTRA)))
    writeFileSync(join(folder, file), text);
  assert.deepEqual(await runEntry(new URL('../../src/step.ts', import.meta.url), [folder]), {
    code: 2,
    err: 'architect-os step: STEP_REVIEW_INDEPENDENCE\n',
  });
});

Then(
  'the Docker Step builds with {string} and reviews with {string} when the fixture account is {string} at Build',
  async function (model: CodexModel, reviewer: CodexModel, account: string) {
    await withStepHost(this, async ({ home, worktree, receipt, limits, proc }) => {
      gitInFixture(worktree, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      const folder = join(home, 'native');
      mkdirSync(folder, { mode: 0o700 });
      const inputs = dockerInputs(model, reviewer);
      for (const [file, text] of Object.entries(inputs)) writeFileSync(join(folder, file), text);
      proc.argv = [process.execPath, 'step.ts', folder];
      limits(2);
      const runtime = proc.env.ARCHITECT_OS_RUNTIME_ROOT;
      const policy = nativeHostPolicy(runtime);
      const opened: string[] = [];
      const open: NonNullable<Parameters<typeof buildOpenAIStep>[4]> = (_host, which) => {
        opened.push(which);
        return { ready: async () => account === 'installed', access: () => assert.fail(), close: () => {} };
      };
      let frozen = '';
      const deps = stepDependencies(
        proc,
        (request, snapshot, launcher, root, _open, _builder, backend, digest) => {
          assert.equal(backend, 'docker');
          assert.equal(digest, policy);
          frozen = snapshot;
          return buildOpenAIStep(
            request,
            snapshot,
            launcher,
            root,
            open,
            () => ({
              build: async (job) => {
                writeFileSync(join(job.worktree, 'result.txt'), model);
                return subscriptionBuild(model).build(job);
              },
            }),
            backend,
            digest,
          );
        },
      );
      const step = parseStepFile(JSON.parse(inputs['step.json']));
      const tree = deps.fingerprint();
      const proof = admittedFixture({
        name: 'native',
        worktree,
        inputs,
        tree,
        step,
        launcher: launcherFiles(deps.readLauncher, step),
      });
      for (const specimen of proof.payload.specimens) specimen.host_policy_sha256 = policy;
      const target = join(PKG, '../../tools/deliver/targets/architect-os.json');
      proof.payload.target.path = target;
      proof.payload.target.sha256 = createHash('sha256').update(readFileSync(target)).digest('hex');
      writeHostReceipt(receipt, proof);
      // The grant can disappear between the reviewer preflight and the builder's account open.
      const code = await runStep({
        ...deps,
        reviewNativeReady: async () => true,
        reviewNative: (request) =>
          reviewOpenAIStep(
            request,
            frozen,
            PKG,
            runtime,
            open,
            () => ({
              review: async () => ({
                ...subscriptionSession(reviewer),
                sessionId: 'thread-review',
                measure: {
                  ...measureSession(''),
                  completed: true,
                  structuredOutput: measureSession(fixture('review-sonnet.jsonl')).structuredOutput,
                },
              }),
            }),
            'docker',
            policy,
          ),
      });
      const err = String(proc.stderr.read() ?? '');
      assert.ok(frozen && !existsSync(frozen), err);
      if (account === 'absent') {
        assert.equal(code, 2);
        assert.equal(err, 'architect-os step: Error: OPENAI_ACCOUNT_UNAVAILABLE\n');
        assert.deepEqual(opened, [model]);
        assert.deepEqual(deps.fingerprint(), tree);
        return;
      }
      assert.equal(code, 0, err);
      assert.deepEqual(opened, [model, reviewer]);
      assert.equal(gitInFixture(worktree, ['show', 'HEAD:result.txt']), model);
      const record = stepRecordSchema().parse(
        JSON.parse(gitInFixture(worktree, ['show', 'HEAD:steps/native/record.json'])),
      );
      assert.equal(record.admission_sha256, proof.approved_sha256);
      assert.deepEqual(
        record.sessions.map((s) => [s.role, s.backend, s.model]),
        [
          ['build', 'docker', model],
          ['review', 'docker', reviewer],
        ],
      );
    });
  },
);

Then('the production Step orchestrates the subscription fixture {string}', async function (kind: string) {
  newStepFolder(this, 'native');
  const s = step(this),
    model = ASTRA,
    sha256 = 'd'.repeat(64);
  const config = { provider: 'openai', model, effort: 'high', limitSeconds: 90 };
  writeFileSync(
    join(s.folder, 'step.json'),
    JSON.stringify({
      build: config,
      checks: [{ name: 'patch', command: ['test', '-f', 'patch'], limitSeconds: 17 }],
      reviews: [{ name: 'correctness', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 30 }],
    }),
  );
  writeFileSync(join(s.folder, 'brief.md'), 'work');
  s.behaviours['review.json'] = { fixture: 'review-accept-proposal.jsonl' };
  const receipts = [{ model, request: 1, terminal: 'completed', inputTokens: 4, outputTokens: 3 }] as const;
  s.fixtureBuilder = {
    build: async (r) => {
      assert.deepEqual(r.config, config);
      assert.equal(r.worktree, '/the/worktree');
      assert.equal(r.brief, 'work');
      assert.equal(r.systemPrompt, 'fixed:prompts/build.md');
      assert.equal(r.maxBytes, 67108864);
      r.onOutput(Buffer.from('receipt'));
      const session = {
        exitCode: 0,
        stopped: false,
        measure: { ...measureSession(''), completed: true, inputTokens: 4, outputTokens: 3 },
        client: { version: 'codex-cli fixture', sha256 },
        receipts,
      };
      return kind === 'mismatched provider'
        ? { provider: 'anthropic', ...session }
        : { provider: 'openai', backend: 'docker', ...session };
    },
  };
  await start(s, '<folder>');
  assert.equal(readFileSync(join(s.outputs.streams, 'build.stream.jsonl'), 'utf8'), 'receipt');
  if (kind === 'mismatched provider') {
    assert.notEqual(s.code, 0);
    assert.match(s.stderr, /BUILDER_PROVIDER/);
    assert.deepEqual(s.checkCalls, []);
    assert.equal(s.published.size, 0);
    return;
  }
  assert.equal(s.code, 0, s.stderr);
  const record = JSON.parse(s.published.get('native')!['record.json']!);
  assert.deepEqual(record.sessions[0], {
    role: 'build',
    provider: 'openai',
    backend: 'docker',
    client: { version: 'codex-cli fixture', sha256 },
    usage: { inputTokens: 4, outputTokens: 3 },
    responses: receipts,
    model,
    effort: 'high',
    completed: true,
    exitCode: 0,
    stopped: false,
    durationSeconds: 0,
    costUsd: null,
    costByModel: {},
  });
  assert.deepEqual(
    Object.keys(record.launcher)
      .filter((k) => k.startsWith('docker/'))
      .sort(),
    [
      'docker/app-server.py',
      'docker/arm64.dockerfile',
      'docker/arm64.json',
      'docker/codex-guest.py',
      'docker/delta.py',
      'docker/install-kit.py',
      'docker/isolation.json',
      'docker/portable.py',
    ],
  );
  assert.deepEqual(s.checkCalls, [{ command: ['test', '-f', 'patch'], limitSeconds: 17 }]);
  assert.equal(JSON.parse(s.stdout).costUsd, null);
  assert.equal(JSON.parse(s.stdout).build.costUsd, null);
  assert.equal(
    JSON.parse(readFileSync(join(s.outputs.retained, 'build.measure.json'), 'utf8')).costUsd,
    null,
  );
});

const lostRequest = <Receipt extends object>(receipt: Receipt) => ({
  ...receipt,
  terminal: 'interrupted' as const,
  inputTokens: null,
  outputTokens: null,
});
Then('the Step admits native review fixture {string}', async function (kind: string) {
  newStepFolder(this, 'native-review');
  const s = step(this);
  const model: CodexModel = kind === 'same model' ? ASTRA : SOL;
  const reviewer = {
    name: kind === 'same provider correctness' ? 'correctness' : 'acceptance',
    provider: 'openai',
    model,
    effort: 'high',
    limitSeconds: 30,
  };
  writeFileSync(
    join(s.folder, 'step.json'),
    JSON.stringify({
      build:
        kind === 'native reviewer only'
          ? { model: 'claude-sonnet-5-5', effort: 'high', limitSeconds: 90 }
          : { provider: 'openai', model: ASTRA, effort: 'high', limitSeconds: 90 },
      reviews: [reviewer],
      checks: [{ name: 'patch', command: ['test', '-f', 'patch'], limitSeconds: 17 }],
    }),
  );
  writeFileSync(join(s.folder, 'brief.md'), 'work');
  let builds = 0,
    reviews = 0;
  if (kind !== 'missing readiness')
    s.fixtureReviewReady = async () => {
      if (kind === 'lost review port') s.fixtureReviewer = undefined;
      return kind !== 'account unavailable';
    };
  const docker = { backend: 'docker' as const };
  const responses = kind.startsWith('responses ');
  const route = {
    backend: 'responses' as const,
    billing: 'api-grant' as const,
    client: { version: 'responses-v1', sha256: '5'.repeat(64) },
  };
  const builder = subscriptionBuild();
  s.fixtureBuilder = {
    build: async (r) => {
      builds++;
      if (kind === 'native reviewer only')
        return {
          provider: 'anthropic',
          exitCode: 0,
          stopped: false,
          measure: measureSession(fixture('session.jsonl')),
        };
      const result = await builder.build(r);
      assert.equal(result.provider, 'openai');
      assert.equal(result.backend, 'docker');
      return responses ? { ...result, ...route, sessionId: 'resp_build' } : { ...result, ...docker };
    },
  };
  if (kind !== 'missing port')
    s.fixtureReviewer = async (request) => {
      reviews++;
      assert.deepEqual(request.config, reviewer);
      assert.equal(request.systemPrompt, 'fixed:prompts/review.md');
      assert.equal(request.worktree, '/the/worktree');
      assert.match(request.brief, /work/);
      assert.ok(JSON.parse(request.reviewSchema));
      const structuredOutput = measureSession(fixture('review-accept-proposal.jsonl')).structuredOutput;
      assert.ok(structuredOutput);
      request.onOutput(Buffer.from('native-review-fixture'));
      const sessionId =
        kind === 'thread prefix' ? '!thread' : kind === 'thread suffix' ? 'thread!' : 'thread-distinct';
      const first = {
        model: kind === 'wrong model' ? ASTRA : model,
        request: 1,
        terminal: 'completed' as const,
        inputTokens: 8,
        outputTokens: 2,
      };
      const receipts: ResponseReceipt[] = kind === 'empty receipts' ? [] : [first];
      if (kind.endsWith(' cut and resent'))
        receipts.splice(0, 1, lostRequest(first), { ...first, request: 2 });
      if (kind === 'responses cut at the end') receipts.push(lostRequest({ ...first, request: 2 }));
      if (kind === 'bad sequence') receipts.push({ ...first, request: 3 });
      const result = {
        provider: (kind === 'wrong provider' ? 'anthropic' : 'openai') as 'openai',
        exitCode: 0,
        stopped: false,
        measure: {
          ...measureSession(''),
          completed: true,
          structuredOutput: kind === 'invalid verdict' ? {} : structuredOutput,
        },
        client: { version: 'codex-cli fixture', sha256: 'd'.repeat(64) },
        ...(kind !== 'missing thread' ? { sessionId } : {}),
        receipts:
          kind === 'interrupted second'
            ? [first, { ...first, request: 2, terminal: 'interrupted' as const }]
            : receipts,
      };
      return responses ? { ...result, ...route, sessionId: 'resp_review' } : { ...result, ...docker };
    };
  await start(s, '<folder>');
  if (
    [
      'same model',
      'same provider correctness',
      'missing port',
      'missing readiness',
      'account unavailable',
    ].includes(kind)
  ) {
    assert.equal(s.code, 2, s.stderr);
    assert.equal(builds, 0);
    assert.equal(reviews, 0);
    const refusal =
      kind === 'same model'
        ? 'STEP_REVIEW_INDEPENDENCE'
        : kind === 'same provider correctness'
          ? 'STEP_CORRECTNESS_PROVIDER'
          : kind === 'account unavailable'
            ? 'STEP_REVIEW_ACCOUNT_UNAVAILABLE'
            : 'STEP_REVIEW_PROVIDER_UNAVAILABLE';
    assert.match(s.stderr, new RegExp(refusal));
    return;
  }
  assert.equal(builds, 1);
  if (kind === 'lost review port') {
    assert.equal(reviews, 0);
    assert.equal(s.code, 2, s.stderr);
    assert.match(s.stderr, /STEP_REVIEW_PROVIDER_UNAVAILABLE/);
    assert.equal(s.published.size, 0);
    return;
  }
  assert.equal(reviews, 1);
  if (
    [
      'missing thread',
      'wrong model',
      'wrong provider',
      'thread prefix',
      'thread suffix',
      'empty receipts',
      'bad sequence',
      'interrupted second',
      'responses cut at the end',
      'docker cut and resent',
    ].includes(kind)
  ) {
    assert.notEqual(s.code, 0);
    assert.match(s.stderr, /STEP_REVIEW_PROVIDER_EVIDENCE/);
    assert.equal(s.published.size, 0);
    return;
  }
  const record = stepRecordSchema().parse(JSON.parse(s.published.get('native-review')!['record.json']!));
  if (responses) assert.equal(existsSync(join(s.outputs.retained, 'pass.commit.json')), false);
  if (kind === 'native reviewer only') {
    assert.equal(record.sessions[0]!.provider, 'anthropic');
    assert.ok(Object.hasOwn(record.launcher, 'docker/app-server.py'));
  }
  if (kind === 'docker sessions')
    assert.deepEqual(
      record.sessions.map((s) => s.backend),
      ['docker', 'docker'],
    );
  assert.equal(record.sessions[1]!.provider, 'openai');
  assert.equal(record.sessions[1]!.sessionId, responses ? 'resp_review' : 'thread-distinct');
  if (kind === 'responses cut and resent') {
    const { responses: sent, usage } = record.sessions[1]!;
    assert.deepEqual(
      sent!.map(({ terminal }) => terminal),
      ['interrupted', 'completed'],
    );
    // What a cut request used is unknown, so the total is.
    assert.deepEqual(usage, { inputTokens: null, outputTokens: null });
    assert.equal(record.outcome, 'passed');
    return;
  }
  if (responses) {
    for (const [index, session] of record.sessions.entries()) {
      assert.equal(session.backend, 'responses');
      assert.equal(session.billing, 'api-grant');
      assert.deepEqual(session.client, route.client);
      assert.equal(session.sessionId, index === 0 ? 'resp_build' : 'resp_review');
      assert.equal(session.responses?.length, 1);
      const first = session.responses![0]!;
      const doubled = { inputTokens: first.inputTokens! * 2, outputTokens: first.outputTokens! * 2 };
      // As many answers as the session needed, and one that stopped before its end, even before any answer.
      for (const change of [
        { responses: [first, { ...first, request: 2 }], usage: doubled },
        { completed: false },
        {
          responses: [lostRequest(first), { ...first, request: 2 }],
          usage: { inputTokens: null, outputTokens: null },
        },
        // An answer that failed on the side of the provider was asked again, metered or not.
        {
          responses: [
            { ...lostRequest(first), terminal: 'failed' },
            { ...first, request: 2 },
          ],
          usage: { inputTokens: null, outputTokens: null },
        },
        {
          responses: [
            { ...first, terminal: 'failed' },
            { ...first, request: 2 },
          ],
          usage: doubled,
        },
        {
          completed: false,
          sessionId: undefined,
          responses: [],
          usage: { inputTokens: 0, outputTokens: 0 },
        },
        {
          completed: false,
          responses: [{ ...first, terminal: 'interrupted', inputTokens: null, outputTokens: null }],
          usage: { inputTokens: null, outputTokens: null },
        },
      ]) {
        const sessions = record.sessions.with(index, Object.assign({}, session, change));
        stepRecordSchema().parse({ ...record, sessions });
      }
      for (const change of [
        { role: 'scout' },
        { client: undefined },
        { usage: undefined },
        { responses: undefined },
        { costUsd: 1 },
        { backend: undefined, billing: undefined, sessionId: index ? undefined : session.sessionId },
        { billing: undefined },
        { backend: undefined },
        { sessionId: undefined },
        { sessionId: 'other' },
        { sessionId: 'resp_' },
        { sessionId: 'xresp_a' },
        { completed: false, sessionId: 'xresp_a' },
        { completed: false, sessionId: 'resp_' },
        { responses: [] },
        { responses: [first, { ...first, request: 3 }], usage: doubled },
        ...[
          [first, lostRequest({ ...first, request: 2 })],
          [
            { ...lostRequest(first), terminal: 'incomplete' },
            { ...first, request: 2 },
          ],
        ].map((sent) => ({ responses: sent, usage: { inputTokens: null, outputTokens: null } })),
        // A request that was cut has no usage: half of one is no observation.
        ...(['inputTokens', 'outputTokens'] as const).flatMap((tokens) =>
          (['interrupted', 'failed'] as const).map((terminal) => ({
            responses: [
              { ...lostRequest(first), terminal, [tokens]: first[tokens] },
              { ...first, request: 2 },
            ],
            usage: { inputTokens: null, outputTokens: null, [tokens]: doubled[tokens] },
          })),
        ),
        // Every answer of a session that ended is metered, not the last one alone.
        ...(['inputTokens', 'outputTokens'] as const).flatMap((tokens) => [
          {
            responses: [
              { ...first, [tokens]: null },
              { ...first, request: 2 },
            ],
            usage: { ...doubled, [tokens]: null },
          },
        ]),
        { responses: [{ ...first, inputTokens: 0 }], usage: { ...session.usage, inputTokens: 0 } },
        { responses: [{ ...first, outputTokens: 0 }], usage: { ...session.usage, outputTokens: 0 } },
      ]) {
        const sessions = record.sessions.with(index, Object.assign({}, session, change));
        assert.equal(
          stepRecordSchema().safeParse({ ...record, sessions }).success,
          false,
          JSON.stringify(change),
        );
      }
    }
  }
  assert.deepEqual(record.sessions[1]!.usage, { inputTokens: 8, outputTokens: 2 });
  assert.equal(record.sessions[1]!.costUsd, null);
  assert.equal(
    readFileSync(join(s.outputs.streams, 'review.acceptance.stream.jsonl'), 'utf8'),
    'native-review-fixture',
  );
  assert.equal(record.outcome, kind === 'invalid verdict' ? 'refused' : 'passed');
  assert.equal(s.code, kind === 'invalid verdict' ? 1 : 0, s.stderr);
});

// R2 (docs/design/exigences-spec.md): the criteria a Step covers, and a review that gives a status for each.
Given(
  'the step folder holds a step.json with a build, a review and the acceptance {string}',
  function (ids: string) {
    writeStep(step(this), [{ name: 'quality', model: 'claude-opus-5-5' }], undefined, [], [], ids.split(' '));
  },
);

Given('the review session gives the structured verdict:', function (verdict: string) {
  const result = JSON.parse(fixture('review-sonnet.jsonl').trimEnd().split('\n').at(-1)!) as Record<
    string,
    unknown
  >;
  const stream = fixture('review-sonnet.jsonl').trimEnd().split('\n').slice(0, -1);
  stream.push(JSON.stringify({ ...result, structured_output: JSON.parse(verdict) as unknown }));
  step(this).behaviours['review.json'].text = stream.join('\n') + '\n';
});

Then('the published record of the step {string} has the reviews:', function (name: string, expected: string) {
  const record = JSON.parse(step(this).published.get(name)!['record.json']!) as { reviews: unknown };
  assert.deepEqual(record.reviews, JSON.parse(expected));
});

Given(
  'the step folder holds a step.json with a build, a review, the check {string} and the acceptance {string}',
  function (check: string, ids: string) {
    writeStep(
      step(this),
      [{ name: 'quality', model: 'claude-opus-5-5' }],
      undefined,
      [],
      [check],
      ids.split(' '),
    );
  },
);

Then(
  'the step dependencies read the source {string} whole, of {int} bytes',
  function (path: string, size: number) {
    const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
    assert.equal(deps.readSource(path)?.length, size);
  },
);

// O.3d: the reviews by dimension, each with its rubric, and the scenario a correctness finding cites.
/** A build of the subscription, scripted: the host takes its result as it does a native one. */
const subscriptionSession = (model: CodexModel) => ({
  provider: 'openai' as const,
  backend: 'docker' as const,
  exitCode: 0,
  stopped: false,
  measure: { ...measureSession(''), completed: true, inputTokens: 4, outputTokens: 3 },
  client: { version: 'codex-cli fixture', sha256: 'd'.repeat(64) },
  receipts: [{ model, request: 1, terminal: 'completed' as const, inputTokens: 4, outputTokens: 3 }],
});

const subscriptionBuild = (model: CodexModel = ASTRA): Builder => ({
  build: async (request) => {
    request.onOutput(Buffer.from('receipt'));
    return subscriptionSession(model);
  },
});

/** Reuse the in-memory pass and the scripted subscription builder for a corrective checkout. */
export function checkoutPass(world: SandboxWorld, name: string) {
  newStepFolder(world, name);
  const state = step(world);
  return { state, run: () => start(state, '<folder>'), builder: subscriptionBuild() };
}

Given('the checkout uses a scripted Docker Build', function () {
  const s = step(this);
  const path = join(s.folder, 'step.json');
  const config = JSON.parse(readFileSync(path, 'utf8'));
  config.build = { provider: 'openai', model: ASTRA, effort: 'high', limitSeconds: 90 };
  writeFileSync(path, JSON.stringify(config));
  s.fixtureDocker = () => 'cdeust/architect-os';
  s.fixtureBuilder = subscriptionBuild();
});

Given(
  'the step folder holds a step.json with a {word} build, the reviews by dimension {string}, the checks {string} and the replay {string}',
  function (build: string, reviews: string, checks: string, replay: string) {
    const s = step(this);
    if (build === 'subscription') s.fixtureBuilder = subscriptionBuild();
    writeFileSync(
      join(s.folder, 'step.json'),
      JSON.stringify({
        build:
          build === 'subscription'
            ? { provider: 'openai', model: ASTRA, effort: 'high', limitSeconds: 90 }
            : { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 },
        ...(checks === 'none'
          ? {}
          : {
              checks: checks
                .split(' ')
                .map((name) => ({ name, command: ['npm', 'run', name], limitSeconds: 120 })),
            }),
        ...(replay === 'none'
          ? {}
          : {
              replay: {
                command: ['npx', 'cucumber-js', '--profile', 'replay'],
                limitSeconds: 60,
                maxPerReview: Number(replay.replace('cap=', '')),
              },
            }),
        reviews: reviews.split(' ').map((pair) => {
          const [name, dimension] = pair.split('=') as [string, string];
          return {
            name,
            ...(dimension === 'none' ? {} : { dimension }),
            model: 'claude-opus-5-5',
            effort: 'high',
            limitSeconds: 900,
          };
        }),
      }),
    );
    writeFileSync(join(s.folder, 'brief.md'), 'Build the thing.\n');
  },
);

Given('the review session {int} gives the structured verdict:', function (n: number, verdict: string) {
  const lines = fixture('review-sonnet.jsonl').trimEnd().split('\n');
  const result = JSON.parse(lines.at(-1)!) as Record<string, unknown>;
  behaviour(step(this), 'review.json', n).text =
    [
      ...lines.slice(0, -1),
      JSON.stringify({ ...result, structured_output: JSON.parse(verdict) as unknown }),
    ].join('\n') + '\n';
});

Given('the launcher file {string} of the step is replaced by:', function (file: string, text: string) {
  step(this).replaced.set(file, text);
});

Then(
  'the brief of the session {int} is the brief of the reviews, then the rubric {string}',
  function (n: number, dimension: string) {
    const s = step(this);
    const common = readFileSync(join(s.outputs.retained, 'review.brief.md'), 'utf8');
    const rubric = renderRubric(
      parseRubric(
        readFileSync(join(PKG, 'rubrics', `${dimension}.json`), 'utf8'),
        dimension as RubricDimension,
      ),
    );
    assert.equal(s.calls[n - 1]!.brief, `${common.trimEnd()}\n\n${rubric}`);
  },
);

Then(
  'the published record of the step {string} hashes the launcher files {string}',
  function (name: string, files: string) {
    const record = JSON.parse(step(this).published.get(name)!['record.json']!) as {
      launcher: Record<string, string>;
    };
    for (const file of files.split(' '))
      assert.equal(
        record.launcher[file],
        createHash('sha256')
          .update(readFileSync(join(PKG, file), 'utf8'))
          .digest('hex'),
        file,
      );
    assert.deepEqual(
      Object.keys(record.launcher).filter((file) => file.startsWith('rubrics/')),
      files.split(' ').sort(),
    );
  },
);

// The contract of locateSource, on its two adapters: the in-memory one of these scenarios and the real one.
Then(
  /^the (in-memory|real) locator of a worktree holding "src\/a\.ts" names "([^"]*)" as "([^"]*)"$/,
  function (adapter: string, path: string, expected: string) {
    let locate: (path: string) => string | undefined;
    if (adapter === 'in-memory') {
      locate = memoryLocator(new Map([['src/a.ts', 'export const a = 1;\n']]));
    } else {
      const root = mkdtempSync(join(tmpdir(), 'aos-locate-'));
      this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
      const proc = {
        argv: ['node', 'step.ts'],
        env: {},
        cwd: () => root,
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      } as unknown as CodeProcess;
      locate = stepDependencies(proc).locateSource;
    }
    assert.equal(locate(path) ?? 'undefined', expected);
  },
);

Then('the step dependencies locate {string} as {string}', function (path: string, expected: string) {
  const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
  assert.equal(deps.locateSource(path) ?? 'undefined', expected);
});

Then(
  'the step dependencies locate {string} as {string} where the disk does not tell the case, else as undefined',
  function (path: string, expected: string) {
    const { deps } = stored<{ deps: StepDependencies }>(this, 'stepDeps');
    const worktree = stored<string>(this, 'worktree');
    assert.equal(
      deps.locateSource(path) ?? 'undefined',
      existsSync(join(worktree, path)) ? expected : 'undefined',
    );
  },
);

Then('the step summary gives the review {string} no dimension', function (name: string) {
  assert.equal(Object.hasOwn(JSON.parse(step(this).stdout).reviews[name], 'dimension'), false);
});

Given('the worktree of the step cannot name the file {string}', function (path: string) {
  step(this).unlocated.add(path);
});

Then(
  'the published record of the step {string} hashes the launcher file {string}',
  function (name: string, file: string) {
    const record = JSON.parse(step(this).published.get(name)!['record.json']!) as {
      launcher: Record<string, string>;
    };
    assert.ok(Object.hasOwn(record.launcher, file), file);
  },
);

Then('at most {int} checks ran at the same time', function (count: number) {
  assert.equal(step(this).checks.maxRunning, count);
});

Then(
  'the published record of the step {string} lists {int} reviews, of which {string} is the verdict of {int}',
  function (name: string, total: number, verdict: string, count: number) {
    const { reviews } = JSON.parse(step(this).published.get(name)!['record.json']!) as {
      reviews: { verdict: string }[];
    };
    assert.equal(reviews.length, total);
    assert.equal(reviews.filter((review) => review.verdict === verdict).length, count);
  },
);

// The fresh inputs (docs/design/orchestration-fable-5-2.md, §4): the policy of the step, the output of the fresh
// session, and what the host staged and played.

Given(
  'the step folder holds a step.json with a build, the checks {string}, {int} fresh inputs on with a validator and the reviews {string}',
  function (checks: string, count: number, reviews: string) {
    writeStep(
      step(this),
      reviews === '' ? [] : rows(reviews),
      undefined,
      [],
      checks === '' ? [] : checks.split(' '),
      undefined,
      { enabled: true, count, validate: true },
    );
  },
);

Given(
  'the step folder holds a step.json with a build, the checks {string}, {int} fresh inputs {word} and the reviews {string}',
  function (checks: string, count: number, state: string, reviews: string) {
    assert.ok(state === 'on' || state === 'off', `fresh inputs are on or off, not ${state}`);
    writeStep(
      step(this),
      reviews === '' ? [] : rows(reviews),
      undefined,
      [],
      checks === '' ? [] : checks.split(' '),
      undefined,
      { enabled: state === 'on', count },
    );
  },
);

/** The stream of a fresh session that ends with `structured_output`. */
const freshStream = (output: unknown): string =>
  [
    {
      type: 'assistant',
      message: { id: 'msg_f1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } },
    },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 3,
      duration_ms: 7000,
      total_cost_usd: 0.5,
      result: 'Inputs given.',
      permission_denials: [],
      usage: {
        input_tokens: 2,
        output_tokens: 100,
        cache_read_input_tokens: 500,
        cache_creation_input_tokens: 10,
      },
      modelUsage: { 'claude-opus-5-5': { costUSD: 0.5 } },
      structured_output: output,
    },
  ]
    .map((event) => JSON.stringify(event))
    .join('\n')
    .concat('\n');

/** One input on `target`, its step 2 with the text `text`. */
const freshInput = (target: string, text: string) => ({
  target,
  input: {
    title: `an input on ${target}`,
    steps: [
      { keyword: 'Given', text: 'a step folder' },
      { keyword: 'When', text },
      { keyword: 'Then', text: 'the step exits with 2' },
    ],
  },
  expected: 'the brief says that the step refuses it',
});

Given('the fresh session invents one input on each of the targets {string}', function (targets: string) {
  const s = step(this);
  s.behaviours['fresh.json'].text = freshStream({
    inputs: targets.split(' ').map((target) => freshInput(target, 'I run the step with the arguments ""')),
    open: ['a symbolic link cannot be written with the existing steps'],
  });
});

Given(
  'the fresh session invents one input on {string} whose step 2 is: {}',
  function (target: string, text: string) {
    step(this).behaviours['fresh.json'].text = freshStream({ inputs: [freshInput(target, text)], open: [] });
  },
);

Given('the fresh session gives the structured output:', function (output: string) {
  step(this).behaviours['fresh.json'].text = freshStream(JSON.parse(output));
});

Given('the fresh session gives no structured output', function () {
  step(this).behaviours['fresh.json'].text = freshStream(undefined);
});

Given('the fresh session exits with {int}', function (code: number) {
  step(this).behaviours['fresh.json'].nativeExit = code;
});

Given('the fresh session is stopped by its limit', function () {
  step(this).behaviours['fresh.json'].stopped = true;
});

Given('the fresh session fails with the plain error {string}', function (message: string) {
  step(this).behaviours['fresh.json'].failure = new Error(message);
});

Given('the worktree of the step holds the files {string}', function (paths: string) {
  for (const path of paths.split(' ')) step(this).source.set(path, `// ${path}\n`);
});

Then('the checks staged {string} when each started', function (staged: string) {
  assert.deepEqual(
    step(this).staged.map((paths) => paths.join(',')),
    staged.split(' '),
  );
});

Then('the stage of the fresh inputs holds nothing', function () {
  assert.equal(step(this).stage.files.size, 0);
});

Then(
  'the check {int} was started with the runner and the staged file {string}',
  function (n: number, file: string) {
    assert.deepEqual(step(this).checkCalls[n - 1], {
      command: ['npx', 'cucumber-js', '--profile', 'replay', `/the/run/tmp/fresh/demo/${file}`],
      limitSeconds: 600,
      inputs: '/the/run/tmp/fresh/demo',
    });
  },
);

Then(
  'the staged file {string} parsed by the check {int} has the step 2 text: {}',
  function (file: string, n: number, text: string) {
    const s = step(this);
    // The file the check read is the one the host retained: it was staged as written.
    const retained = readFileSync(
      join(s.outputs.retained, `fresh.${file.replace('.feature', '')}.feature`),
      'utf8',
    );
    assert.equal(s.staged[n - 1]?.includes(`/the/run/tmp/fresh/demo/${file}`), true);
    const lines = retained.split('\n');
    assert.equal(lines.filter((line) => /^\s*(Given|When|Then|And|But) /.test(line)).length, 3);
    assert.equal(
      lines.filter((line) => /^\s*(Feature|Scenario|Rule|Background|Examples):/.test(line)).length,
      2,
    );
    assert.equal(lines[4], `    When ${text}`);
  },
);

Then(
  'the session {int} got the arguments {string} and then the committed schema of the fresh inputs',
  function (n: number, args: string) {
    const argv = step(this).calls[n - 1]?.argv ?? [];
    assert.deepEqual(argv.slice(0, -1), args.split(' '));
    const schema = JSON.parse(argv.at(-1) as string) as Record<string, unknown>;
    assert.deepEqual(
      schema,
      JSON.parse(readFileSync(join(PKG, 'prompts', 'fresh-inputs.schema.json'), 'utf8')),
    );
    assert.equal(schema['$schema'], 'http://json-schema.org/draft-07/schema#');
  },
);

Then('the stage of the fresh inputs was never written', function () {
  assert.equal(step(this).stageWrites, 0);
});

Then('the stage of the fresh inputs was written once and removed once', function () {
  assert.deepEqual([step(this).stageWrites, step(this).stageRemovals], [1, 1]);
});

Given('the build session {word} the worktree file {string}', function (change: string, path: string) {
  assert.ok(change === 'rewrites' || change === 'removes', `no change named ${change}`);
  step(this).sourceChanges.push({
    path,
    text: change === 'rewrites' ? 'export default { strict: false };\n' : undefined,
  });
});

Given('the worktree of the step has no file {string}', function (path: string) {
  step(this).source.delete(path);
});

Then('the check {int} was started with no inputs folder', function (n: number) {
  assert.equal(step(this).checkCalls[n - 1]?.inputs, undefined);
  assert.equal(Object.hasOwn(step(this).checkCalls[n - 1]!, 'inputs'), false);
});

/** Prepares a real temporary worktree holding the default runner files and wires the production `readRunnerFile`. */
function useRealRunnerWorktree(world: SandboxWorld): string {
  const s = step(world);
  const worktree = mkdtempSync(join(tmpdir(), 'aos-runner-wt-'));
  world.cleanups.push(() => rmSync(worktree, { recursive: true, force: true }));
  mkdirSync(join(worktree, 'features', 'support'), { recursive: true });
  writeFileSync(join(worktree, 'cucumber.mjs'), 'export default { strict: true };\n');
  writeFileSync(join(worktree, 'features', 'support', 'world.ts'), 'export class World {}\n');
  const proc = {
    argv: ['node', 'step.ts', s.folder],
    env: {},
    cwd: () => worktree,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  } as unknown as CodeProcess;
  s.realRunnerReader = stepDependencies(proc).readRunnerFile;
  world.state['runnerWorktree'] = worktree;
  return worktree;
}

Given('the worktree of the step on disk holds the runner files', function () {
  useRealRunnerWorktree(this);
});

Given(
  'the worktree of the step on disk has the runner file {string} as an intra-worktree symlink',
  function (file: string) {
    const worktree = useRealRunnerWorktree(this);
    mkdirSync(join(worktree, 'evil'), { recursive: true });
    const text = readFileSync(join(worktree, file), 'utf8');
    writeFileSync(join(worktree, 'evil', file), text);
    rmSync(join(worktree, file));
    symlinkSync(join('evil', file), join(worktree, file));
  },
);

Given(
  'the build session replaces the runner file {string} on disk with an intra-worktree symlink to identical bytes',
  function (file: string) {
    const worktree = stored<string>(this, 'runnerWorktree');
    step(this).onBuild.push(() => {
      mkdirSync(join(worktree, 'evil'), { recursive: true });
      const text = readFileSync(join(worktree, file), 'utf8');
      writeFileSync(join(worktree, 'evil', file), text);
      rmSync(join(worktree, file));
      symlinkSync(join('evil', file), join(worktree, file));
    });
  },
);

// The departures a build declares (src/build-claims.ts): a report that carries a claims block, and what the record keeps.
Given('the build session reports:', function (report: string) {
  const stream = fixture('session.jsonl').trimEnd().split('\n');
  const result = JSON.parse(stream.pop()!) as Record<string, unknown>;
  stream.push(JSON.stringify({ ...result, result: report }));
  step(this).behaviours['code.json'].text = stream.join('\n') + '\n';
});

const publishedRecord = (s: Step, name: string) =>
  JSON.parse(s.published.get(name)!['record.json']!) as Record<string, unknown>;

Then('the published record of the step {string} has the claims:', function (name: string, expected: string) {
  assert.deepEqual(publishedRecord(step(this), name)['claims'], JSON.parse(expected));
});

Then('the published record of the step {string} has no claims', function (name: string) {
  assert.equal(Object.hasOwn(publishedRecord(step(this), name), 'claims'), false);
});

Then(
  'the published record of the step {string} gives the claims {string}, each with the sha256 of its line in the review brief',
  function (name: string, ids: string) {
    const s = step(this);
    const lines = readFileSync(stepFile(s, 'review.brief.md'), 'utf8')
      .split('\n```json\n')[1]!
      .split('\n```\n')[0]!
      .split('\n');
    assert.deepEqual(publishedRecord(s, name)['claims'], {
      valid: true,
      given: ids.split(' ').map((id, index) => ({
        id,
        sha256: createHash('sha256').update(lines[index]!).digest('hex'),
      })),
    });
  },
);

Then(
  'the published record of the step {string} gives the claims {string} with no review',
  function (name: string, ids: string) {
    const record = publishedRecord(step(this), name) as { claims: { given: { id: string }[] }; reviews: [] };
    assert.deepEqual(
      record.claims.given.map(({ id }) => id),
      ids.split(' '),
    );
    assert.deepEqual(record.reviews, []);
  },
);

// --- what the host refuses to keep, and keeps anyway in its streams ---------------------------------------------

/** A text described by a scenario, composed at run time: the committed tree holds no credential shape. */
function composed(description: string): string {
  const shapes: Record<string, () => string> = {
    'an Anthropic API key': () => `${['sk', 'ant', 'api03'].join('-')}-${'K'.repeat(24)}`,
    'an OAuth token of Anthropic': () => `${['sk', 'ant', 'oat01'].join('-')}-${'T'.repeat(24)}`,
    'a GitHub token': () => `${['gh', 'p'].join('')}_${'g'.repeat(36)}`,
    // JSON.stringify writes U+0001 as an escape: in the text of a step.json, the key is cut by six visible characters.
    // U+202E reverses what follows it; U+FE0F renders as nothing; the backtick would close a fence.
    'a text that reverses the display and holds a backtick': () =>
      `wrong${String.fromCharCode(0x202e, 0xfe0f)} \`x\``,
    'an Anthropic API key cut by a control character': () =>
      `${['sk', 'ant', 'a'].join('-')}${String.fromCharCode(1)}pi03-${'K'.repeat(24)}`,
  };
  const shape = shapes[description];
  if (shape !== undefined) return shape();
  const bytes = /^(\d+) bytes of "(.)"$/.exec(description);
  assert.ok(bytes, `unknown composed text: ${description}`);
  return (bytes[2] as string).repeat(Number(bytes[1]));
}

/** The lines of a fixture of a session, with its structured output or result changed by `change`. */
function changedFixture(name: string, change: (result: Record<string, any>) => void): string {
  return fixture(name)
    .split('\n')
    .map((line) => {
      if (!line.includes('"type":"result"')) return line;
      const result = JSON.parse(line) as Record<string, any>;
      change(result);
      return JSON.stringify(result);
    })
    .join('\n');
}

Given('the step folder holds the file {string} holding {}', function (name: string, description: string) {
  writeFileSync(join(step(this).folder, name), `Text of the step. ${composed(description)}\n`);
});

Given('the step folder holds a step.json whose build model holds {}', function (description: string) {
  writeFileSync(
    join(step(this).folder, 'step.json'),
    JSON.stringify({ build: { model: composed(description), effort: 'medium', limitSeconds: 2400 } }),
  );
  writeFileSync(join(step(this).folder, 'brief.md'), 'Build the thing.\n');
});

Given(
  'the build session writes the fixture {string} with its report replaced by {}',
  function (name: string, description: string) {
    step(this).behaviours['code.json'].text = changedFixture(name, (result) => {
      result['result'] = composed(description);
    });
  },
);

Given(
  'the scout session {int} writes the fixture {string} with the note of its first fact replaced by {}',
  function (n: number, name: string, description: string) {
    behaviour(step(this), 'scout.json', n).text = changedFixture(name, (result) => {
      result['structured_output'].facts[0].note = composed(description);
    });
  },
);

Given(
  'the review session {int} writes the fixture {string} with the reason of its first finding replaced by {}',
  function (n: number, name: string, description: string) {
    behaviour(step(this), 'review.json', n).text = changedFixture(name, (result) => {
      result['structured_output'].findings[0].reason = composed(description);
    });
  },
);

Given('the check {int} prints, composed at run time, {}', function (n: number, description: string) {
  checkBehaviour(step(this), n).output = `npm test\n${composed(description)}\n`;
});

Then('the step stderr does not hold {}', function (description: string) {
  assert.ok(!step(this).stderr.includes(composed(description)), 'the stderr quotes the value');
});

Then('nothing was published under steps\\/', function () {
  assert.equal(step(this).published.size, 0);
});

Then('the stream file {string} holds {}', function (name: string, description: string) {
  const text = readFileSync(join(step(this).outputs.streams, name), 'utf8');
  assert.ok(text.includes(composed(description)), `${name} does not hold the refused text`);
});

Then('the step file {string} holds {} and nothing else', function (name: string, description: string) {
  assert.ok(readFileSync(stepFile(step(this), name), 'utf8') === composed(description), `${name} is cut`);
});

Then('no stream file of the step ends in .refused', function () {
  const s = step(this);
  const files = existsSync(s.outputs.streams) ? readdirSync(s.outputs.streams) : [];
  assert.deepEqual(
    files.filter((file) => file.endsWith('.refused')),
    [],
  );
});

Given('the retained folder of the step already holds the file {string}', function (file: string) {
  const s = step(this);
  s.retainedBefore = [...(s.retainedBefore ?? []), file];
});

Then('the step stderr contains {string}', function (text: string) {
  assert.ok(step(this).stderr.includes(text), step(this).stderr);
});

Given('the Step binds its acceptance criterion to the second of two checks', function () {
  const s = step(this);
  writeStep(s, [], undefined, [], ['types', 'lint'], ['AC-001']);
  const path = join(s.folder, 'step.json');
  const config = JSON.parse(readFileSync(path, 'utf8'));
  config.acceptanceChecks = [{ id: 'AC-001', check: 'lint' }];
  writeFileSync(path, JSON.stringify(config));
  s.repository.files.set('src.ts', 'candidate');
  this.state['boundTree'] = s.repository.snapshot().tree;
});
When('the candidate changes during the bound check', function () {
  step(this).repository.files.set('src.ts', 'other bytes');
});
Given('the candidate will change when the host publishes its report', function () {
  step(this).drift = 'during';
});
Given('the candidate changes after the checks before publication', function () {
  step(this).drift = 'before';
});
Then('the bound Step records the checked tree', function () {
  assert.match(step(this).published.get('demo')!['report.md']!, /AC-001.*requires.*lint/);
  const record = step(this).published.get('demo')!['record.json']!;
  assert.equal(JSON.parse(record).checked_tree, this.state['boundTree']);
});
