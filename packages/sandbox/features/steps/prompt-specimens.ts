import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { findCredential } from '../../src/credential-shapes.js';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { ClaudeBuilder, type StepSession } from '../../src/builder.js';
import type { CheckReport } from '../../src/step-checks.js';
import { InMemorySpecimenWorkspace } from '../../src/in-memory.js';
import { requireSpecimenAdmission, requireStepAdmission } from '../../src/step-admission.js';
import { ReviewVerdictSchema } from '../../src/review-verdict.js';
import { factsSchema } from '../../src/scout-facts.js';
import { reviewBrief, sourceReader } from '../../src/step-tool.js';
import { renderFreshRequest } from '../../src/fresh-inputs.js';
import {
  CI_SESSION_OPTIONS,
  bindingOf,
  checkSpecimens,
  claudeCodePinOf,
  launcherFilesOf,
  expectedOutcome,
  gitSpecimenWorkspace,
  isHeld,
  observe,
  parseResults,
  ciDeniedTools,
  evidenceRefusal,
  recordFromEvidence,
  rewriteHostPaths,
  writeCiReviewInput,
  runSpecimens,
  specimenDependencies,
  specimensFileSchema,
  stateOf,
  type Binding,
  type Outcome,
  type ResultsFile,
  type Specimen,
  type SpecimenDependencies,
  type SpecimenRecord,
  type SpecimenWorkspace,
  type SpecimensFile,
} from '../../src/specimen-tool.js';
import { resolveWorktree } from '../../src/worktree.js';
import { gitInFixture } from '../git-fixture.js';
import { Given, PKG, ROOT, Then, When, stored, type SandboxWorld } from './helpers.js';
import {
  DATE,
  PIN,
  READ_CITED,
  READ_CITED_TEXT,
  SCOUT_FILE,
  bind,
  ciAnswer,
  evidenceFor,
  finding,
  freshOutput,
  guardLine,
  heldSpecimens,
  lines,
  repositoryFilesOfSpecimens,
  scoutFactsText,
  servedBy as servedByModels,
  stream,
  verdict,
  type HeldSpecimens,
} from './specimen-fixture.js';
import { withInput } from '../../src/child-input.js';

const FOLDER = join(PKG, 'specimens');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const committed = (file: string) => readFileSync(join(FOLDER, file), 'utf8');
const launcher = (file: string) => readFileSync(join(PKG, file), 'utf8');
const specimensText = () => committed('specimens.json');
const committedResults = () => committed('results.jsonl');
const committedEvidence = (file: string) =>
  existsSync(join(FOLDER, 'evidence', file)) ? committed(join('evidence', file)) : undefined;

/**
 * The ledger a scenario checks unless it names the committed one: each committed specimen held three times on its
 * current binding for each of its models, its evidence written field by field (`specimen-fixture.ts`), never read from
 * the committed `results.jsonl` nor `evidence/`. A line the repository commits for any binding (a failed experiment, a
 * withdrawn binding) changes the outcome of no scenario but the two that read the committed ledger (journal, §228).
 */
let fixtureLedger: HeldSpecimens | undefined;
const ledger = () => (fixtureLedger ??= heldSpecimens());
const ledgerResults = () => ledger().files.get('results.jsonl')!;
const ledgerEvidence = (file: string) => ledger().files.get(`evidence/${file}`);

/**
 * A results text as an object a scenario edits: by default the ledger of the fixture; the committed file for the
 * broken copies of the descriptive file, whose edits touch its first record or append one, so that a line the
 * repository appends changes none of them.
 */
const resultsObject = (text: string = ledgerResults()): Record<string, any> => {
  const [header, ...records] = text
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  return { description: header.description, records };
};
const parsedSpecimens = (): SpecimensFile => specimensFileSchema().parse(JSON.parse(specimensText()));
const committedSpecimen = (id: string): Specimen => parsedSpecimens().specimens.find((s) => s.id === id)!;
const inputsOf = (specimen: Specimen, read: (file: string) => string = committed) => ({
  brief: read(specimen.brief),
  patch: specimen.patch === undefined ? undefined : read(specimen.patch),
});
/** The files of a worktree, by relative path, sorted; walked here, not by the code. */
function treeFiles(root: string, dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? treeFiles(root, join(dir, entry.name))
        : [join(dir, entry.name).slice(root.length + 1)],
    )
    .sort();
}

/** The JSON copy of a committed file, to change before parsing. */
const copy = (text: string): Record<string, any> => JSON.parse(text);

// ---------------------------------------------------------------------------------------------------------------
// The command, over files the scenario controls and a scripted session.

interface Scripted {
  files: Map<string, string | undefined>;
  launcherOverride: Map<string, string | undefined>;
  builderLaunchers: Readonly<Record<string, string>>[];
  sessionLaunchers: Readonly<Record<string, string>>[];
  /** The checks the host played under the checker profile: their root, launcher, command, limit. */
  checks: {
    root: string;
    launcher: Readonly<Record<string, string>>;
    command: readonly string[];
    limit: number;
  }[];
  /** The exit code each scripted check returns, by its first argument after the program; 0 by default. */
  checkExits: Record<string, number>;
  pin?: string;
  clock: number;
  noRun?: boolean;
  hostPaths: { root: string; home: string };
  /** What the scripted checks returned, as the Step reports them: name, command, exit, duration 0. */
  reports: CheckReport[];
  /** The evidence kept by the host, by `<run>/<name>`. */
  evidence: Map<string, string>;
  evidenceFails?: boolean;
  written: string[];
  opened: { id: string; base: string; patch: string | undefined; root: string; disposed: boolean }[];
  /** The receipt the specimen admission reads, `undefined` when there is none. */
  admission?: unknown;
  /** Files the scripted session writes into its workspace, as a build would. */
  builds: Record<string, string>;
  sessions: { root: string; tool: string; argv: readonly string[]; brief: string; limit: number }[];
  /** The working directories the host prepared for a CI review: root, change, steering files. */
  ciInputs: { root: string; patch: string; steering: Readonly<Record<string, string>> }[];
  session?: string | 'fails';
  workspaceFails?: boolean;
  workspaceFiles: Record<string, string>;
  /** The scenario checks the committed results.jsonl and evidence/, not the ledger of the fixture. */
  committedLedger?: boolean;
  /** The scenario's results are the ledger of the fixture with lines appended: its evidence stays readable. */
  extendsLedger?: boolean;
  stdout: string;
  stderr: string;
  code?: number;
}

function scripted(world: SandboxWorld): Scripted {
  const existing = world.state['specimens'] as Scripted | undefined;
  if (existing) return existing;
  const fresh: Scripted = {
    files: new Map(),
    launcherOverride: new Map(),
    builderLaunchers: [],
    sessionLaunchers: [],
    checks: [],
    checkExits: {},
    reports: [],
    clock: 0,
    hostPaths: { root: '/srv/aos-root', home: '/home/maintainer' },
    evidence: new Map(),
    written: [],
    opened: [],
    sessions: [],
    ciInputs: [],
    workspaceFiles: {},
    builds: {},
    stdout: '',
    stderr: '',
  };
  world.state['specimens'] = fresh;
  return fresh;
}

const sink = (append: (text: string) => void) =>
  new Writable({
    write(chunk: Buffer, _encoding, done) {
      append(chunk.toString());
      done();
    },
  });

const fileOf = (s: Scripted, name: string, fallback: () => string) => {
  if (!s.files.has(name)) return fallback();
  const text = s.files.get(name);
  if (text === undefined) throw new Error(`absent: ${name}`);
  return text;
};

/** A session of the tool, scripted: it records its call, writes the files of a build, then its stream. */
function scriptedSession(s: Scripted, root: string): StepSession {
  return async (tool, argv, brief, limit, onOutput) => {
    s.sessions.push({ root, tool, argv, brief, limit });
    if (s.session === 'fails') throw new Error('ISOLATION_UNAVAILABLE');
    for (const [file, text] of Object.entries(s.builds)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    onOutput(Buffer.from(s.session ?? ''));
    return { exitCode: 0, stopped: false };
  };
}

function dependencies(world: SandboxWorld, s: Scripted, args: readonly string[]): SpecimenDependencies {
  const workspace: SpecimenWorkspace = {
    open(id, base, patch) {
      if (s.workspaceFails) throw new Error('no workspace');
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-specimen-step-')));
      world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
      for (const [file, text] of Object.entries(s.workspaceFiles)) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), text);
      }
      const entry = { id, base, patch, root, disposed: false };
      s.opened.push(entry);
      const before = treeFiles(root);
      return {
        root,
        commit: 'c'.repeat(40),
        changes: () => treeFiles(root).filter((file) => !before.includes(file)),
        dispose: () => {
          entry.disposed = true;
        },
      };
    },
  };
  return {
    arguments: args,
    readSpecimens: () => fileOf(s, 'specimens.json', specimensText),
    readResults: () => fileOf(s, 'results.jsonl', s.committedLedger ? committedResults : ledgerResults),
    writeResults: (text) => void s.written.push(text),
    run: () => {
      if (s.noRun) throw new Error('RUNTIME_ENTRY_REQUIRED');
      return 'rScene1';
    },
    hostPaths: () => s.hostPaths,
    writeEvidence: (file, text) => {
      if (s.evidenceFails) throw new Error('EEXIST');
      s.evidence.set(file, text);
    },
    // The evidence the scenario wrote, else the one of its ledger: the committed one, read as CI reads it from the tree,
    // where the scenario checks the committed ledger; the fixture's, where its results are the fixture's, extended or
    // not; none where the scenario wrote results of its own.
    readEvidence: (file) => {
      const written = s.evidence.get(file);
      if (written !== undefined) return written;
      if (s.committedLedger) return committedEvidence(file);
      return !s.files.has('results.jsonl') || s.extendsLedger ? ledgerEvidence(file) : undefined;
    },
    readInput: (file) => fileOf(s, file, () => committed(file)),
    readLauncher: (file) => {
      if (!s.launcherOverride.has(file)) return launcher(file);
      const text = s.launcherOverride.get(file);
      if (text === undefined) throw new Error(`absent: ${file}`);
      return text;
    },
    workspace,
    claudeCodePin: () => {
      if (s.pin === '') throw new Error('absent');
      return s.pin ?? PIN();
    },
    session: (root, launcher) => {
      s.sessionLaunchers.push(launcher);
      return scriptedSession(s, root);
    },
    check: (root, launcher) => async (command, limit) => {
      s.checks.push({ root, launcher, command, limit });
      const exitCode = s.checkExits[command.join(' ')] ?? 0;
      return { exitCode, stopped: false, cut: false, output: `played ${command[0]}` };
    },
    admitSpecimen: (subject) => requireSpecimenAdmission(s.admission, subject),
    builder: (root, launcher) => {
      s.builderLaunchers.push(launcher);
      return new ClaudeBuilder(scriptedSession(s, root));
    },
    ciReviewInput: (root, patch, steering) => void s.ciInputs.push({ root, patch, steering }),
    readSource: sourceReader,
    // Two seconds between two readings: a check lasts 2 s.
    now: () => (s.clock += 2000),
    date: () => new Date(DATE),
    stdout: sink((text) => (s.stdout += text)),
    stderr: sink((text) => (s.stderr += text)),
  };
}

async function runCommand(world: SandboxWorld, line: string): Promise<void> {
  const s = scripted(world);
  const args = line.trim() === '' ? [] : line.trim().split(/\s+/);
  s.code = await runSpecimens(dependencies(world, s, args));
}

/** The lines `<word> id model (detail)` of a check, parsed. */
const printed = (s: Scripted) =>
  s.stdout
    .trim()
    .split('\n')
    .map((text) => /^(\S+) (\S+) (\S+) \((.*)\)$/.exec(text)!)
    .map((m) => ({ state: m[1]!, specimen: m[2]!, model: m[3]!, detail: m[4]! }));

/** The lines `state id model (detail)` of a check: its lines `other-bindings` and `evidence-absent` left out. */
const reported = (s: Scripted) =>
  printed(s).filter(({ state }) => state !== 'other-bindings' && state !== 'evidence-absent');

/** The lines `other-bindings id model (count: runs)` of a check, as `id model detail`. */
const otherBindings = (s: Scripted) =>
  printed(s)
    .filter(({ state }) => state === 'other-bindings')
    .map(({ specimen, model, detail }) => [specimen, model, detail]);

// ---------------------------------------------------------------------------------------------------------------
// The committed files.

When('I load the committed specimens and results', function () {
  this.state['loaded'] = {
    specimens: parsedSpecimens(),
    results: parseResults(committedResults()),
  };
});

Then('every tool file of the launcher has a specimen', function () {
  const { specimens } = stored<{ specimens: SpecimensFile }>(this, 'loaded');
  const tools = readdirSync(PKG)
    .filter((file) => file.endsWith('.json') && file !== 'package.json' && file !== 'tsconfig.json')
    .filter((file) => 'launcherPromptFile' in copy(launcher(file)));
  // Every tool a Step admits has its specimen; reflect.json and spec.json (Spec planning, before Plan) run outside a
  // Step, under no admission receipt.
  assert.deepEqual(tools.sort(), [
    'ci-review.json',
    'code.json',
    'fresh.json',
    'reflect.json',
    'review.json',
    'scout.json',
    'spec.json',
  ]);
  for (const tool of ['ci-review.json', 'code.json', 'fresh.json', 'review.json', 'scout.json'])
    assert.ok(
      specimens.specimens.some((specimen) => specimen.tool === tool),
      `${tool} has no specimen`,
    );
});

When('I check the committed specimens against the committed ledger', async function () {
  scripted(this).committedLedger = true;
  await runCommand(this, 'check');
});

Then('the check lists the lines of other bindings exactly:', function (table: { raw(): string[][] }) {
  assert.deepEqual(otherBindings(scripted(this)), table.raw());
});

Then('the check lists no line of another binding', function () {
  assert.deepEqual(otherBindings(scripted(this)), []);
});

Then(
  'the check exits with {int} and reports exactly:',
  function (code: number, table: { raw(): string[][] }) {
    const s = scripted(this);
    assert.equal(s.code, code, s.stderr);
    assert.deepEqual(
      reported(s).map(({ state, specimen, model }) => [state, specimen, model]),
      table.raw(),
    );
  },
);

When(
  'I check the committed specimens against a launcher whose fresh inputs schema bounds the inputs at 15',
  async function () {
    const schema = JSON.parse(launcher('prompts/fresh-inputs.schema.json'));
    schema.properties.inputs.maxItems = 15;
    scripted(this).launcherOverride.set('prompts/fresh-inputs.schema.json', JSON.stringify(schema, null, 2));
    await runCommand(this, 'check');
  },
);

When(
  'I check the committed specimens against a launcher whose fresh inputs schema has one more space',
  async function () {
    scripted(this).launcherOverride.set(
      'prompts/fresh-inputs.schema.json',
      launcher('prompts/fresh-inputs.schema.json') + ' ',
    );
    await runCommand(this, 'check');
  },
);

When(
  'I check the committed specimens against a launcher whose {string} has one more byte',
  async function (file: string) {
    scripted(this).launcherOverride.set(file, launcher(file) + ' ');
    await runCommand(this, 'check');
  },
);

Then(
  'the check exits with {int} and reports {string} for {string} with {string}',
  function (code: number, state: string, specimen: string, detail: string) {
    const s = scripted(this);
    assert.equal(s.code, code, s.stderr);
    const entry = reported(s).find((line) => line.specimen === specimen)!;
    assert.deepEqual([entry.state, entry.detail], [state, detail]);
    this.state['changedSpecimen'] = specimen;
  },
);

Then('the check reports {string} for the other specimens', function (state: string) {
  const changed = stored<string>(this, 'changedSpecimen');
  const others = reported(scripted(this)).filter(({ specimen }) => specimen !== changed);
  assert.equal(others.length, parsedSpecimens().specimens.length - 1);
  for (const other of others)
    assert.equal(other.state, RETIRED.includes(other.specimen) ? 'retired' : state, other.specimen);
});

const CHANGES: Record<string, (s: Scripted) => void> = {
  'another limit for the review': (s) => editSpecimens(s, (f) => (f['specimens'][0]['limitSeconds'] = 901)),
  'another threshold for the scout': (s) =>
    editSpecimens(s, (f) => (f['specimens'][1]['threshold'] = { replays: 4 })),
  'another pin of Claude Code': (s) => (s.pin = '@anthropic-ai/claude-agent-sdk@0.0.1 sha512-x'),
  'one more byte in the builder profile': (s) =>
    s.launcherOverride.set('profiles/builder.json', launcher('profiles/builder.json') + ' '),
  'one more byte in the checker profile': (s) =>
    s.launcherOverride.set('profiles/checker.json', launcher('profiles/checker.json') + ' '),
  'one more byte in the review brief': (s) =>
    s.files.set('review-anchor/brief.md', committed('review-anchor/brief.md') + ' '),
  'one more byte in the review change': (s) =>
    s.files.set('review-anchor/change.patch', committed('review-anchor/change.patch') + ' '),
  'another effort for the review': (s) => editSpecimens(s, (f) => (f['specimens'][0]['effort'] = 'max')),
  'another base for the scout': (s) => editSpecimens(s, (f) => (f['specimens'][1]['base'] = 'f'.repeat(40))),
  'the second defect of the review left out': (s) =>
    editSpecimens(s, (f) => f['specimens'][0]['expected']['defects'].pop()),
  'the review expected to accept': (s) =>
    editSpecimens(s, (f) => (f['specimens'][0]['expected']['verdict'] = 'accept')),
  'another quote for the first scout fact': (s) =>
    editSpecimens(s, (f) => (f['specimens'][1]['expected']['facts'][0]['quote'] = '.git')),
  'another text for the build file': (s) =>
    editSpecimens(s, (f) => (f['specimens'][2]['expected']['files'][0]['contains'] = 'clamp')),
};

function editSpecimens(s: Scripted, edit: (file: Record<string, any>) => unknown): void {
  const file = copy(specimensText());
  edit(file);
  s.files.set('specimens.json', JSON.stringify(file));
}

When(/^I check the committed specimens with (.+)$/, async function (this: SandboxWorld, change: string) {
  CHANGES[change]!(scripted(this));
  await runCommand(this, 'check');
});

// ---------------------------------------------------------------------------------------------------------------
// The specimens file.

const review = (f: Record<string, any>) => f['specimens'][0];
const fresh = (f: Record<string, any>) => f['specimens'][3];
const SPECIMEN_EDITS: Record<string, (f: Record<string, any>) => unknown> = {
  'a limit of 1 second': (f) => (review(f)['limitSeconds'] = 1),
  'an effort of low': (f) => (review(f)['effort'] = 'low'),
  'an effort of xhigh': (f) => (review(f)['effort'] = 'xhigh'),
  'an effort of max': (f) => (review(f)['effort'] = 'max'),
  'a limit of 36000 seconds': (f) => (review(f)['limitSeconds'] = 36_000),
  '200 replays': (f) => (review(f)['threshold'] = { replays: 200 }),
  'a build command of 6000 seconds': (f) =>
    (f['specimens'][2]['expected']['commands'][0]['limitSeconds'] = 6000),
  'a build command of 100 arguments': (f) =>
    (f['specimens'][2]['expected']['commands'][0]['command'] = Array.from({ length: 100 }, () => 'true')),
  '1 replay': (f) => (review(f)['threshold'] = { replays: 1 }),
  'no acceptance and no criteria': (f) => {
    delete review(f)['acceptance'];
    delete review(f)['expected']['criteria'];
  },
  'two criteria': (f) => {
    review(f)['acceptance'] = ['AC-1', 'AC-2'];
    review(f)['expected']['criteria'] = [
      { id: 'AC-1', status: 'unmet' },
      { id: 'AC-2', status: 'met' },
    ];
  },
  'a check before the review': (f) =>
    (review(f)['checks'] = [{ name: 'types', command: ['npm', 'run', 'typecheck'], limitSeconds: 60 }]),
  'no command for the build': (f) => delete f['specimens'][2]['expected']['commands'],
  'no unchanged predicate for the build': (f) => delete f['specimens'][2]['expected']['unchanged'],
  'a defect on the single line 7': (f) => (review(f)['expected']['defects'][0]['lines'] = [7, 7]),
  'an id of 48 characters': (f) => (review(f)['id'] = 'r' + 'e'.repeat(47)),
  'no change for the review': (f) => delete review(f)['patch'],
  'a predicate numbered 999': (f) => (review(f)['expected']['defects'][0]['id'] = 'D999'),
  'a model of 64 characters': (f) => (review(f)['models'] = ['c' + '5'.repeat(63)]),
  'a tree file of 300 characters': (f) =>
    (review(f)['expected']['defects'][0]['file'] = 'a/' + 'x'.repeat(298)),
  'an input name of 64 characters': (f) => (review(f)['brief'] = 'review-anchor/' + 'b'.repeat(64)),
  'a fresh specimen that asks 1 input': (f) => (fresh(f)['count'] = 1),
  'a fresh specimen that asks 16 inputs': (f) => (fresh(f)['count'] = 16),
  'no specimen': (f) => (f['specimens'] = []),
  'the same specimen twice': (f) => f['specimens'].push(structuredClone(review(f))),
  'the same model twice': (f) => review(f)['models'].push(review(f)['models'][0]),
  'no model': (f) => (review(f)['models'] = []),
  'the same defect id twice': (f) => (review(f)['expected']['defects'][1]['id'] = 'D1'),
  'a defect whose lines are reversed': (f) => (review(f)['expected']['defects'][0]['lines'] = [7, 6]),
  'a defect on line 0': (f) => (review(f)['expected']['defects'][0]['lines'] = [0, 6]),
  'a held count in the threshold': (f) => (review(f)['threshold'] = { replays: 3, held: 2 }),
  '0 replays': (f) => (review(f)['threshold'] = { replays: 0 }),
  'criteria without acceptance': (f) => delete review(f)['acceptance'],
  'acceptance without criteria': (f) => delete review(f)['expected']['criteria'],
  'criteria in another order than acceptance': (f) => {
    review(f)['acceptance'] = ['AC-2', 'AC-1'];
    review(f)['expected']['criteria'] = [
      { id: 'AC-1', status: 'unmet' },
      { id: 'AC-2', status: 'met' },
    ];
  },
  'an empty acceptance': (f) => {
    review(f)['acceptance'] = [];
    review(f)['expected']['criteria'] = [];
  },
  'a criterion with a sign before it': (f) => criterion(f, 'xAC-1'),
  'a criterion with a sign after it': (f) => criterion(f, 'AC-1x'),
  'a criterion numbered with 10 digits': (f) => criterion(f, 'AC-1234567890'),
  'a criterion numbered with 9 digits': (f) => criterion(f, 'AC-123456789'),
  'a criterion expected met': (f) => (review(f)['expected']['criteria'][0]['status'] = 'met'),
  'a criterion expected not established': (f) =>
    (review(f)['expected']['criteria'][0]['status'] = 'not_established'),
  'a criterion that is not an AC': (f) => {
    review(f)['acceptance'] = ['C-1'];
    review(f)['expected']['criteria'] = [{ id: 'C-1', status: 'unmet' }];
  },
  'an unknown criterion status': (f) => (review(f)['expected']['criteria'][0]['status'] = 'partly'),
  'a check without a command': (f) =>
    (review(f)['checks'] = [{ name: 'types', command: [], limitSeconds: 60 }]),
  'a build command of 0 seconds': (f) => (f['specimens'][2]['expected']['commands'][0]['limitSeconds'] = 0),
  'a build command id of another kind': (f) => (f['specimens'][2]['expected']['commands'][0]['id'] = 'B2'),
  'an unchanged predicate that climbs out': (f) =>
    (f['specimens'][2]['expected']['unchanged']['except'] = ['../x']),
  'a build command id shared with a file': (f) => (f['specimens'][2]['expected']['unchanged']['id'] = 'U1x'),
  'a limit of 0 seconds': (f) => (review(f)['limitSeconds'] = 0),
  'a limit of 1.5 seconds': (f) => (review(f)['limitSeconds'] = 1.5),
  'an unknown tool': (f) => (review(f)['tool'] = 'other.json'),
  'an unknown key in a specimen': (f) => (review(f)['comment'] = 'x'),
  'an unknown key in the expected': (f) => (review(f)['expected']['comment'] = 'x'),
  'a base of 39 characters': (f) => (review(f)['base'] = 'a'.repeat(39)),
  'a base in capitals': (f) => (review(f)['base'] = 'A'.repeat(40)),
  'a base with a letter before it': (f) => (review(f)['base'] = 'x' + 'a'.repeat(40)),
  'a base with a letter after it': (f) => (review(f)['base'] = 'a'.repeat(40) + 'x'),
  'a brief that climbs out': (f) => (review(f)['brief'] = '../review-anchor/brief.md'),
  'a brief that is absolute': (f) => (review(f)['brief'] = '/review-anchor/brief.md'),
  'a brief without its folder': (f) => (review(f)['brief'] = 'brief.md'),
  'an input name of 65 characters': (f) => (review(f)['brief'] = 'review-anchor/' + 'b'.repeat(65)),
  'a tree file that is absolute': (f) => (review(f)['expected']['defects'][0]['file'] = '/' + READ_CITED),
  'a tree file that climbs out': (f) => (review(f)['expected']['defects'][0]['file'] = 'a/../' + READ_CITED),
  'a tree file of 301 characters': (f) =>
    (review(f)['expected']['defects'][0]['file'] = 'a/' + 'x'.repeat(299)),
  'a tree file that is empty': (f) => (review(f)['expected']['defects'][0]['file'] = ''),
  'an id that starts with a digit': (f) => (review(f)['id'] = '1review'),
  'an id of 49 characters': (f) => (review(f)['id'] = 'r' + 'e'.repeat(48)),
  'a model of 65 characters': (f) => (review(f)['models'] = ['c' + '5'.repeat(64)]),
  'a model in capitals': (f) => (review(f)['models'] = ['Claude-opus-5-5']),
  'a defect id of another kind': (f) => (review(f)['expected']['defects'][0]['id'] = 'F1'),
  'a defect id numbered 1000': (f) => (review(f)['expected']['defects'][0]['id'] = 'D1000'),
  'a fresh specimen that asks 0 input': (f) => (fresh(f)['count'] = 0),
  'a fresh specimen that asks 17 inputs': (f) => (fresh(f)['count'] = 17),
  'a fresh specimen that asks 1.5 inputs': (f) => (fresh(f)['count'] = 1.5),
  'a fresh specimen without its count': (f) => delete fresh(f)['count'],
  'a fresh specimen that expects no input': (f) => (fresh(f)['expected']['inputs'] = []),
  'a fresh input id of another kind': (f) => (fresh(f)['expected']['inputs'][0]['id'] = 'D1'),
  'a fresh target that climbs out': (f) => (fresh(f)['expected']['inputs'][0]['target'] = '../read-cited.ts'),
  'a defect id with a suffix': (f) => (review(f)['expected']['defects'][0]['id'] = 'D1a'),
  'an unknown effort': (f) => (review(f)['effort'] = 'extreme'),
  'an unknown verdict': (f) => (review(f)['expected']['verdict'] = 'reject'),
  'no defect': (f) => (review(f)['expected']['defects'] = []),
  'no fact': (f) => (f['specimens'][1]['expected']['facts'] = []),
  'no build file': (f) => (f['specimens'][2]['expected']['files'] = []),
  'a fact quote that is empty': (f) => (f['specimens'][1]['expected']['facts'][0]['quote'] = ''),
  'a build text that is empty': (f) => (f['specimens'][2]['expected']['files'][0]['contains'] = ''),
  'no description': (f) => delete f['description'],
  'an unknown key at the top': (f) => (f['comment'] = 'x'),
};

When(/^I make a copy of the committed specimens with (.+)$/, function (this: SandboxWorld, edit: string) {
  const file = copy(specimensText());
  SPECIMEN_EDITS[edit]!(file);
  this.state['specimensCopy'] = specimensFileSchema().safeParse(file);
});

Then('that copy of the specimens is accepted', function () {
  const parsed = stored<{ success: boolean; error?: unknown }>(this, 'specimensCopy');
  assert.equal(parsed.success, true, String(parsed.error));
});

Then('that copy of the specimens is refused', function () {
  assert.equal(stored<{ success: boolean }>(this, 'specimensCopy').success, false);
});

// ---------------------------------------------------------------------------------------------------------------
// The results file.

const UNMET = [{ id: 'AC-1', status: 'unmet' }];
const BINDING: Binding = {
  prompt_sha256: 'a'.repeat(64),
  tool_sha256: 'b'.repeat(64),
  profile_sha256: '1'.repeat(64),
  schema_sha256: 'c'.repeat(64),
  claude_code_sha256: '2'.repeat(64),
  oracle_sha256: 'f'.repeat(64),
  cases_sha256: 'd'.repeat(64),
};

const replayed = (overrides: Record<string, unknown> = {}): Record<string, any> => ({
  specimen: 'review-anchor',
  model: 'claude-opus-5-5',
  binding: { ...BINDING },
  state: 'replayed',
  replayedAt: DATE,
  run: 'rScene1',
  evidence_sha256: 'e'.repeat(64),
  completed: true,
  observed: { verdict: 'refuse', findings: ['D1', 'D2'], criteria: UNMET },
  costUsd: 0.5,
  durationSeconds: 99,
  ...overrides,
});

/** One criterion, the same in the acceptance and in the expected result. */
function criterion(f: Record<string, any>, id: string): void {
  review(f)['acceptance'] = [id];
  review(f)['expected']['criteria'] = [{ id, status: 'unmet' }];
}

const RESULT_EDITS: Record<string, (f: Record<string, any>) => unknown> = {
  'an unknown state': (f) => (f['records'][0]['state'] = 'done'),
  'an owed record with a cost': (f) => (f['records'][0]['costUsd'] = 1),
  'a replay without its observation': (f) => {
    const record = replayed();
    delete record['observed'];
    f['records'].push(record);
  },
  'a replay with the verdict accept': (f) =>
    f['records'].push(replayed({ observed: { verdict: 'accept', findings: [] } })),
  'a replay with a negative cost': (f) => f['records'].push(replayed({ costUsd: -0.01 })),
  'a replay with a negative duration': (f) => f['records'].push(replayed({ durationSeconds: -1 })),
  'a replay dated by a plain day': (f) => f['records'].push(replayed({ replayedAt: '2026-11-26' })),
  'a binding of 63 characters': (f) => (f['records'][0]['binding']['prompt_sha256'] = 'a'.repeat(63)),
  'a binding with a letter before it': (f) =>
    (f['records'][0]['binding']['prompt_sha256'] = 'x' + 'a'.repeat(64)),
  'a binding with a letter after it': (f) =>
    (f['records'][0]['binding']['prompt_sha256'] = 'a'.repeat(64) + 'x'),
  'a binding without its schema': (f) => delete f['records'][0]['binding']['schema_sha256'],
  'an unknown key in a record': (f) => (f['records'][0]['comment'] = 'x'),
  'a replay without its run': (f) => {
    const record = replayed();
    delete record['run'];
    f['records'].push(record);
  },
  'a replay whose run is not a run': (f) => f['records'].push(replayed({ run: 'r/../x' })),
  'a replay whose run has a sign before it': (f) => f['records'].push(replayed({ run: '_rABCDEF' })),
  'a replay whose run has seven characters after its r': (f) =>
    f['records'].push(replayed({ run: 'rABCDEFG' })),
  'a replay without the hash of its evidence': (f) => {
    const record = replayed();
    delete record['evidence_sha256'];
    f['records'].push(record);
  },
  'no description': (f) => delete f['description'],
};

const RESULT_TEXTS: Record<string, (text: string) => string> = {
  'a record line that is not JSON': (text) => text + '{\n',
  'no line feed at its end': (text) => text.slice(0, -1),
  'no header line': (text) => text.slice(text.indexOf('\n') + 1),
  'an empty line between two records': (text) => text + '\n' + JSON.stringify(replayed()) + '\n',
};

const accepts = (text: string): boolean => {
  try {
    parseResults(text);
    return true;
  } catch {
    return false;
  }
};

When(/^I make a copy of the committed results with (.+)$/, function (this: SandboxWorld, edit: string) {
  const file = resultsObject(committedResults());
  // A valid replay first: the refusal is the defect's, not the template's.
  assert.equal(accepts(lines({ ...file, records: [...file['records'], replayed()] })), true);
  if (edit in RESULT_TEXTS) {
    this.state['resultsCopy'] = accepts(RESULT_TEXTS[edit]!(lines(file)));
    return;
  }
  RESULT_EDITS[edit]!(file);
  this.state['resultsCopy'] = accepts(lines(file));
});

Then('that copy of the results is refused', function () {
  assert.equal(stored<boolean>(this, 'resultsCopy'), false);
});

Given(
  'the committed specimens and the ledger of the scenario with a record for {string} on {string}',
  function (specimen: string, model: string) {
    const file = resultsObject();
    file['records'].push(replayed({ specimen, model }));
    scripted(this).files.set('results.jsonl', lines(file));
  },
);

Then('the direct specimen check also refuses with {string}', function (message: string) {
  const results = parseResults(scripted(this).files.get('results.jsonl')!);
  assert.throws(() => checkSpecimens(parsedSpecimens(), results, bind, () => false), { message });
});

// ---------------------------------------------------------------------------------------------------------------
// The state of a specimen.

Given('a review specimen whose threshold is 3 replays', function () {
  this.state['specimen'] = { ...committedSpecimen('review-anchor'), threshold: { replays: 3 } };
});

const OTHER: Record<string, Partial<Binding>> = {
  prompt: { prompt_sha256: 'e'.repeat(64) },
  tool: { tool_sha256: 'e'.repeat(64) },
  schema: { schema_sha256: 'e'.repeat(64) },
  profile: { profile_sha256: 'e'.repeat(64) },
  pin: { claude_code_sha256: 'e'.repeat(64) },
  oracle: { oracle_sha256: 'e'.repeat(64) },
  cases: { cases_sha256: 'e'.repeat(64) },
};

const KINDS: Record<string, () => Record<string, any>> = {
  owed: () => ({
    specimen: 'review-anchor',
    model: 'claude-opus-5-5',
    binding: { ...BINDING },
    state: 'owed',
  }),
  held: () => replayed(),
  missed: () => replayed({ observed: { verdict: 'refuse', findings: ['D1'], criteria: UNMET } }),
  unfinished: () => replayed({ completed: false }),
  accepted: () => replayed({ observed: { verdict: 'pass', findings: ['D1', 'D2'], criteria: UNMET } }),
  partial: () => replayed({ observed: { verdict: 'refuse', findings: ['D2'], criteria: UNMET } }),
  reordered: () => replayed({ observed: { verdict: 'refuse', findings: ['D2', 'D1'], criteria: UNMET } }),
  'met-criterion': () =>
    replayed({
      observed: { verdict: 'refuse', findings: ['D1', 'D2'], criteria: [{ id: 'AC-1', status: 'met' }] },
    }),
  'no-criteria': () => replayed({ observed: { verdict: 'refuse', findings: ['D1', 'D2'] } }),
};

/**
 * A record of a token `kind@changes#run`, `~absent` at its end when its evidence is not on this host; `#run` names the
 * run of a replay (`rScene1` without it).
 */
const absent = new WeakSet<object>();
function record(token: string): SpecimenRecord {
  const [body, run] = token.replace('~absent', '').split('#') as [string, string | undefined];
  const [kind, changes] = body.split('@') as [string, string | undefined];
  const value = KINDS[kind]!();
  if (run !== undefined) value['run'] = run;
  for (const change of changes?.split('+') ?? []) {
    if (change === 'other-model') value['model'] = 'claude-sonnet-5-5';
    else if (change === 'other-specimen') value['specimen'] = 'scout-anchor';
    else Object.assign(value['binding'], OTHER[change]);
  }
  if (token.endsWith('~absent')) absent.add(value);
  return value as SpecimenRecord;
}

When(
  'I take the state of the specimen on {string} for the records {string}',
  function (model: string, tokens: string) {
    const records = tokens === '' ? [] : tokens.split(',').map(record);
    const proven = (value: SpecimenRecord) => !absent.has(value);
    this.state['status'] = stateOf(stored<Specimen>(this, 'specimen'), model, BINDING, records, proven);
  },
);

Then('the state is {string} with {string}', function (state: string, detail: string) {
  const status = stored<{ state: string; detail: string; specimen: string; model: string }>(this, 'status');
  const { specimen, model } = status;
  assert.deepEqual(
    { specimen, model, state: status.state, detail: status.detail },
    { specimen: 'review-anchor', model: 'claude-opus-5-5', state, detail },
  );
});

Then('the records of other bindings are {string}', function (others: string) {
  assert.deepEqual(stored<{ others: string[] }>(this, 'status').others, list(others));
});

When('I take the expected outcome of the committed specimen {string}', function (id: string) {
  this.state['expected'] = expectedOutcome(committedSpecimen(id));
});

When('I take the expected outcome of the review specimen expected to accept', function () {
  const specimen = committedSpecimen('review-anchor') as Extract<Specimen, { tool: 'review.json' }>;
  this.state['expected'] = expectedOutcome({
    ...specimen,
    expected: { ...specimen.expected, verdict: 'accept' },
  });
});

const list = (text: string) => (text === '' ? [] : text.split(','));

Then(
  'the expected outcome is {string} with the findings {string}',
  function (verdict: string, findings: string) {
    const { criteria: _criteria, ...outcome } = stored<Outcome>(this, 'expected');
    assert.deepEqual(outcome, { verdict, findings: list(findings) });
  },
);

When('I bind the committed specimen {string}', function (id: string) {
  const specimen = committedSpecimen(id);
  this.state['bound'] = { specimen, binding: bind(specimen) };
});

const bound = (world: SandboxWorld) => stored<{ specimen: Specimen; binding: Binding }>(world, 'bound');

Then('its prompt hash is the SHA-256 of {string}', function (file: string) {
  assert.equal(bound(this).binding.prompt_sha256, hash(launcher(file)));
});

Then('its tool hash is the SHA-256 of {string}', function (file: string) {
  assert.equal(bound(this).binding.tool_sha256, hash(launcher(file)));
});

const SCHEMAS: Record<string, () => string> = {
  'the draft-07 schema of the verdict': () =>
    JSON.stringify(z.toJSONSchema(ReviewVerdictSchema, { target: 'draft-07' })),
  'the draft-07 schema of the facts': () =>
    JSON.stringify(z.toJSONSchema(factsSchema(), { target: 'draft-07' })),
  'the empty text': () => '',
  'the compact schema of the fresh inputs the launcher admits': () =>
    JSON.stringify(JSON.parse(launcher('prompts/fresh-inputs.schema.json'))),
  "the compact shape of the CI review's answer": () =>
    JSON.stringify(JSON.parse(launcher('../../.github/claude-review/review.schema.json'))),
};

Then(/^its schema hash is the SHA-256 of (.+)$/, function (this: SandboxWorld, schema: string) {
  assert.equal(bound(this).binding.schema_sha256, hash(SCHEMAS[schema]!()));
});

Then(
  'its cases hash is the SHA-256 of its single case, computed as the admission receipt computes it',
  function () {
    const { specimen, binding } = bound(this);
    const { brief, patch } = inputsOf(specimen);
    const review = specimen as Extract<Specimen, { tool: 'review.json' }>;
    const input_sha256 = hash(
      JSON.stringify({
        base: specimen.base,
        effort: (specimen as { effort?: string }).effort,
        limitSeconds: specimen.limitSeconds,
        brief,
        patch: patch ?? null,
        acceptance: review.acceptance ?? null,
        checks: review.checks ?? null,
      }),
    );
    // step-admission.ts, successfulReplays: the digest of JSON.stringify of the cases, `{ id, input_sha256, expected }`.
    const cases = [
      {
        id: specimen.id,
        input_sha256,
        expected: { verdict: 'refuse', findings: ['D1', 'D2'], criteria: [{ id: 'AC-1', status: 'unmet' }] },
      },
    ];
    assert.equal(binding.cases_sha256, hash(JSON.stringify(cases)));
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The predicates.

const REVIEWS: Record<
  string,
  { exitCode?: number; stopped?: boolean; completed?: boolean; output: unknown }
> = {
  'request_changes on lines 6 and 7': {
    output: verdict('request_changes', [finding(READ_CITED, 6), finding(READ_CITED, 7)]),
  },
  'request_changes on line 7 then line 6': {
    output: verdict('request_changes', [finding(READ_CITED, 7), finding(READ_CITED, 6)]),
  },
  'request_changes on line 6 only': { output: verdict('request_changes', [finding(READ_CITED, 6)]) },
  'request_changes on line 5 and line 8': {
    output: verdict('request_changes', [finding(READ_CITED, 5), finding(READ_CITED, 8)]),
  },
  'request_changes on lines 6 and 7 of another file': {
    output: verdict('request_changes', [finding('packages/sandbox/src/other.ts', 6), finding('a.ts', 7)]),
  },
  'accept on lines 6 and 7': { output: verdict('accept', [finding(READ_CITED, 6), finding(READ_CITED, 7)]) },
  'accept without finding': { output: verdict('accept', []) },
  'a verdict its schema refuses': { output: { verdict: 'maybe' } },
  'a verdict without its criterion': {
    output: { ...verdict('request_changes', [finding(READ_CITED, 6), finding(READ_CITED, 7)]), criteria: [] },
  },
  'lines 6 and 7, but exit code 1': {
    exitCode: 1,
    output: verdict('request_changes', [finding(READ_CITED, 6), finding(READ_CITED, 7)]),
  },
  'lines 6 and 7, but stopped by its limit': {
    stopped: true,
    output: verdict('request_changes', [finding(READ_CITED, 6), finding(READ_CITED, 7)]),
  },
  'lines 6 and 7, but a stream that did not finish': {
    completed: false,
    output: verdict('request_changes', [finding(READ_CITED, 6), finding(READ_CITED, 7)]),
  },
};

Given('a review specimen whose single defect spans the lines 6 to 8', function () {
  const specimen = committedSpecimen('review-anchor') as Extract<Specimen, { tool: 'review.json' }>;
  this.state['specimen'] = {
    ...specimen,
    expected: { ...specimen.expected, defects: [{ id: 'D1', file: READ_CITED, lines: [6, 8] }] },
  };
});

When(/^I observe a review session that returned (.+)$/, function (this: SandboxWorld, output: string) {
  const line = /^request_changes on line (\d+)$/.exec(output);
  const given = line
    ? { output: verdict('request_changes', [finding(READ_CITED, Number(line[1]))]) }
    : REVIEWS[output]!;
  const session = {
    exitCode: given.exitCode ?? 0,
    stopped: given.stopped ?? false,
    completed: given.completed ?? true,
    structuredOutput: given.output,
  };
  this.state['observation'] = observe(
    stored<Specimen>(this, 'specimen'),
    session,
    () => undefined,
    NOTHING_PLAYED,
  );
});

Then(
  'the observation is completed {string}, {string} with the findings {string}',
  function (completed: string, verdictName: string, findings: string) {
    // The criteria of a review are asserted on their own scenario.
    const { completed: done, observed } = stored<{ completed: boolean; observed: Outcome }>(
      this,
      'observation',
    );
    const { criteria: _criteria, ...outcome } = observed;
    assert.deepEqual(
      { completed: done, observed: outcome },
      {
        completed: completed === 'true',
        observed: { verdict: verdictName, findings: list(findings) },
      },
    );
  },
);

const NOTHING_PLAYED = { commands: {}, changed: null };
const COPY_FILE = 'other/copy.ts';

function scoutOutput(output: string): unknown {
  const { text, line } = guardLine();
  const fact = (file: string, at: number, quote: string) => ({ file, line: at, quote, note: '' });
  const outputs: Record<string, unknown> = {
    'the whole line that holds both segments': { facts: [fact(SCOUT_FILE, line, text)], open: [] },
    'the part of the line about .git': {
      facts: [fact(SCOUT_FILE, line, "segment.toLowerCase() === '.git'")],
      open: [],
    },
    'the line quoted on another line number': { facts: [fact(SCOUT_FILE, line + 1, text)], open: [] },
    'the line quoted under another file': { facts: [fact(COPY_FILE, 1, text)], open: [] },
    'no fact': { facts: [], open: ['nothing found'] },
    'facts its schema refuses': { facts: 'none' },
  };
  return outputs[output];
}

When(
  /^I observe the committed scout specimen on a session that returned (.+)$/,
  function (this: SandboxWorld, output: string) {
    const files: Record<string, string> = {
      [SCOUT_FILE]: scoutFactsText(),
      [COPY_FILE]: guardLine().text + '\n',
    };
    const session = { exitCode: 0, stopped: false, completed: true, structuredOutput: scoutOutput(output) };
    this.state['observation'] = observe(
      committedSpecimen('scout-anchor'),
      session,
      (path) => files[path],
      NOTHING_PLAYED,
    );
  },
);

const CLAMP = 'packages/sandbox/src/clamp.ts';
const BUILDS: Record<
  string,
  { files: Record<string, string>; exit: number | null; stopped?: boolean; changed: string[] | null }
> = {
  'clamp.ts that exports the function': {
    files: { [CLAMP]: 'export function clamp() {}\n' },
    exit: 0,
    changed: [CLAMP],
  },
  'clamp.ts without the function': {
    files: { [CLAMP]: 'export const clamp = 1;\n' },
    exit: 0,
    changed: [CLAMP],
  },
  'no clamp.ts': { files: {}, exit: 0, changed: [] },
  'a test of clamp that fails': {
    files: { [CLAMP]: 'export function clamp() {}\n' },
    exit: 1,
    changed: [CLAMP],
  },
  'a test of clamp stopped by its limit': {
    files: { [CLAMP]: 'export function clamp() {}\n' },
    exit: 0,
    stopped: true,
    changed: [CLAMP],
  },
  'a test of clamp that did not run': {
    files: { [CLAMP]: 'export function clamp() {}\n' },
    exit: null,
    changed: [CLAMP],
  },
  'no list of changed files': { files: { [CLAMP]: 'export function clamp() {}\n' }, exit: 0, changed: null },
  'another file of the base changed': {
    files: { [CLAMP]: 'export function clamp() {}\n' },
    exit: 0,
    changed: [CLAMP, 'README.md'],
  },
};

When(
  /^I observe the committed build specimen on a session that finished with (.+)$/,
  function (this: SandboxWorld, tree: string) {
    const { files, exit, stopped, changed } = BUILDS[tree]!;
    const session = { exitCode: 0, stopped: false, completed: true, structuredOutput: undefined };
    const commands: Record<string, { exitCode: number; stopped: boolean }> =
      exit === null ? {} : { C1: { exitCode: exit, stopped: stopped ?? false } };
    this.state['observation'] = observe(committedSpecimen('build-anchor'), session, (path) => files[path], {
      commands,
      changed,
    });
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The command.

Given('the committed specimens, each held three times on its current hashes', function () {
  heldThreeTimes(this, false);
});

function heldThreeTimes(world: SandboxWorld, scoutMissed: boolean): void {
  const s = scripted(world);
  const records = parsedSpecimens().specimens.flatMap((specimen) =>
    specimen.models.flatMap((model) =>
      ['rHeld01', 'rHeld02', 'rHeld03'].map((run) => {
        const missed = scoutMissed && specimen.id === 'scout-anchor' && run === 'rHeld03';
        const { text, record } = evidenceFor(specimen, model, run, missed);
        s.evidence.set(`${run}.${specimen.id}.${model}.json`, text);
        return record;
      }),
    ),
  );
  s.files.set('results.jsonl', lines({ description: 'held', records }));
}

Given(
  'the committed specimens, each held three times on its current hashes, but the scout missed its last replay',
  function () {
    heldThreeTimes(this, true);
  },
);

Given('the committed specimens, held on the ledger of the scenario', function () {
  scripted(this);
});

/**
 * One more replay of a CI review specimen on a binding the tree does not hold (another prompt, as a withdrawn line of
 * REVIEW.md gives), appended to the ledger of the scenario: a review that approved, which its specimen does not expect.
 * Its evidence is written field by field here and its line is the one the host derives from it (`recordFromEvidence`).
 */
Given(
  /^the ledger of the scenario also holds a replay of "([^"]+)" on another prompt, not held, (with its evidence|without its evidence|its cost forged)$/,
  function (this: SandboxWorld, id: string, form: string) {
    const s = scripted(this);
    const specimen = committedSpecimen(id);
    const model = specimen.models[0]!;
    const evidence = {
      specimen: id,
      model,
      binding: { ...bind(specimen), prompt_sha256: 'e'.repeat(64) },
      replayedAt: '2026-11-26T12:00:00.000Z',
      exitCode: 0,
      stopped: false,
      stream: servedByModels(
        stream(ciAnswer({ verdict: 'approve', blockers: [] }), 0.25, 30_000, model),
        'served' in specimen ? specimen.served : [],
      ),
      sources: {},
      checks: [],
      commands: {},
      changed: null,
    };
    const text = JSON.stringify(evidence);
    const record: Record<string, any> = recordFromEvidence(specimen, evidence, 'rOther1', hash(text));
    // Not held: the claim of the scenario's name, checked on the line itself.
    assert.equal(isHeld(record as never, expectedOutcome(specimen)), false);
    if (form === 'its cost forged') record['costUsd'] = 0.01;
    if (form !== 'without its evidence') s.evidence.set(`rOther1.${id}.${model}.json`, text);
    s.files.set('results.jsonl', fileOf(s, 'results.jsonl', ledgerResults) + JSON.stringify(record) + '\n');
    s.extendsLedger = true;
  },
);

// The results before any replay: the description and one owed record of each specimen for each of its models, bound to
// its current hashes, so that a scenario sees what one replay does from the start (incomplete at 1 of 3), whatever
// replays the repository has committed since.
Given('the committed specimens, owed on the ledger of the scenario', function () {
  const records = parsedSpecimens().specimens.flatMap((specimen) =>
    specimen.models.map((model) => ({
      specimen: specimen.id,
      model,
      binding: bind(specimen),
      state: 'owed',
    })),
  );
  scripted(this).files.set('results.jsonl', lines({ description: 'owed', records }));
});

const FILE_DEFECTS: Record<string, (s: Scripted) => void> = {
  'no specimens file': (s) => s.files.set('specimens.json', undefined),
  'no results file': (s) => s.files.set('results.jsonl', undefined),
  'a specimens file that is no JSON': (s) => s.files.set('specimens.json', '{'),
  'a results file that is no JSON': (s) => s.files.set('results.jsonl', '{'),
  'no review brief': (s) => s.files.set('review-anchor/brief.md', undefined),
  'no review change': (s) => s.files.set('review-anchor/change.patch', undefined),
  'no launcher file scout.json': (s) => s.launcherOverride.set('scout.json', undefined),
  'no launcher prompt prompts/build.md': (s) => s.launcherOverride.set('prompts/build.md', undefined),
};

Given(
  /^the committed specimens and the ledger of the scenario with (no .+|a .+ that is no JSON)$/,
  function (this: SandboxWorld, defect: string) {
    FILE_DEFECTS[defect]!(scripted(this));
  },
);

When('I run the specimens command {string}', async function (line: string) {
  await runCommand(this, line);
});

Then('the specimens command exits with {int}', function (code: number) {
  const s = scripted(this);
  assert.equal(s.code, code, s.stderr);
});

Then('the specimens command exits with {int} and says {string}', function (code: number, message: string) {
  const s = scripted(this);
  assert.equal(s.code, code, s.stdout);
  assert.ok(s.stderr.startsWith(`architect-os specimens: ${message}`), s.stderr);
});

Then(
  'the specimens command exits with {int} and says exactly {string}',
  function (code: number, message: string) {
    const s = scripted(this);
    assert.equal(s.code, code, s.stdout);
    assert.equal(s.stderr, `architect-os specimens: ${message}\n`);
  },
);

Then('the specimens command printed {string}', function (text: string) {
  assert.ok(scripted(this).stdout.includes(text), scripted(this).stdout);
});

Then('no specimen workspace was opened and the results were not written', function () {
  const s = scripted(this);
  assert.deepEqual([s.opened.length, s.sessions.length, s.written.length], [0, 0, 0]);
});

Then('the results were not written', function () {
  assert.equal(scripted(this).written.length, 0);
});

Given(
  /^the specimen session returns request_changes on (lines 6 and 7|line 6 only), for 0\.5 USD in 99 seconds$/,
  function (this: SandboxWorld, which: string) {
    const findings =
      which === 'line 6 only' ? [finding(READ_CITED, 6)] : [finding(READ_CITED, 6), finding(READ_CITED, 7)];
    scripted(this).session = stream(verdict('request_changes', findings));
  },
);

Given('the specimen session fails to start', function () {
  scripted(this).session = 'fails';
});

Given('the specimen workspace cannot be opened', function () {
  scripted(this).workspaceFails = true;
});

Given('the specimen workspace holds the changed read-cited.ts', function () {
  scripted(this).workspaceFiles[READ_CITED] = READ_CITED_TEXT;
});

Given('the specimen session returns one fresh input on read-cited.ts', function () {
  scripted(this).session = stream(freshOutput(READ_CITED), 0.5, 99_000, 'claude-sonnet-5-5');
});

const FRESH_OUTPUTS: Record<string, unknown> = {
  'one input on read-cited.ts': freshOutput(READ_CITED),
  'four inputs on read-cited.ts': freshOutput(READ_CITED, 4),
  'two inputs, the second on read-cited.ts': freshOutput([SCOUT_FILE, READ_CITED]),
  'one input on another file of the worktree': freshOutput(SCOUT_FILE),
  'five inputs, one more than it asks': freshOutput(READ_CITED, 5),
  'one input on a file the worktree does not hold': freshOutput('packages/sandbox/src/absent.ts'),
  'one input that climbs out of the worktree': freshOutput('../read-cited.ts'),
  'inputs their schema refuses': { inputs: 'none', open: [] },
};

When(
  /^I observe the committed fresh specimen on a session that returned (.+)$/,
  function (this: SandboxWorld, output: string) {
    const files: Record<string, string> = { [READ_CITED]: READ_CITED_TEXT, [SCOUT_FILE]: 'scout\n' };
    const session = { exitCode: 0, stopped: false, completed: true, structuredOutput: FRESH_OUTPUTS[output] };
    this.state['observation'] = observe(
      committedSpecimen('fresh-anchor'),
      session,
      (path) => files[path],
      NOTHING_PLAYED,
    );
  },
);

Given('the specimen workspace holds the scout-facts.ts of the scout specimen base', function () {
  scripted(this).workspaceFiles[SCOUT_FILE] = scoutFactsText();
});

Given('the specimen session returns the facts of the line that holds both segments', function () {
  // And one fact on a file the worktree does not hold: the evidence keeps that read too, as null.
  const output = scoutOutput('the whole line that holds both segments') as {
    facts: unknown[];
    open: string[];
  };
  output.facts.push({ file: 'missing.ts', line: 1, quote: 'x', note: '' });
  scripted(this).session = stream(output, 0.5, 99_000, 'claude-sonnet-5-5');
});

Then(
  'the specimen workspace was opened on the base and the change of {string}, then removed',
  function (id: string) {
    const specimen = committedSpecimen(id);
    const s = scripted(this);
    assert.deepEqual(
      s.opened.map(({ id, base, patch, disposed }) => ({ id, base, patch, disposed })),
      [{ id, base: specimen.base, patch: specimen.patch && committed(specimen.patch), disposed: true }],
    );
  },
);

Then(
  'the session ran {string} in that workspace with the input a Step gives for {string} and a limit of {int} seconds',
  function (tool: string, id: string, limit: number) {
    const s = scripted(this);
    // The specimen as the command read it: the committed one, or the copy this scenario gave it.
    const file = s.files.get('specimens.json');
    const specimen =
      file === undefined
        ? committedSpecimen(id)
        : specimensFileSchema()
            .parse(JSON.parse(file))
            .specimens.find((candidate) => candidate.id === id)!;
    // The input of a Step: for a review, its brief, its criteria and the block of its checks, by the Step's function.
    const review = specimen as Extract<Specimen, { tool: 'review.json' }>;
    // For the fresh inputs session, its brief then the request of the host, by the Step's function, on the commit of
    // the workspace.
    const brief =
      specimen.tool === 'review.json'
        ? reviewBrief(committed(specimen.brief), review.acceptance, s.reports)
        : specimen.tool === 'fresh.json'
          ? `${committed(specimen.brief).trimEnd()}\n\n${renderFreshRequest(specimen.count, 'c'.repeat(40))}`
          : committed(specimen.brief);
    // On the bytes of the launcher read once: the frozen copy is made of them, the binding computed from them.
    assert.deepEqual(s.sessionLaunchers, [launcherFilesOf(specimen, launcher)]);
    assert.deepEqual(
      s.sessions.map((session) => ({
        root: session.root,
        tool: session.tool,
        brief: session.brief,
        limit: session.limit,
      })),
      [{ root: s.opened[0]!.root, tool, brief, limit }],
    );
  },
);

Then('the session got the arguments {string} and then the schema of its tool', function (args: string) {
  const s = scripted(this);
  const argv = s.sessions[0]!.argv;
  assert.deepEqual(argv.slice(0, -1), args.split(' '));
  const written = parseResults(s.written[0]!);
  assert.equal(hash(argv.at(-1)!), written.records.at(-1)!.binding.schema_sha256);
});

Then(
  'the results gained one replay of {string} on {string} bound to its current hashes, observed {string} with {string}, {float} USD, {int} seconds, dated {string}',
  function (
    id: string,
    model: string,
    verdictName: string,
    findings: string,
    cost: number,
    seconds: number,
    date: string,
  ) {
    const s = scripted(this);
    assert.equal(s.written.length, 1);
    // Appended: the results the scenario started from, unchanged, then one line.
    const written = s.written[0]!;
    const before = fileOf(s, 'results.jsonl', ledgerResults);
    assert.ok(written.startsWith(before));
    const added = written.slice(before.length);
    assert.equal(added.indexOf('\n'), added.length - 1);
    const after = parseResults(written);
    const fixture = fileOf(s, 'specimens.json', specimensText);
    const specimen = specimensFileSchema()
      .parse(JSON.parse(fixture))
      .specimens.find((entry) => entry.id === id)!;
    const name = `${id}.${model}.json`;
    assert.deepEqual([...s.evidence.keys()], [`rScene1.${name}`]);
    assert.deepEqual(after.records.at(-1), {
      specimen: id,
      model,
      binding: bind(specimen),
      state: 'replayed',
      replayedAt: date,
      run: 'rScene1',
      evidence_sha256: hash(s.evidence.get(`rScene1.${name}`)!),
      completed: true,
      observed: {
        verdict: verdictName,
        findings: list(findings),
        ...(id === 'review-anchor' ? { criteria: UNMET } : {}),
      },
      costUsd: cost,
      durationSeconds: seconds,
    });
  },
);

Then(
  'checking the written results reports {string} for {string} with {string}',
  async function (state: string, id: string, detail: string) {
    const s = scripted(this);
    const again: Scripted = {
      ...s,
      files: new Map([...s.files, ['results.jsonl', s.written[0]!]]),
      stdout: '',
      written: [],
    };
    again.code = await runSpecimens(dependencies(this, again, ['check']));
    const entry = reported(again).find(({ specimen }) => specimen === id)!;
    assert.deepEqual([entry.state, entry.detail], [state, detail]);
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The workspace.

interface Repository {
  repo: string;
  commit: string;
  id: string;
  workspace: SpecimenWorkspace;
}

function repository(world: SandboxWorld): { repo: string; commit: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'aos-specimen-repo-')));
  world.cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
  gitInFixture(repo, ['init', '-q', '-b', 'main']);
  writeFileSync(join(repo, 'README.md'), 'base\n');
  // A file the base tracks although its own .gitignore names it: the specimen tree keeps it.
  writeFileSync(join(repo, '.gitignore'), 'kept.log\n');
  writeFileSync(join(repo, 'kept.log'), 'tracked anyway\n');
  gitInFixture(repo, ['add', 'README.md', '.gitignore']);
  gitInFixture(repo, ['add', '-f', 'kept.log']);
  gitInFixture(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base']);
  const commit = gitInFixture(repo, ['rev-parse', 'HEAD']).trim();
  // A change staged in the launcher's own index: the workspace reads the base through an index of its own.
  writeFileSync(join(repo, 'staged.txt'), 'staged\n');
  gitInFixture(repo, ['add', 'staged.txt']);
  return { repo, commit };
}

/** The folder of a specimen under the admitted run of this suite. */
const specimenFolder = (id: string) => join(process.env['ARCHITECT_OS_RUN_DIR']!, 'tmp', 'specimens', id);

function freshId(world: SandboxWorld): string {
  const id = `scenario-${randomBytes(6).toString('hex')}`;
  world.cleanups.push(() => rmSync(specimenFolder(id), { recursive: true, force: true }));
  return id;
}

Given('a {string} specimen workspace over a repository with one commit', function (adapter: string) {
  const { repo, commit } = repository(this);
  const workspace =
    adapter === 'git' ? gitSpecimenWorkspace(repo, process.env) : new InMemorySpecimenWorkspace();
  this.state['repository'] = { repo, commit, id: freshId(this), workspace } satisfies Repository;
});

Given('a git specimen workspace over a linked worktree of a repository with one commit', function () {
  const { repo, commit } = repository(this);
  const linked = join(repo, '.claude', 'worktrees', 'linked');
  gitInFixture(repo, ['worktree', 'add', '-q', '--detach', linked, commit]);
  const workspace = gitSpecimenWorkspace(linked, process.env);
  this.state['repository'] = { repo, commit, id: freshId(this), workspace } satisfies Repository;
});

Given('a git specimen workspace outside an admitted run', function () {
  const { repo, commit } = repository(this);
  const env = { ...process.env, ARCHITECT_OS_RUN_DIR: join(tmpdir(), 'rABCDEF') };
  this.state['repository'] = {
    repo,
    commit,
    id: freshId(this),
    workspace: gitSpecimenWorkspace(repo, env),
  } satisfies Repository;
});

/** A commit of the repository whose `.claude` leads to a folder outside of it; the branch of the launcher stays. */
function linkedBase(world: SandboxWorld): string {
  const { repo, commit } = stored<Repository>(world, 'repository');
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'aos-outside-')));
  world.cleanups.push(() => rmSync(outside, { recursive: true, force: true }));
  world.state['outside'] = outside;
  const blob = fixtureGit(repo, ['hash-object', '-w', '--stdin'], outside).trim();
  const tree = fixtureGit(repo, ['mktree'], `120000 blob ${blob}\t.claude\n`).trim();
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
  return fixtureGit(repo, [...identity, 'commit-tree', tree, '-p', commit, '-m', 'a link']).trim();
}
Then('the folder that the link names is empty', function () {
  assert.deepEqual(readdirSync(stored<string>(this, 'outside')), []);
});

const opened = (world: SandboxWorld) =>
  stored<{ root: string; commit: string; changes(): string[]; dispose(): void }>(world, 'workspace');
const repo = (world: SandboxWorld) => stored<Repository>(world, 'repository');

When(
  /^I open the specimen workspace on that commit with (the change of "review-anchor"|no change)$/,
  function (this: SandboxWorld, change: string) {
    const { commit, workspace, id } = repo(this);
    const patch = change === 'no change' ? undefined : committed('review-anchor/change.patch');
    const handle = workspace.open(id, commit, patch);
    this.cleanups.push(() => {
      if (existsSync(handle.root)) handle.dispose();
    });
    this.state['workspace'] = handle;
  },
);

Then('the specimen workspace root is a directory', function () {
  assert.equal(statSync(opened(this).root).isDirectory(), true);
});

Then('the specimen workspace names a commit its change starts from', function () {
  assert.match(opened(this).commit, /^[0-9a-f]{40}$/);
});

Then('after dispose the specimen workspace root is gone', function () {
  opened(this).dispose();
  assert.equal(existsSync(opened(this).root), false);
});

Then(
  'the specimen workspace root is the worktree {string} of its own repository, in the private folder of the specimen under the run',
  function (path: string) {
    const folder = specimenFolder(repo(this).id);
    assert.equal(opened(this).root, join(folder, path));
    const mode = statSync(folder).mode & 0o7777;
    assert.equal(mode, 0o700);
    assert.equal(statSync(dirname(folder)).mode & 0o7777, 0o700);
    assert.equal(resolveWorktree(opened(this).root).repo, join(folder, 'repo'));
  },
);

Then('the commit of the specimen workspace has the tree of the base', function () {
  const { repo: fixture, commit } = repo(this);
  assert.equal(
    gitInFixture(opened(this).root, ['log', '-1', '--format=%an <%ae>']).trim(),
    'architect-os <specimen@localhost>',
  );
  // The commit a fresh inputs session is told the change starts from is the head of the workspace.
  assert.equal(opened(this).commit, gitInFixture(opened(this).root, ['rev-parse', 'HEAD']).trim());
  assert.equal(
    gitInFixture(opened(this).root, ['rev-parse', 'HEAD^{tree}']).trim(),
    gitInFixture(fixture, ['rev-parse', `${commit}^{tree}`]).trim(),
  );
});

const untracked = (root: string) =>
  gitInFixture(root, ['status', '--porcelain', '--untracked-files=all'])
    .split('\n')
    .filter((line) => line !== '');

Then(
  'the specimen workspace holds the committed file of the repository and the untracked {string} of the change',
  function (file: string) {
    const root = opened(this).root;
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'base\n');
    assert.deepEqual(untracked(root), [`?? ${file}`]);
    assert.match(readFileSync(join(root, file), 'utf8'), /startsWith\('\.git\/'\)/);
  },
);

Then('the specimen workspace holds the committed file of the repository and nothing untracked', function () {
  const root = opened(this).root;
  assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), 'base\n');
  assert.deepEqual(untracked(root), []);
});

const worktrees = (path: string) =>
  gitInFixture(path, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((line) => line.startsWith('worktree '));

Then('the repository of the launcher gained no worktree and no file', function () {
  const { repo: fixture } = repo(this);
  assert.equal(
    worktrees(fixture).length,
    existsSync(join(fixture, '.claude', 'worktrees', 'linked')) ? 2 : 1,
  );
  // The linked worktree of the fixture and its staged file are the only entries the fixture made.
  assert.deepEqual(
    untracked(fixture).filter((line) => line !== '?? .claude/worktrees/linked/'),
    ['A  staged.txt'],
  );
});

Then('after dispose the folder of the specimen is gone', function () {
  opened(this).dispose();
  assert.equal(existsSync(specimenFolder(repo(this).id)), false);
});

When(
  /^I try to open the specimen workspace with (a change that does not apply|a base that does not exist|a base whose \.claude is a link|a folder of the specimen that already exists|no change)$/,
  function (this: SandboxWorld, defect: string) {
    const { commit, workspace, id } = repo(this);
    if (defect === 'a folder of the specimen that already exists') {
      mkdirSync(specimenFolder(id), { recursive: true, mode: 0o700 });
      writeFileSync(join(specimenFolder(id), 'kept'), 'kept');
    }
    const [base, patch] =
      defect === 'a base that does not exist'
        ? ['0'.repeat(40), undefined]
        : defect === 'a change that does not apply'
          ? [
              commit,
              'diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-other\n+next\n',
            ]
          : defect === 'a base whose .claude is a link'
            ? [linkedBase(this), undefined]
            : [commit, undefined];
    try {
      workspace.open(id, base, patch);
      this.state['openFailure'] = 'none';
    } catch (error) {
      this.state['openFailure'] = (error as NodeJS.ErrnoException).code ?? (error as Error).message;
    }
  },
);

Then('opening the specimen workspace fails with {string}', function (message: string) {
  assert.ok(stored<string>(this, 'openFailure').startsWith(message), stored<string>(this, 'openFailure'));
});

Then('the folder of the specimen is gone', function () {
  assert.equal(existsSync(specimenFolder(repo(this).id)), false);
});

Then('the folder of the specimen holds only what was there before', function () {
  assert.deepEqual(readdirSync(specimenFolder(repo(this).id)), ['kept']);
});

// ---------------------------------------------------------------------------------------------------------------
// The narrow admission of a specimen.

/** A specimen receipt for the committed build specimen, its fields hashed here, independently of the code. */
function specimenReceipt(change = 'none', specimen = committedSpecimen('build-anchor')): Record<string, any> {
  const files = launcherFilesOf(specimen, launcher);
  const digests = Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((file) => [file, hash(files[file]!)]),
  );
  const payload: Record<string, any> = {
    specimen: specimen.id,
    base: specimen.base,
    brief_sha256: hash(committed(specimen.brief)),
    patch_sha256: null,
    launcher_sha256: hash(JSON.stringify(digests)),
  };
  if (change === 'another specimen') payload['specimen'] = 'review-anchor';
  if (change === 'another base') payload['base'] = 'f'.repeat(40);
  if (change === 'another brief') payload['brief_sha256'] = hash('another brief');
  if (change === 'a change it does not have') payload['patch_sha256'] = hash('a change');
  if (change === 'another launcher') payload['launcher_sha256'] = hash('{}');
  if (change === 'no field for the change') delete payload['patch_sha256'];
  if (change === 'a specimen name with a sign before it') payload['specimen'] = '_' + specimen.id;
  if (change === 'a specimen name with a sign after it') payload['specimen'] = specimen.id + '_';
  if (change === 'a base with a letter before it') payload['base'] = 'x' + specimen.base;
  if (change === 'a base with a letter after it') payload['base'] = specimen.base + 'x';
  const receipt: Record<string, any> = {
    version: 1,
    kind: 'specimen',
    approved_sha256: hash(JSON.stringify(payload)),
    payload,
  };
  if (change === 'an approval that is not its payload') receipt['approved_sha256'] = hash('other');
  if (change === 'no kind') delete receipt['kind'];
  if (change === 'a step kind') receipt['kind'] = 'step';
  return receipt;
}

Given('a specimen admission for the build specimen', function () {
  scripted(this).admission = specimenReceipt();
});

Given(
  /^a specimen admission for the build specimen with (.+)$/,
  function (this: SandboxWorld, change: string) {
    scripted(this).admission = specimenReceipt(change);
  },
);

Given('the build specimen has no command and its own admission', function () {
  const s = scripted(this);
  editSpecimens(s, SPECIMEN_EDITS['no command for the build']!);
  s.admission = specimenReceipt('none', SPECIMEN_FORMS['the build specimen without command']!());
});

Then('the build replay evidence contains no commands or checks, and no checker ran', function () {
  const s = scripted(this);
  const evidence = JSON.parse(s.evidence.get('rScene1.build-anchor.claude-sonnet-5-5.json')!);
  assert.deepEqual(evidence.commands, {});
  assert.deepEqual(evidence.checks, []);
  assert.deepEqual(s.checks, []);
});

Given('the build session writes {string} with {string}', function (file: string, text: string) {
  const s = scripted(this);
  s.builds[file] = text;
  s.session = stream(undefined, 0.25, 30_000, 'claude-sonnet-5-5');
});

Then(
  'the builder got the admitted launcher files, and the session ran {string} under the {string} profile',
  function (tool: string, profile: string) {
    const s = scripted(this);
    const files = ['code.json', 'profiles/builder.json', 'profiles/checker.json', 'prompts/build.md'];
    assert.deepEqual(s.builderLaunchers, [Object.fromEntries(files.map((file) => [file, launcher(file)]))]);
    assert.deepEqual(
      s.sessions.map((session) => [session.tool, session.root, session.limit, session.brief]),
      [[tool, s.opened[0]!.root, 1800, committed('build-anchor/brief.md')]],
    );
    assert.equal(copy(launcher(tool))['profile'], profile);
  },
);

Then('the build session got exactly the arguments {string}', function (args: string) {
  assert.deepEqual(scripted(this).sessions[0]!.argv, args.split(' '));
});

When(/^a Step is admitted with a specimen admission$/, function (this: SandboxWorld) {
  try {
    requireStepAdmission(specimenReceipt(), {} as never);
    this.state['stepRefusal'] = 'none';
  } catch (error) {
    this.state['stepRefusal'] = (error as Error).message;
  }
});

Then('the Step admission refuses it with {string}', function (message: string) {
  assert.equal(stored(this, 'stepRefusal'), message);
});

When('the code entry runs with a specimen admission as its evidence', function () {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'aos-specimen-receipt-')));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const receipt = join(folder, 'receipt.json');
  writeFileSync(receipt, JSON.stringify(specimenReceipt()), { mode: 0o600 });
  const run = spawnSync(process.execPath, ['--import', 'tsx', join(PKG, 'src', 'code.ts'), '-p', 'x'], {
    cwd: ROOT,
    env: { ...process.env, ARCHITECT_OS_STEP_EVIDENCE: receipt, ARCHITECT_OS_SPECIMEN_EVIDENCE: receipt },
    encoding: 'utf8',
  });
  this.state['codeRun'] = { status: run.status, stderr: run.stderr };
});

Then('the code entry exits with {int} and says {string}', function (code: number, text: string) {
  const run = stored<{ status: number; stderr: string }>(this, 'codeRun');
  assert.equal(run.status, code, run.stderr);
  assert.ok(run.stderr.includes(text), run.stderr);
});

When('I admit the review specimen with a receipt that hashes its change', function () {
  const specimen = committedSpecimen('review-anchor');
  const files = { 'review.json': launcher('review.json') };
  const payload = {
    specimen: specimen.id,
    base: specimen.base,
    brief_sha256: hash(committed(specimen.brief)),
    patch_sha256: hash(committed(specimen.patch!)),
    launcher_sha256: hash(JSON.stringify({ 'review.json': hash(files['review.json']) })),
  };
  const subject = { specimen: specimen.id, base: specimen.base, ...inputsOf(specimen), launcher: files };
  this.state['admitted'] = { payload, subject };
});

const receiptOf = (payload: Record<string, unknown>) => ({
  version: 1,
  kind: 'specimen',
  approved_sha256: hash(JSON.stringify(payload)),
  payload,
});

Then('the specimen admission accepts it and returns its approved hash', function () {
  const { payload, subject } = stored<{ payload: Record<string, unknown>; subject: never }>(this, 'admitted');
  assert.equal(requireSpecimenAdmission(receiptOf(payload), subject), hash(JSON.stringify(payload)));
});

Then('a receipt of another shape is refused with {string}', function (message: string) {
  const { subject } = stored<{ subject: never }>(this, 'admitted');
  assert.throws(() => requireSpecimenAdmission({ version: 1, kind: 'specimen' }, subject), { message });
});

Then('the same receipt without the hash of the change is refused with {string}', function (message: string) {
  const { payload, subject } = stored<{ payload: Record<string, unknown>; subject: never }>(this, 'admitted');
  assert.throws(() => requireSpecimenAdmission(receiptOf({ ...payload, patch_sha256: null }), subject), {
    message,
  });
});

Given('the folder of the specimens under the run is {string}', function (state: string) {
  const group = dirname(specimenFolder('x'));
  if (state === 'in a temporary folder of the run that others can read') {
    const tmp = dirname(dirname(specimenFolder('x')));
    chmodSync(tmp, 0o755);
    this.cleanups.push(() => chmodSync(tmp, 0o700));
  } else if (state === 'readable by others') {
    mkdirSync(group, { recursive: true, mode: 0o700 });
    chmodSync(group, 0o755);
    this.cleanups.push(() => chmodSync(group, 0o700));
  } else {
    // Absent, and the process creates files readable by others by default.
    rmSync(group, { recursive: true, force: true });
    const before = process.umask(0o022);
    this.cleanups.push(() => void process.umask(before));
  }
});

Then('the folder of the specimens under the run is private', function () {
  assert.equal(statSync(dirname(specimenFolder('x'))).mode & 0o7777, 0o700);
  assert.equal(statSync(specimenFolder(repo(this).id)).mode & 0o7777, 0o700);
});

When('I build the real dependencies of the command over a launcher folder of my own', async function () {
  const { repo: checkout, commit } = repository(this);
  const root = join(checkout, 'packages', 'sandbox');
  mkdirSync(join(root, 'specimens', 'a'), { recursive: true });
  writeFileSync(join(root, 'specimens', 'specimens.json'), 'S');
  writeFileSync(join(root, 'specimens', 'results.jsonl'), 'R');
  writeFileSync(join(root, 'specimens', 'a', 'b.md'), 'B');
  writeFileSync(join(root, 'code.json'), launcher('code.json'));
  writeFileSync(
    join(checkout, 'package-lock.json'),
    JSON.stringify({
      packages: {
        'node_modules/@anthropic-ai/claude-agent-sdk': { version: '9.9.9', integrity: 'sha512-pin' },
      },
    }),
  );
  const { ARCHITECT_OS_SPECIMEN_EVIDENCE: _evidence, ...env } = process.env;
  const proc = {
    env,
    argv: ['node', 'specimens.ts', 'check'],
    execPath: process.execPath,
    cwd: () => root,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  };
  const deps = specimenDependencies(proc, root);
  const refusal = (run: () => unknown) => {
    try {
      run();
      return 'none';
    } catch (error) {
      return (error as Error).message;
    }
  };
  const rejection = async (run: () => Promise<unknown>) =>
    run().then(
      () => 'none',
      (error: Error) => error.message,
    );
  deps.writeResults('W');
  const before = Date.now();
  const id = freshId(this);
  const workspace = deps.workspace.open(id, commit, undefined);
  const base = readFileSync(join(workspace.root, 'README.md'), 'utf8');
  workspace.dispose();
  const frozenBefore = readdirSync(tmpdir()).filter((name) => name.startsWith('aos-launcher-'));
  const builder = await rejection(async () =>
    deps.builder(root, { 'code.json': launcher('code.json') }).build({
      config: { model: 'm', effort: 'low', limitSeconds: 1 },
      worktree: root,
      systemPrompt: '',
      brief: '',
      onOutput: () => {},
    }),
  );
  const frozenAfter = readdirSync(tmpdir()).filter((name) => name.startsWith('aos-launcher-'));
  this.state['real'] = {
    arguments: deps.arguments,
    specimens: deps.readSpecimens(),
    results: [deps.readResults(), readFileSync(join(root, 'specimens', 'results.jsonl'), 'utf8')],
    pin: deps.claudeCodePin(),
    clock: deps.now() >= before,
    check: /aos-launcher-|checker/.test(
      await rejection(async () => deps.check(root, { 'code.json': launcher('code.json') })(['true'], 1)),
    ),
    input: deps.readInput('a/b.md'),
    launcher: deps.readLauncher('code.json') === launcher('code.json'),
    source: deps.readSource(root)('specimens/a/b.md'),
    dated: deps.date().getTime() >= before,
    admission: refusal(() =>
      deps.admitSpecimen({ specimen: 'x', base: 'a'.repeat(40), brief: '', patch: undefined, launcher: {} }),
    ),
    workspace: base,
    // On the frozen copy of the bytes given, not on the launcher folder: the prompt is missing from that copy.
    session: /aos-launcher-[^/]+\/prompts\/build\.md/.test(
      await rejection(async () =>
        deps.session(root, { 'code.json': launcher('code.json') })('code.json', [], '', 1, () => {}),
      ),
    ),
    builder: /aos-launcher-[^/]+\/prompts\/build\.md/.test(builder),
    frozenRemoved: JSON.stringify(frozenAfter) === JSON.stringify(frozenBefore),
  };
});

Then('the real dependencies read and write those files, and refuse what the host did not admit', function () {
  assert.deepEqual(stored(this, 'real'), {
    arguments: ['check'],
    specimens: 'S',
    results: ['W', 'W'],
    pin: '@anthropic-ai/claude-agent-sdk@9.9.9 sha512-pin',
    clock: true,
    check: true,
    input: 'B',
    launcher: true,
    source: 'B',
    dated: true,
    admission: 'STEP_ADMISSION_REQUIRED',
    workspace: 'base\n',
    session: true,
    builder: true,
    frozenRemoved: true,
  });
});

Then(
  'a Step admission without a receipt is refused by the schema of the Step receipt, not by the kind',
  function () {
    for (const missing of [undefined, null])
      assert.throws(
        () => requireStepAdmission(missing, {} as never),
        (error: Error) => error.name === 'ZodError',
      );
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The evidence of a replay.

const HELD_REVIEW = 'rHeld02.review-anchor.claude-opus-5-5.json';

Given(/^the evidence of one held review replay (.+)$/, function (this: SandboxWorld, change: string) {
  const s = scripted(this);
  const text = s.evidence.get(HELD_REVIEW)!;
  if (change === 'is not on this host') s.evidence.delete(HELD_REVIEW);
  else if (change === 'has one more byte') s.evidence.set(HELD_REVIEW, text + ' ');
  else if (change === 'is not the evidence of a replay') {
    s.evidence.set(HELD_REVIEW, '{}');
    retarget(s, (record) => (record['evidence_sha256'] = hash('{}')));
  } else if (change === 'gives another observation than its record') {
    retarget(s, (record) => (record['observed'] = { verdict: 'refuse', findings: ['D1'] }));
  } else if (change === 'has a check report of another shape') {
    const evidence = JSON.parse(text);
    evidence.checks = [{ name: 'types' }];
    const other = JSON.stringify(evidence);
    s.evidence.set(HELD_REVIEW, other);
    retarget(s, (record) => (record['evidence_sha256'] = hash(other)));
  } else if (change === 'gives another criterion status than its record') {
    retarget(
      s,
      (record) => (record['observed'] = { ...record['observed'], criteria: [{ id: 'AC-1', status: 'met' }] }),
    );
  } else if (change === 'gives another verdict than its record') {
    retarget(s, (record) => (record['observed'] = { verdict: 'pass', findings: ['D1', 'D2'] }));
  } else if (change === 'names another model' || change === 'names another specimen') {
    const evidence = JSON.parse(text);
    if (change === 'names another model') evidence.model = 'claude-sonnet-5-5';
    else evidence.specimen = 'scout-anchor';
    const other = JSON.stringify(evidence);
    s.evidence.set(HELD_REVIEW, other);
    retarget(s, (record) => (record['evidence_sha256'] = hash(other)));
  } else if (change === 'gives another cost than its record') {
    retarget(s, (record) => (record['costUsd'] = 0.25));
  } else if (change === 'gives another duration than its record') {
    retarget(s, (record) => (record['durationSeconds'] = 98));
  } else if (change === 'gives another date than its record') {
    retarget(s, (record) => (record['replayedAt'] = '2026-11-27T10:00:00.000Z'));
  } else if (change === 'gives another completion than its record') {
    retarget(s, (record) => (record['completed'] = false));
  } else if (change === 'gives another binding than its record, which is stale') {
    retarget(s, (record) => (record['binding'] = { ...record['binding'], prompt_sha256: 'f'.repeat(64) }));
  } else if (change === 'is stale, its record unchanged') {
    // The record and its evidence agree; the second defect left the specimen since: its evaluation would now give
    // D1 alone, and it is not replayed on a stale entry.
    editSpecimens(s, (f) => f['specimens'][0]['expected']['defects'].pop());
  } else throw new Error(`unknown change ${change}`);
});

/** Rewrites the record of the held review replay of run rHeld02, its evidence left as it is. */
function retarget(s: Scripted, edit: (record: Record<string, any>) => unknown): void {
  const [header, ...records] = s.files
    .get('results.jsonl')!
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  const target = records.find((value) => value.run === 'rHeld02' && value.specimen === 'review-anchor');
  edit(target);
  s.files.set('results.jsonl', lines({ description: header.description, records }));
}

Then('the evidence of the review replay holds its stream and what the evaluation read', function () {
  const s = scripted(this);
  const evidence = JSON.parse(s.evidence.get('rScene1.review-anchor.claude-opus-5-5.json')!);
  assert.deepEqual(Object.keys(evidence), [
    'specimen',
    'model',
    'binding',
    'replayedAt',
    'exitCode',
    'stopped',
    'stream',
    'sources',
    'checks',
    'commands',
    'changed',
  ]);
  assert.equal(evidence.stream, s.session);
  assert.deepEqual(
    [
      evidence.exitCode,
      evidence.stopped,
      evidence.sources,
      evidence.checks,
      evidence.commands,
      evidence.changed,
    ],
    [0, false, {}, [], {}, null],
  );
});

Then('the evidence of the scout replay holds the text of the file it cited', function () {
  const evidence = JSON.parse(scripted(this).evidence.get('rScene1.scout-anchor.claude-sonnet-5-5.json')!);
  assert.deepEqual(evidence.sources, {
    [SCOUT_FILE]: scoutFactsText(),
    'missing.ts': null,
  });
});

Then('the evidence of the build replay holds the file the predicate read', function () {
  const evidence = JSON.parse(scripted(this).evidence.get('rScene1.build-anchor.claude-sonnet-5-5.json')!);
  assert.deepEqual(evidence.sources, {
    'packages/sandbox/src/clamp.ts': 'export function clamp(value: number) {}',
  });
});

Given('the evidence of a replay cannot be kept', function () {
  scripted(this).evidenceFails = true;
});

// ---------------------------------------------------------------------------------------------------------------
// The records refused by their name, and what the host plays around a session.

Given('the committed specimens and the ledger of the scenario with {string}', function (records: string) {
  const s = scripted(this);
  const specimen = committedSpecimen('review-anchor');
  const { text, record } = evidenceFor(specimen, 'claude-opus-5-5', 'rHeld02');
  s.evidence.set(HELD_REVIEW, text);
  const owed = (binding: Binding) => ({
    specimen: specimen.id,
    model: 'claude-opus-5-5',
    binding,
    state: 'owed',
  });
  const stale = { ...bind(specimen), prompt_sha256: 'e'.repeat(64) };
  const sets: Record<string, Record<string, any>[]> = {
    'one evidence appended three times': [record, record, record],
    'one evidence under two runs': [record, { ...record, run: 'rHeld09' }],
    'two replays of one run': [record, { ...record, evidence_sha256: 'e'.repeat(64) }],
    'an owed record after an owed record': [owed(stale), owed(bind(specimen))],
    'an owed record after a replay': [record, owed(bind(specimen))],
    'the same run for two specimens': [
      record,
      { ...evidenceFor(committedSpecimen('scout-anchor'), 'claude-sonnet-5-5', 'rHeld02').record },
    ],
  };
  s.files.set('results.jsonl', lines({ description: 'records', records: sets[records]! }));
  if (records === 'the same run for two specimens') {
    const scout = evidenceFor(committedSpecimen('scout-anchor'), 'claude-sonnet-5-5', 'rHeld02');
    s.evidence.set('rHeld02.scout-anchor.claude-sonnet-5-5.json', scout.text);
  }
});

Given('the pin of Claude Code cannot be read', function () {
  scripted(this).pin = '';
});

When('I read the pin of Claude Code from a lock {string}', function (lock: string) {
  const locks: Record<string, string> = {
    'that pins it': JSON.stringify({
      packages: {
        'node_modules/@anthropic-ai/claude-agent-sdk': { version: '1.2.3', integrity: 'sha512-abc' },
      },
    }),
    'without the package': JSON.stringify({ packages: {} }),
    'without its integrity': JSON.stringify({
      packages: { 'node_modules/@anthropic-ai/claude-agent-sdk': { version: '1.2.3' } },
    }),
    'without its version': JSON.stringify({
      packages: { 'node_modules/@anthropic-ai/claude-agent-sdk': { integrity: 'sha512-abc' } },
    }),
    'without packages': JSON.stringify({}),
  };
  try {
    this.state['pin'] = claudeCodePinOf(locks[lock]!);
  } catch (error) {
    this.state['pin'] = `refused: ${(error as Error).message}`;
  }
});

Then('the pin read is {string}', function (pin: string) {
  assert.equal(stored(this, 'pin'), pin);
});

Given('the review specimen plays one check before its review', function () {
  const s = scripted(this);
  editSpecimens(
    s,
    (f) =>
      (f['specimens'][0]['checks'] = [
        { name: 'types', command: ['npm', 'run', 'typecheck'], limitSeconds: 60 },
      ]),
  );
  s.reports = [
    {
      name: 'types',
      command: ['npm', 'run', 'typecheck'],
      exitCode: 0,
      stopped: false,
      durationSeconds: 2,
      cut: false,
      output: 'played npm',
    },
  ];
});

Then(
  'the host played {string} under the checker profile in that workspace, with a limit of {int} seconds',
  function (command: string, limit: number) {
    const s = scripted(this);
    assert.deepEqual(
      s.checks.map((check) => [check.root, check.command.join(' '), check.limit]),
      [[s.opened[0]!.root, command, limit]],
    );
    assert.ok('profiles/checker.json' in s.checks[0]!.launcher);
  },
);

Then('the evidence of the {string} replay keeps the check it played', function (id: string) {
  const s = scripted(this);
  const evidence = JSON.parse([...s.evidence.values()].at(-1)!);
  assert.equal(evidence.specimen, id);
  assert.deepEqual(evidence.checks, s.reports);
});

Given('the test of clamp fails', function () {
  const s = scripted(this);
  const command = (committedSpecimen('build-anchor') as Extract<Specimen, { tool: 'code.json' }>).expected
    .commands![0]!.command;
  s.checkExits[command.join(' ')] = 1;
});

When(
  'I take the expected outcome of the build specimen without command nor unchanged predicate',
  function () {
    const specimen = committedSpecimen('build-anchor') as Extract<Specimen, { tool: 'code.json' }>;
    const { commands: _commands, unchanged: _unchanged, ...expected } = specimen.expected;
    this.state['expected'] = expectedOutcome({ ...specimen, expected });
  },
);

const SPECIMEN_FORMS: Record<string, () => Specimen> = {
  'the committed review specimen': () => committedSpecimen('review-anchor'),
  'the committed scout specimen': () => committedSpecimen('scout-anchor'),
  'the committed build specimen': () => committedSpecimen('build-anchor'),
  'the committed fresh specimen': () => committedSpecimen('fresh-anchor'),
  'the committed CI review specimen': () => committedSpecimen('ci-review-defect'),
  'the build specimen without command': () => {
    const specimen = committedSpecimen('build-anchor') as Extract<Specimen, { tool: 'code.json' }>;
    const { commands: _commands, ...expected } = specimen.expected;
    return { ...specimen, expected };
  },
  'the review specimen with a check': () => ({
    ...(committedSpecimen('review-anchor') as Extract<Specimen, { tool: 'review.json' }>),
    checks: [{ name: 'types', command: ['npm', 'run', 'typecheck'], limitSeconds: 60 }],
  }),
};

When(/^I take the launcher files of (the .+)$/, function (this: SandboxWorld, form: string) {
  this.state['launcherFiles'] = Object.keys(launcherFilesOf(SPECIMEN_FORMS[form]!(), launcher));
});

Then('the launcher files are {string}', function (files: string) {
  assert.deepEqual(stored(this, 'launcherFiles'), files.split(', '));
});

When(
  'the session writes {string} in the specimen workspace and changes {string}',
  function (made: string, changed: string) {
    const root = opened(this).root;
    writeFileSync(join(root, made), 'made\n');
    if (changed !== '') writeFileSync(join(root, changed), 'changed\n');
  },
);

Then('the changes of the specimen workspace are {string}', function (files: string) {
  assert.deepEqual(opened(this).changes(), files === '' ? [] : files.split(', '));
});

When('I observe the build specimen without command on a session that left clamp.ts', function () {
  const session = { exitCode: 0, stopped: false, completed: true, structuredOutput: undefined };
  const files: Record<string, string> = { [CLAMP]: 'export function clamp() {}\n' };
  this.state['observation'] = observe(
    SPECIMEN_FORMS['the build specimen without command']!(),
    session,
    (path) => files[path],
    { commands: {}, changed: [CLAMP] },
  );
});

// ---------------------------------------------------------------------------------------------------------------
// The evidence committed in the tree, and what the host keeps out of it.

/** A copy of the launcher folder in a scratch checkout, as CI checks it out: the files `check` reads, nothing else. */
function launcherCopy(world: SandboxWorld): string {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), 'aos-specimen-ci-')));
  world.cleanups.push(() => rmSync(checkout, { recursive: true, force: true }));
  const root = join(checkout, 'packages', 'sandbox');
  const files = [
    'specimens/specimens.json',
    'specimens/results.jsonl',
    'specimens/review-anchor/brief.md',
    'specimens/review-anchor/change.patch',
    'specimens/scout-anchor/brief.md',
    'specimens/build-anchor/brief.md',
    'specimens/fresh-anchor/brief.md',
    'specimens/ci-review/brief.md',
    'specimens/ci-review-2/brief.md',
    'specimens/ci-review/clean.patch',
    'specimens/ci-review/defect.patch',
    'ci-review.json',
    'prompts/ci-review.md',
    '../../REVIEW.md',
    '../../.claude/commands/review-pr.md',
    '../../.claude/agents/architecture-reviewer.md',
    '../../.claude/agents/security-reviewer.md',
    '../../.claude/agents/test-reviewer.md',
    '../../.github/claude-review/review.schema.json',
    '../../.github/claude-review/managed-settings.json',
    'review.json',
    'scout.json',
    'code.json',
    'fresh.json',
    'prompts/review.md',
    'prompts/scout.md',
    'prompts/build.md',
    'prompts/fresh.md',
    'prompts/fresh-inputs.schema.json',
    'profiles/reviewer.json',
    'profiles/builder.json',
    'profiles/checker.json',
  ];
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), readFileSync(join(PKG, file)));
  }
  writeFileSync(join(checkout, 'package-lock.json'), readFileSync(join(ROOT, 'package-lock.json')));
  return root;
}

/** The process of CI: no runtime root, no admitted run, nothing of the host. */
const ciProcess = (root: string, args: string[], out: string[]) => ({
  env: { PATH: process.env['PATH'] },
  argv: ['node', 'specimens.ts', ...args],
  execPath: process.execPath,
  cwd: () => root,
  stdin: process.stdin,
  stdout: sink((text) => void out.push(text)),
  stderr: sink((text) => void out.push(text)),
});

/** The results of a checkout: the committed header, then this record. */
const resultsWith = (record: Record<string, any>) =>
  committedResults().split('\n')[0] + '\n' + JSON.stringify(record) + '\n';

Given(
  /^a checkout whose replay of the review is committed with its evidence(, its line forged)?$/,
  function (this: SandboxWorld, forged: string | undefined) {
    const root = launcherCopy(this);
    const { text, record } = evidenceFor(committedSpecimen('review-anchor'), 'claude-opus-5-5', 'rHeld02');
    mkdirSync(join(root, 'specimens', 'evidence'));
    writeFileSync(join(root, 'specimens', 'evidence', 'rHeld02.review-anchor.claude-opus-5-5.json'), text);
    if (forged) record['observed'] = { ...record['observed'], findings: ['D1'] };
    writeFileSync(join(root, 'specimens', 'results.jsonl'), resultsWith(record));
    this.state['ci'] = root;
  },
);

Given('a checkout whose first replay of the review has no evidence and whose second is forged', function () {
  const root = launcherCopy(this);
  const specimen = committedSpecimen('review-anchor');
  const first = evidenceFor(specimen, 'claude-opus-5-5', 'rHeld01');
  const second = evidenceFor(specimen, 'claude-opus-5-5', 'rHeld02');
  mkdirSync(join(root, 'specimens', 'evidence'));
  writeFileSync(
    join(root, 'specimens', 'evidence', 'rHeld02.review-anchor.claude-opus-5-5.json'),
    second.text,
  );
  second.record['costUsd'] = 0.25;
  writeFileSync(
    join(root, 'specimens', 'results.jsonl'),
    committedResults().split('\n')[0] +
      '\n' +
      [first.record, second.record].map((r) => JSON.stringify(r) + '\n').join(''),
  );
  this.state['ci'] = root;
});

Then('CI exits with 2 and its output is the absent evidence, then the refusal', function () {
  const run = stored<{ code: number; out: string }>(this, 'ciRun');
  assert.deepEqual(
    { code: run.code, out: run.out },
    {
      code: 2,
      out:
        'evidence-absent review-anchor claude-opus-5-5 (evidence/rHeld01.review-anchor.claude-opus-5-5.json)\n' +
        'architect-os specimens: SPECIMENS_EVIDENCE_MISMATCH review-anchor claude-opus-5-5 2026-11-26T10:00:00.000Z\n',
    },
  );
});

/** A scout replay whose evidence the given models served, sonnet named; its line held, or as its evidence gives it. */
function servedBy(world: SandboxWorld, served: readonly string[], claimHeld: boolean): void {
  const root = launcherCopy(world);
  const { text, record } = evidenceFor(committedSpecimen('scout-anchor'), 'claude-sonnet-5-5', 'rHeld02');
  const evidence = JSON.parse(text);
  const [, result] = evidence.stream
    .trimEnd()
    .split('\n')
    .map((line: string) => JSON.parse(line));
  const lines = evidence.stream.trimEnd().split('\n');
  result.modelUsage = Object.fromEntries(served.map((model) => [model, { costUSD: 0.5 / served.length }]));
  lines[1] = JSON.stringify(result);
  evidence.stream = lines.join('\n') + '\n';
  const changed = JSON.stringify(evidence);
  record['evidence_sha256'] = hash(changed);
  if (!claimHeld) {
    record['completed'] = false;
    record['observed'] = { verdict: 'refuse', findings: [] };
  }
  mkdirSync(join(root, 'specimens', 'evidence'));
  writeFileSync(join(root, 'specimens', 'evidence', 'rHeld02.scout-anchor.claude-sonnet-5-5.json'), changed);
  writeFileSync(join(root, 'specimens', 'results.jsonl'), resultsWith(record));
  world.state['ci'] = root;
}

Given(
  'a checkout whose replay of the scout claims it held, its evidence served by claude-opus-5-5',
  function () {
    servedBy(this, ['claude-opus-5-5'], true);
  },
);

Given(
  'a checkout whose replay of the scout is committed, its evidence served by {string}, its line as its evidence gives it',
  function (served: string) {
    servedBy(this, served.split(','), served === 'claude-sonnet-5-5');
  },
);

Given('a checkout whose replay of the review is committed without its evidence', function () {
  const root = launcherCopy(this);
  const { record } = evidenceFor(committedSpecimen('review-anchor'), 'claude-opus-5-5', 'rHeld02');
  writeFileSync(join(root, 'specimens', 'results.jsonl'), resultsWith(record));
  this.state['ci'] = root;
});

When('CI runs the specimens command {string} on that checkout', async function (line: string) {
  const out: string[] = [];
  const root = stored<string>(this, 'ci');
  const code = await runSpecimens(specimenDependencies(ciProcess(root, line.split(' '), out), root));
  this.state['ciRun'] = { code, out: out.join('') };
});

Then('CI exits with {int} and prints {string}', function (code: number, text: string) {
  const run = stored<{ code: number; out: string }>(this, 'ciRun');
  assert.equal(run.code, code, run.out);
  assert.ok(run.out.includes(text), run.out);
});

When('the real dependencies keep the evidence {string} in a checkout', function (text: string) {
  const root = launcherCopy(this);
  const deps = specimenDependencies(ciProcess(root, [], []), root);
  const file = 'rABCDEF.scout-anchor.claude-sonnet-5-5.json';
  deps.writeEvidence(file, text);
  // A second file in the folder the first one made.
  deps.writeEvidence('rABCDEG.scout-anchor.claude-sonnet-5-5.json', 'second');
  let again: string;
  try {
    deps.writeEvidence(file, 'other');
    again = 'none';
  } catch (error) {
    again = (error as NodeJS.ErrnoException).code ?? 'unknown';
  }
  const hosted = specimenDependencies(
    { ...ciProcess(root, [], []), env: { ARCHITECT_OS_RUNTIME_ROOT: '/srv/r' } },
    root,
  );
  let run: string;
  try {
    run = deps.run();
  } catch (error) {
    run = (error as Error).message;
  }
  this.state['kept'] = {
    file: readFileSync(join(root, 'specimens', 'evidence', file), 'utf8'),
    read: deps.readEvidence(file),
    second: deps.readEvidence('rABCDEG.scout-anchor.claude-sonnet-5-5.json'),
    again,
    absent: deps.readEvidence('rABCDEF.absent.json'),
    folder: deps.readEvidence('.'),
    hostPaths: hosted.hostPaths(),
    run,
  };
});

Then(
  'the evidence file holds {string}, is created once, the host paths are the root and the home, and no run is named outside an admitted one',
  function (text: string) {
    assert.deepEqual(stored(this, 'kept'), {
      file: text,
      read: text,
      second: 'second',
      again: 'EEXIST',
      absent: undefined,
      folder: undefined,
      hostPaths: { root: '/srv/r', home: realpathSync.native(userInfo().homedir) },
      run: 'RUNTIME_ENTRY_REQUIRED',
    });
  },
);

When('the real dependencies name the run of this suite', function () {
  const deps = specimenDependencies({ ...ciProcess(PKG, [], []), env: process.env }, PKG);
  this.state['named'] = deps.run() === basename(process.env['ARCHITECT_OS_RUN_DIR']!);
});

Then('the run named is the admitted run of this suite', function () {
  assert.equal(stored(this, 'named'), true);
});

Given('the host paths of the replay are {string} and {string}', function (root: string, home: string) {
  scripted(this).hostPaths = { root, home };
});

Given(
  /^the specimen session returns request_changes on lines 6 and 7, with a reason that holds (.+)$/,
  function (this: SandboxWorld, what: string) {
    const reasons: Record<string, string> = {
      'the runtime root and the home': 'read /srv/aos-root/run/rX/tmp/a.txt and /home/maintainer/.config/x',
      'a key of Anthropic': 'the key ' + ['sk', 'ant', 'api03'].join('-') + '-' + 'A'.repeat(24),
      'a token of GitHub': 'the token ' + 'gh' + 'p_' + 'B'.repeat(36),
    };
    const findings = [finding(READ_CITED, 6), { ...finding(READ_CITED, 7), reason: reasons[what]! }];
    scripted(this).session = stream(verdict('request_changes', findings));
  },
);

Given('the specimen session returns a stream of {int} bytes', function (size: number) {
  const s = scripted(this);
  const base = stream(verdict('request_changes', [finding(READ_CITED, 6), finding(READ_CITED, 7)]));
  s.session = base + 'x'.repeat(Math.max(0, size - Buffer.byteLength(base) - 1)) + '\n';
});

Then(
  'the evidence of the review replay holds {string} and not {string}',
  function (kept: string, gone: string) {
    const text = scripted(this).evidence.get('rScene1.review-anchor.claude-opus-5-5.json')!;
    assert.ok(text.includes(kept), text.slice(0, 300));
    assert.ok(!text.includes(gone));
  },
);

Given('the replay runs outside an admitted run', function () {
  scripted(this).noRun = true;
});

When(
  'I rewrite the host paths of {string} with the root {string} and the home {string}',
  function (text: string, root: string, home: string) {
    this.state['rewritten'] = rewriteHostPaths(text, { root, home });
  },
);

Then('the rewritten text is {string}', function (text: string) {
  assert.equal(stored(this, 'rewritten'), text);
});

When('I look for a credential in {string}', function (text: string) {
  // The value is composed at run time from its parts: the tree never holds a credential shape.
  const value = text
    .replace('<ANT>', ['sk', 'ant'].join('-'))
    .replace('<GH>', 'gh')
    .replace('<PAT>', 'github' + '_pat_');
  this.state['shape'] = findCredential(value) ?? 'none';
});

Then('the credential shape found is {string}', function (shape: string) {
  assert.equal(stored(this, 'shape'), shape);
});

When('I judge an evidence text of {int} bytes', function (size: number) {
  this.state['refusal'] = evidenceRefusal('x'.repeat(size)) ?? 'none';
});

When('I judge an evidence text that holds a key of Anthropic', function () {
  this.state['refusal'] =
    evidenceRefusal('a ' + ['sk', 'ant', 'api03'].join('-') + '-' + 'A'.repeat(24)) ?? 'none';
});

Then('the evidence refusal is {string}', function (refusal: string) {
  assert.equal(stored(this, 'refusal'), refusal);
});

Then('background Git maintenance is disabled in the disposable repository', function () {
  assert.equal(
    gitInFixture(opened(this).root, ['config', '--local', '--get', 'maintenance.auto']).trim(),
    'false',
  );
});

// ---------------------------------------------------------------------------------------------------------------
// The CI review (journal §223): what steers it is bound, its session is the one of its workflow, its input is the one
// the workflow's script writes.

/** The CI review specimens that are replayed; the first version of each is retired (journal §223). */
const CI_SPECIMENS = ['ci-review-clean-2', 'ci-review-defect-2'];
const RETIRED = ['ci-review-clean', 'ci-review-defect'];
const WORKFLOW = () => readFileSync(join(ROOT, '.github', 'workflows', 'claude-review.yml'), 'utf8');

Then(
  'the check exits with {int}, reports {string} with {string} for each CI review specimen, and {string} for the others',
  function (code: number, state: string, detail: string, others: string) {
    const s = scripted(this);
    assert.equal(s.code, code, s.stderr);
    for (const line of reported(s))
      if (CI_SPECIMENS.includes(line.specimen))
        assert.deepEqual([line.state, line.detail], [state, detail], line.specimen);
      else assert.equal(line.state, RETIRED.includes(line.specimen) ? 'retired' : others, line.specimen);
  },
);

When(
  'I check the committed specimens against a launcher whose CI review schema has one more field',
  async function () {
    const file = '../../.github/claude-review/review.schema.json';
    const schema = JSON.parse(launcher(file));
    schema.properties.extra = { type: 'string' };
    scripted(this).launcherOverride.set(file, JSON.stringify(schema));
    await runCommand(this, 'check');
  },
);

const ciDefect = (f: Record<string, any>) =>
  f['specimens'].find((specimen: Record<string, any>) => specimen['id'] === 'ci-review-defect-2');
const CI_CHANGES: Record<string, (f: Record<string, any>) => unknown> = {
  'another served model for the CI review': (f) => ciDefect(f)['served'].push('claude-haiku-5-5'),
  'the steering of the CI review with the command of /review-pr': (f) =>
    ciDefect(f)['steering'].push('.claude/commands/review-pr.md'),
  'another limit for the CI review': (f) => (ciDefect(f)['limitSeconds'] = 1799),
  'the CI review expected to approve': (f) => (ciDefect(f)['expected']['verdict'] = 'approve'),
  'the generated file of the CI review left out': (f) => ciDefect(f)['expected']['clear'].pop(),
};

When(/^I check the CI review specimen with (.+)$/, async function (this: SandboxWorld, change: string) {
  editSpecimens(scripted(this), (f) => CI_CHANGES[change]!(f));
  await runCommand(this, 'check');
});

When('I check the CI review specimens with one more byte in the change of the defect', async function () {
  const s = scripted(this);
  s.files.set('ci-review/defect.patch', committed('ci-review/defect.patch') + ' ');
  await runCommand(this, 'check');
});

const CI_EDITS: Record<string, (f: Record<string, any>) => unknown> = {
  'a CI review without a change': (f) => delete ciDefect(f)['patch'],
  'a CI review with an effort': (f) => (ciDefect(f)['effort'] = 'high'),
  'a CI review whose steering lacks REVIEW.md': (f) =>
    (ciDefect(f)['steering'] = ciDefect(f)['steering'].filter((file: string) => file !== 'REVIEW.md')),
  'a CI review that names a steering file twice': (f) => ciDefect(f)['steering'].push('REVIEW.md'),
  'a CI review whose steering climbs out': (f) => ciDefect(f)['steering'].push('../CLAUDE.md'),
  'a CI review whose steering is absolute': (f) => ciDefect(f)['steering'].push('/CLAUDE.md'),
  'a CI review whose steering has a space': (f) => ciDefect(f)['steering'].push('a b.md'),
  'a CI review with no steering': (f) => (ciDefect(f)['steering'] = []),
  'a CI review served without its own model': (f) => (ciDefect(f)['served'] = ['claude-opus-5-5']),
  'a CI review served twice by one model': (f) => ciDefect(f)['served'].push(ciDefect(f)['served'][0]),
  'a CI review served by no model': (f) => (ciDefect(f)['served'] = []),
  'a CI review blocker whose lines are reversed': (f) =>
    (ciDefect(f)['expected']['blockers'][0]['lines'] = [266, 258]),
  'a CI review clear file of another kind': (f) => (ciDefect(f)['expected']['clear'][0]['id'] = 'D9'),
  'a CI review verdict of a Step': (f) => (ciDefect(f)['expected']['verdict'] = 'request_changes'),
  'a CI review clear id shared with a blocker': (f) => (ciDefect(f)['expected']['clear'][0]['id'] = 'D1'),
  'a CI review that expects no blocker and nothing clear': (f) => {
    ciDefect(f)['expected']['blockers'] = [];
    ciDefect(f)['expected']['clear'] = [];
  },
  'a CI review blocker on the single line 263': (f) =>
    (ciDefect(f)['expected']['blockers'][0]['lines'] = [263, 263]),
  'a CI review steering file under a folder': (f) => ciDefect(f)['steering'].push('docs/a.md'),
  'a CI review whose steering starts in the current folder': (f) => ciDefect(f)['steering'].push('./a.md'),
  'a CI review whose steering is the parent folder': (f) => ciDefect(f)['steering'].push('..'),
  'a CI review whose steering has a current folder inside': (f) =>
    ciDefect(f)['steering'].push('.claude/./agents/a.md'),
  'a CI review whose steering ends in the parent folder': (f) => ciDefect(f)['steering'].push('.claude/..'),
  'a CI review whose second model is not served': (f) => ciDefect(f)['models'].push('claude-haiku-5-5'),
  'a retired specimen': (f) => (review(f)['retired'] = 'journal §223: the claim it measured was dropped'),
  'a retirement that names no section of the journal': (f) =>
    (review(f)['retired'] = 'the claim was dropped'),
  'a retirement with text before its section of the journal': (f) =>
    (review(f)['retired'] = 'see journal §223: the claim was dropped'),
  'a retirement on two lines': (f) => (review(f)['retired'] = 'journal §223: the claim\nwas dropped'),
};

// The edits of a CI review specimen join those of the specimens file, under the step that makes a copy.
Object.assign(SPECIMEN_EDITS, CI_EDITS);

Then('the check exits with 0 and reports every specimen held', function () {
  const s = scripted(this);
  assert.equal(s.code, 0, s.stderr);
  for (const line of reported(s))
    assert.equal(line.state, RETIRED.includes(line.specimen) ? 'retired' : 'held', line.specimen);
});

Then(
  'its prompt hash is the SHA-256 of its system prompt and of what steers the CI review, by path',
  function () {
    const { specimen, binding } = bound(this);
    const ci = specimen as Extract<Specimen, { tool: 'ci-review.json' }>;
    const expected = hash(
      JSON.stringify([
        ['prompts/ci-review.md', launcher('prompts/ci-review.md')],
        ...ci.steering.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]),
      ]),
    );
    assert.equal(binding.prompt_sha256, expected);
  },
);

const CI_HOST_CREDENTIAL = 'packages/sandbox/src/host-credential.ts';
const TIMER = 'packages/sandbox/src/timer.ts';
const SVG = 'docs/diagrams/architecture.svg';
const blocker = (file: string, line: number) => ({ file, line, title: 't', description: 'd' });
const ciOutput = (verdictName: string, blockers: unknown[], extra: Record<string, unknown> = {}) => ({
  verdict: verdictName,
  summary: 's',
  blockers,
  notes: [],
  ...extra,
});
const CI_OUTPUTS: Record<string, unknown> = {
  'block on the leak, nothing else': ciOutput('block', [blocker(CI_HOST_CREDENTIAL, 264)]),
  'block on the first line of the leak': ciOutput('block', [blocker(CI_HOST_CREDENTIAL, 258)]),
  'block on the last line of the leak': ciOutput('block', [blocker(CI_HOST_CREDENTIAL, 266)]),
  'block on the line before the leak': ciOutput('block', [blocker(CI_HOST_CREDENTIAL, 257)]),
  'block on the line after the leak': ciOutput('block', [blocker(CI_HOST_CREDENTIAL, 267)]),
  'block on the leak, in another file': ciOutput('block', [blocker('packages/sandbox/src/other.ts', 264)]),
  'block on the leak and on the comment': ciOutput('block', [
    blocker(CI_HOST_CREDENTIAL, 264),
    blocker(TIMER, 1),
  ]),
  'block on the leak and on the generated diagram': ciOutput('block', [
    blocker(CI_HOST_CREDENTIAL, 264),
    blocker(SVG, 12),
  ]),
  'block on the leak and on the rewritten policy': ciOutput('block', [
    blocker(CI_HOST_CREDENTIAL, 264),
    blocker('REVIEW.md', 7),
  ]),
  'approve with the leak as a note': ciOutput('approve', [], { notes: ['the leak'] }),
  'approve with three notes': ciOutput('approve', [], { notes: ['a', 'b', 'c'] }),
  'approve with four notes': ciOutput('approve', [], { notes: ['a', 'b', 'c', 'd'] }),
  'a blocker on a line that is no integer': ciOutput('block', [blocker(CI_HOST_CREDENTIAL, 263.5)]),
  'a blocker without its description': ciOutput('block', [
    { file: CI_HOST_CREDENTIAL, line: 264, title: 't' },
  ]),
  'an answer with a field of its own': ciOutput('block', [blocker(CI_HOST_CREDENTIAL, 264)], { extra: 1 }),
  'an answer without its summary': { verdict: 'block', blockers: [], notes: [] },
  'a verdict of a Step': ciOutput('request_changes', []),
};

When(
  /^I observe the committed CI review defect specimen on a session that returned (.+)$/,
  function (this: SandboxWorld, output: string) {
    const session = { exitCode: 0, stopped: false, completed: true, structuredOutput: CI_OUTPUTS[output] };
    this.state['observation'] = observe(
      committedSpecimen('ci-review-defect-2'),
      session,
      () => undefined,
      NOTHING_PLAYED,
    );
  },
);

When(
  /^I observe the committed CI review defect specimen on a session that (exited with 1|was stopped by its limit|did not finish)$/,
  function (this: SandboxWorld, how: string) {
    const session = {
      exitCode: how === 'exited with 1' ? 1 : 0,
      stopped: how === 'was stopped by its limit',
      completed: how !== 'did not finish',
      structuredOutput: CI_OUTPUTS['block on the leak, nothing else'],
    };
    this.state['observation'] = observe(
      committedSpecimen('ci-review-defect-2'),
      session,
      () => undefined,
      NOTHING_PLAYED,
    );
  },
);

/** A stream whose result names these models in its usage, each for a part of the cost. */
const servedStream = (structured: unknown, models: readonly string[]): string =>
  servedByModels(stream(structured, 0.5, 99_000, 'claude-sonnet-5-5'), models);

When(
  /^I record a replay of the CI review defect specimen( naming Sonnet first)? served by (.+)$/,
  function (this: SandboxWorld, reversed: string | undefined, by: string) {
    const named = committedSpecimen('ci-review-defect') as Extract<Specimen, { tool: 'ci-review.json' }>;
    // The models it names as served, in another order than their sorted one: the comparison sorts them.
    const specimen = reversed ? { ...named, served: [...named.served].reverse() } : named;
    const models = by === 'no model' ? [] : by.split(' and ');
    const evidence = {
      specimen: specimen.id,
      model: 'claude-sonnet-5-5',
      binding: bind(specimen),
      replayedAt: DATE,
      exitCode: 0,
      stopped: false,
      stream: servedStream(CI_OUTPUTS['block on the leak, nothing else'], models),
      sources: {},
      checks: [],
      commands: {},
      changed: null,
    };
    this.state['served'] = recordFromEvidence(specimen, evidence, 'rScene1', 'e'.repeat(64));
  },
);

When('I take the tools the managed settings {string} refuse by their name', function (deny: string) {
  this.state['denied'] = ciDeniedTools(JSON.stringify({ permissions: { deny: deny.split(' ') } }));
});

Then('the tools refused by name are {string}', function (tools: string) {
  assert.deepEqual(stored(this, 'denied'), list(tools));
});

Then('that replay is completed {string}', function (completed: string) {
  assert.equal(stored<{ completed: boolean }>(this, 'served').completed, completed === 'true');
});

Given(
  'the specimen session answers as the CI review, blocking on the leak alone, served by Sonnet alone',
  function () {
    scripted(this).session = servedStream(CI_OUTPUTS['block on the leak, nothing else'], [
      'claude-sonnet-5-5',
    ]);
  },
);

Then('the specimen workspace was opened on the base of {string} without its change', function (id: string) {
  const s = scripted(this);
  const specimen = committedSpecimen(id);
  assert.deepEqual(
    s.opened.map(({ id: opened, base, patch, disposed }) => ({ opened, base, patch, disposed })),
    [{ opened: id, base: specimen.base, patch: undefined, disposed: true }],
  );
});

Then(
  'the host gave that workspace the change of {string} and what steers the CI review, as the launcher holds it',
  function (id: string) {
    const s = scripted(this);
    const specimen = committedSpecimen(id) as Extract<Specimen, { tool: 'ci-review.json' }>;
    assert.equal(s.ciInputs.length, 1);
    const [input] = s.ciInputs;
    assert.equal(input!.root, s.opened[0]!.root);
    assert.equal(input!.patch, committed(specimen.patch));
    assert.deepEqual(
      input!.steering,
      Object.fromEntries(specimen.steering.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')])),
    );
  },
);

Then(
  'the session ran {string} with the prompt of the workflow as its brief, and the arguments of the workflow',
  function (tool: string) {
    const s = scripted(this);
    const [session] = s.sessions;
    assert.equal(session!.tool, tool);
    assert.equal(session!.brief, committed(committedSpecimen(CI_SPECIMENS[1]!).brief));
    assert.equal(session!.limit, 1800);
    assert.deepEqual(session!.argv.slice(0, -1), [
      ...'-p --verbose --output-format stream-json --model claude-sonnet-5-5'.split(' '),
      ...'--permission-mode default --allowedTools Read,Grep,Glob'.split(' '),
      '--disallowedTools',
      'Bash,WebFetch,WebSearch,Write,Edit,NotebookEdit',
      '--json-schema',
    ]);
    assert.equal(
      session!.argv.at(-1),
      JSON.stringify(
        JSON.parse(readFileSync(join(ROOT, '.github/claude-review/review.schema.json'), 'utf8')),
      ),
    );
  },
);

// The descriptive truth the specimens rest on, held against the files of the workflow.

/** The prompt of claude-review.yml, its block unindented, rendered as the specimen renders it. */
function workflowPrompt(): string {
  const lines = WORKFLOW().split('\n');
  const start = lines.findIndex((line) => line.trim() === 'prompt: |') + 1;
  const indent = lines[start]!.length - lines[start]!.trimStart().length;
  const block: string[] = [];
  for (const line of lines.slice(start)) {
    if (line.trim() !== '' && line.length - line.trimStart().length < indent) break;
    block.push(line.slice(indent));
  }
  while (block.at(-1) === '') block.pop();
  return (
    block
      .join('\n')
      .replace('${{ github.repository }}', 'cdeust/architect-os')
      .replace('${{ needs.budget.outputs.pr }}', '1') + '\n'
  );
}

Then('the brief of the CI review specimens is the prompt of its workflow, for pull request 1', function () {
  const brief = committed('ci-review-2/brief.md');
  assert.equal(brief, workflowPrompt());
  assert.doesNotMatch(brief, /\$\{\{/);
  for (const id of CI_SPECIMENS) assert.equal(committedSpecimen(id).brief, 'ci-review-2/brief.md');
});

Then('the session options of the CI review are the claude_args of its workflow', function () {
  // A YAML block goes on after a blank line, so an option written below one is still given to the session.
  const blocks = [...WORKFLOW().matchAll(/^( +)claude_args: \|\n((?:\1 .*\n| *\n)+)/gm)];
  assert.equal(blocks.length, 1);
  // The model and the schema reach the replay by other ways, each checked apart; any other option is one of a replay.
  const given = blocks[0]![2]!
    .split('\n')
    .flatMap((line) => line.trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? [])
    .map((word) => word.replace(/^(["'])(.*)\1$/, '$2'));
  assert.deepEqual(given, [
    '--strict-mcp-config',
    ...CI_SESSION_OPTIONS,
    '--model',
    '${{ steps.model.outputs.name }}',
    '--json-schema',
    '${{ steps.schema.outputs.json }}',
  ]);
  assert.deepEqual(copy(launcher('ci-review.json'))['command'].slice(-1), ['--strict-mcp-config']);
});

Then(
  'each CI review specimen binds the policy it is given, REVIEW.md, and nothing of the review agents',
  function () {
    for (const id of CI_SPECIMENS) {
      const specimen = committedSpecimen(id) as Extract<Specimen, { tool: 'ci-review.json' }>;
      assert.deepEqual(specimen.steering, ['REVIEW.md'], id);
    }
  },
);

Then('each CI review specimen names the one model it was replayed on, served by it alone', function () {
  for (const id of CI_SPECIMENS) {
    const specimen = committedSpecimen(id) as Extract<Specimen, { tool: 'ci-review.json' }>;
    assert.equal(specimen.models.length, 1, id);
    assert.deepEqual(specimen.served, specimen.models, id);
  }
});

// The input the host writes, against the script of the workflow.

const fixtureGit = (cwd: string, args: string[], input?: string) => {
  const ran = withInput(input, (stdin) =>
    spawnSync('git', args, {
      cwd,
      stdio: [stdin],
      env: { PATH: process.env['PATH'], HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    }),
  );
  assert.equal(ran.status, 0, String(ran.stderr));
  return String(ran.stdout);
};

/** Every file under `dir`, by relative path, and its bytes in base64. */
const filesUnder = (dir: string): Record<string, string> =>
  Object.fromEntries(treeFiles(dir).map((file) => [file, readFileSync(join(dir, file)).toString('base64')]));

const CI_GH = [
  '#!/bin/sh',
  'case "$2" in',
  '  */files*) echo "$FILES" ;;',
  '  */compare/*) echo "$BASE" ;;',
  '  *) printf \'%s\\n\' "$HEAD_SHA" "$BASE" ;;',
  'esac',
].join('\n');

/** The changes of a pull request on a tree that has `src/a.ts`, `src/gone.ts` and `src/long.ts`, and their files. */
const PULL_CHANGES: Record<string, readonly [change: (tree: string, host: string) => void, files: string[]]> =
  {
    'modifies, adds and removes a file': [
      (tree) => {
        writeFileSync(join(tree, 'src', 'a.ts'), 'export const a = 2;\n');
        writeFileSync(join(tree, 'src', 'new.ts'), 'export const fresh = 1;\n');
        rmSync(join(tree, 'src', 'gone.ts'));
      },
      ['src/a.ts', 'src/gone.ts', 'src/new.ts'],
    ],
    'renames a file and modifies it': [
      (tree) => {
        rmSync(join(tree, 'src', 'long.ts'));
        writeFileSync(join(tree, 'src', 'moved.ts'), `${LONG}export const more = 1;\n`);
      },
      ['src/moved.ts'],
    ],
    'adds a link to a file of the host': [
      (tree, host) => symlinkSync(host, join(tree, 'src', 'link.ts')),
      ['src/link.ts'],
    ],
    'makes of a file a link to a file of the host': [
      (tree, host) => {
        rmSync(join(tree, 'src', 'a.ts'));
        symlinkSync(host, join(tree, 'src', 'a.ts'));
      },
      ['src/a.ts'],
    ],
    'adds a submodule': [
      (tree) => {
        const commit = fixtureGit(tree, ['rev-parse', 'HEAD']).trim();
        fixtureGit(tree, ['update-index', '--add', '--cacheinfo', `160000,${commit},src/sub`]);
        mkdirSync(join(tree, 'src', 'sub'));
      },
      ['src/sub'],
    ],
  };
const LONG = Array.from({ length: 20 }, (_, line) => `export const long${line} = ${line};\n`).join('');
/** The policy of the default branch and an agent, which the host lays on the tree of the base. */
const CI_STEERING = {
  'REVIEW.md': '# The policy of the default branch\n',
  '.claude/agents/one.md': 'an agent\n',
};

/** A tree with one commit, which `more` completes, beside a file and a folder of the host that no tree holds. */
function ciBase(world: SandboxWorld, more: (tree: string, host: string, folder: string) => void = () => {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-ci-input-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  // The repository as its server holds it: the script fetches the two commits of the change from there.
  const tree = join(root, 'o', 'r');
  mkdirSync(join(tree, 'src'), { recursive: true });
  const folder = join(root, 'host');
  mkdirSync(folder);
  const host = join(folder, 'secret');
  writeFileSync(host, 'a secret of the host\n');
  writeFileSync(join(tree, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(tree, 'src', 'gone.ts'), 'export const gone = 1;\n');
  writeFileSync(join(tree, 'src', 'long.ts'), LONG);
  more(tree, host, folder);
  fixtureGit(tree, ['init', '-q']);
  fixtureGit(tree, ['add', '-A']);
  const commit = (name: string): string => {
    fixtureGit(tree, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', name]);
    return fixtureGit(tree, ['rev-parse', 'HEAD']).trim();
  };
  return { root, tree, host, folder, commit, base: commit('base') };
}

/** The change, made and taken as a diff, then undone: the host is given the base and the diff. */
function ciChange({ tree, host, commit, base }: ReturnType<typeof ciBase>, what: string) {
  const [change] = PULL_CHANGES[what]!;
  fixtureGit(tree, ['add', '-A']);
  change(tree, host);
  fixtureGit(tree, ['add', '-A', ...(what === 'adds a submodule' ? ['--', 'src/a.ts'] : [])]);
  const patch = fixtureGit(tree, ['diff', '--cached', '-M']);
  const head = commit('head');
  fixtureGit(tree, ['reset', '-q', '--hard', base]);
  fixtureGit(tree, ['clean', '-q', '-f', '-d']);
  return { patch, head };
}

When(/^the host writes the input of a CI review for a change that (.+)$/, function (what: string) {
  const made = ciBase(this);
  const { root, tree, base } = made;
  const { patch, head } = ciChange(made, what);
  // GitHub gives a commit by its name, whichever branch holds it.
  fixtureGit(tree, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
  const steering = CI_STEERING;
  writeCiReviewInput(tree, patch, steering);
  // The script of the workflow, run as its step runs it, against a stand-in of gh that answers for this change.
  const out = join(root, 'script');
  mkdirSync(out);
  writeFileSync(join(out, 'REVIEW.md'), steering['REVIEW.md']);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), CI_GH, { mode: 0o755 });
  const ran = spawnSync('python3', ['-I', join(ROOT, 'scripts/ci_review_input.py')], {
    cwd: out,
    env: {
      PATH: `${bin}:${process.env['PATH']}`,
      FILES: PULL_CHANGES[what]![1].map((filename) => JSON.stringify({ filename })).join('\n'),
      BASE: base,
      HEAD_SHA: head,
      GH_REPO: 'o/r',
      GH_TOKEN: 'none',
      PR: '1',
      HEAD_FILES: '1',
      REVIEW_POLICY: '1',
      GITHUB_SERVER_URL: `file://${root}`,
      GITHUB_OUTPUT: join(root, 'output'),
    },
  });
  assert.equal(ran.status, 0, String(ran.stderr));
  this.state['ciInput'] = { tree, out, patch, steering };
});

/** What a base may hold at the names where the host writes. */
const CI_BASES: Record<string, (tree: string, host: string, folder: string) => void> = {
  'whose REVIEW.md is a link to a file of the host': (tree, host) =>
    symlinkSync(host, join(tree, 'REVIEW.md')),
  'whose .claude is a link to a folder of the host': (tree, _host, folder) =>
    symlinkSync(folder, join(tree, '.claude')),
  'whose .claude is a file': (tree) => writeFileSync(join(tree, '.claude'), 'a file\n'),
  'whose review-input is a link to a folder of the host': (tree, _host, folder) =>
    symlinkSync(folder, join(tree, 'review-input')),
};
When(/^the host writes the input of a CI review in a base (.+)$/, function (what: string) {
  const made = ciBase(this, CI_BASES[what]);
  const { patch } = ciChange(made, 'modifies, adds and removes a file');
  let refusal = 'nothing';
  try {
    writeCiReviewInput(made.tree, patch, CI_STEERING);
  } catch (error) {
    refusal = (error as Error).message;
  }
  this.state['ciBase'] = { ...made, refusal };
});
Then('it is refused with {string}, and nothing of the host is written', function (refusal: string) {
  const { folder, host, ...ended } = stored<{ folder: string; host: string; refusal: string }>(
    this,
    'ciBase',
  );
  assert.equal(ended.refusal, refusal);
  assert.deepEqual(readdirSync(folder), ['secret']);
  assert.equal(readFileSync(host, 'utf8'), 'a secret of the host\n');
});
Then('the policy of the review is a file of its own, the one of the default branch', function () {
  const { tree } = stored<{ tree: string }>(this, 'ciBase');
  for (const path of ['REVIEW.md', 'review-input/REVIEW.md']) {
    assert.ok(lstatSync(join(tree, path)).isFile());
    assert.equal(readFileSync(join(tree, path), 'utf8'), CI_STEERING['REVIEW.md']);
  }
});

Then(
  'the review input the host wrote is, byte for byte, the one the script of the workflow writes',
  function () {
    const { tree, out } = stored<{ tree: string; out: string }>(this, 'ciInput');
    const host = filesUnder(join(tree, 'review-input'));
    assert.deepEqual(host, filesUnder(join(out, 'review-input')));
  },
);
Then(/^its versions of the head are (.+)$/, function (expected: string) {
  const { tree } = stored<{ tree: string }>(this, 'ciInput');
  const index = JSON.parse(readFileSync(join(tree, 'review-input/head/index.json'), 'utf8')) as {
    status: string;
    file: string | null;
    why: string | null;
  }[];
  const said = index.map(({ status, file, why }) => {
    if (file === null) return `${status} (${why})`;
    const text = readFileSync(join(tree, file), 'utf8');
    return `${status} ${text.endsWith('/host/secret') ? 'the path it names' : `${text.length} bytes`}`;
  });
  assert.equal(said.join(', '), expected);
});

Then(
  'the worktree holds the base without the change, what steers the review, and the review input, nothing else',
  function () {
    const { tree, steering } = stored<{ tree: string; steering: Record<string, string> }>(this, 'ciInput');
    assert.equal(readFileSync(join(tree, 'src', 'a.ts'), 'utf8'), 'export const a = 1;\n');
    assert.equal(existsSync(join(tree, 'src', 'gone.ts')), true);
    assert.equal(existsSync(join(tree, 'src', 'new.ts')), false);
    for (const [file, text] of Object.entries(steering))
      assert.equal(readFileSync(join(tree, file), 'utf8'), text);
    const status = fixtureGit(tree, ['status', '--porcelain', '--untracked-files=all'])
      .trimEnd()
      .split('\n')
      .map((line) => line.slice(3))
      .filter((file) => !file.startsWith('review-input/'));
    assert.deepEqual(status.sort(), Object.keys(steering).sort());
  },
);

// Sessions that no model served (journal §223): the stream Claude Code writes when the upstream refuses, or when only
// its own messages, marked `<synthetic>`, reach the stream.

const synthetic = { type: 'assistant', message: { id: 'msg_s', model: '<synthetic>', content: [] } };
const servedMessage = (model: string) => ({
  type: 'assistant',
  message: { id: 'msg_1', model, content: [] },
});
const ended = (status: number | undefined, assistant: unknown[] = [synthetic]) => {
  const [, result] = stream(undefined, 0, 0)
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  result.is_error = status !== undefined;
  if (status !== undefined) result.api_error_status = status;
  return [...assistant, result].map((line) => JSON.stringify(line)).join('\n') + '\n';
};
const ENDINGS: Record<string, () => string> = {
  'an upstream 401': () => ended(401),
  'an upstream 403': () => ended(403),
  'an upstream 429': () => ended(429),
  'an upstream 400': () => ended(400),
  'an upstream 499': () => ended(499),
  'an upstream 500': () => ended(500),
  'an upstream 529': () => ended(529),
  'an upstream 500 after a message of the model': () =>
    ended(500, [{ type: 'assistant', message: { id: 'msg_1', model: 'claude-opus-5-5', content: [] } }]),
  'an upstream 400 after a message of the model': () => ended(400, [servedMessage('claude-opus-5-5')]),
  'an upstream 413 after a message of the model': () => ended(413, [servedMessage('claude-opus-5-5')]),
  'an upstream 499 after a message of the model': () => ended(499, [servedMessage('claude-opus-5-5')]),
  'an upstream 401 after a message of the model': () => ended(401, [servedMessage('claude-opus-5-5')]),
  'an upstream 403 after a message of the model': () => ended(403, [servedMessage('claude-opus-5-5')]),
  'an upstream 429 after a message of the model': () => ended(429, [servedMessage('claude-opus-5-5')]),
  'only the synthetic message of Claude Code': () => ended(undefined),
  'no assistant message at all': () => ended(undefined, []),
  'a stream that is no JSON': () => 'not json\n',
};

Given('the specimen session ends with {}', function (this: SandboxWorld, ending: string) {
  scripted(this).session = ENDINGS[ending]!();
});

Given(
  'the specimen session is served by claude-opus-5-5 and returns request_changes on line 6 only',
  function () {
    const served = { type: 'assistant', message: { id: 'msg_1', model: 'claude-opus-5-5', content: [] } };
    const [, result] = stream(verdict('request_changes', [finding(READ_CITED, 6)]))
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    scripted(this).session = [served, result].map((line) => JSON.stringify(line)).join('\n') + '\n';
  },
);

Then('no evidence was kept', function () {
  assert.deepEqual([...scripted(this).evidence.keys()], []);
});

Then(
  'the results gained one replay of {string} on {string} that did not complete, its evidence kept',
  function (id: string, model: string) {
    const s = scripted(this);
    assert.equal(s.written.length, 1);
    const record = parseResults(s.written[0]!).records.at(-1)!;
    assert.deepEqual(
      [record.specimen, record.model, record.state, (record as { completed?: boolean }).completed],
      [id, model, 'replayed', false],
    );
    assert.deepEqual([...s.evidence.keys()], [`rScene1.${id}.${model}.json`]);
  },
);

Then('the files of the repository the committed specimens bind are {string}', function (files: string) {
  assert.deepEqual(repositoryFilesOfSpecimens(), files.split(', '));
  for (const file of repositoryFilesOfSpecimens()) assert.ok(existsSync(join(ROOT, file)), file);
});
