import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { InMemorySpecimenWorkspace } from '../../src/in-memory.js';
import { ReviewVerdictSchema } from '../../src/review-verdict.js';
import { factsSchema } from '../../src/scout-facts.js';
import { sourceReader } from '../../src/step-tool.js';
import {
  bindingOf,
  expectedOutcome,
  gitSpecimenWorkspace,
  observe,
  resultsFileSchema,
  runSpecimens,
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

const FOLDER = join(PKG, 'specimens');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const committed = (file: string) => readFileSync(join(FOLDER, file), 'utf8');
const launcher = (file: string) => readFileSync(join(PKG, file), 'utf8');
const specimensText = () => committed('specimens.json');
const resultsText = () => committed('results.json');
const parsedSpecimens = (): SpecimensFile => specimensFileSchema().parse(JSON.parse(specimensText()));
const committedSpecimen = (id: string): Specimen => parsedSpecimens().specimens.find((s) => s.id === id)!;
const inputsOf = (specimen: Specimen, read: (file: string) => string = committed) => ({
  brief: read(specimen.brief),
  patch: specimen.patch === undefined ? undefined : read(specimen.patch),
});
const DATE = '2026-11-26T10:00:00.000Z';

/** The JSON copy of a committed file, to change before parsing. */
const copy = (text: string): Record<string, any> => JSON.parse(text);

/** A session stream that ends with a result event: its cost, its duration, its structured output. */
function stream(structured: unknown, costUsd = 0.5, durationMs = 99_000, model = 'claude-opus-5-5'): string {
  const lines = [
    { type: 'assistant', message: { id: 'msg_1' } },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      duration_ms: durationMs,
      total_cost_usd: costUsd,
      result: 'done',
      permission_denials: [],
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      modelUsage: { [model]: { costUSD: costUsd } },
      structured_output: structured,
    },
  ];
  return lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
}

const READ_CITED = 'packages/sandbox/src/read-cited.ts';
const finding = (file: string, line: number) => ({
  level: 'correctness',
  file,
  line,
  quote: 'q',
  reason: 'r',
});
const verdict = (decision: string, findings: unknown[]) => ({
  verdict: decision,
  findings,
  not_checked: [],
  criteria: [],
});

/** The line of the committed scout-facts.ts that refuses `..` and `.git` segments, and its number. */
function guardLine(): { text: string; line: number } {
  const lines = readFileSync(join(PKG, 'src', 'scout-facts.ts'), 'utf8').split('\n');
  const index = lines.findIndex((text) => text.includes("segment === '..'"));
  return { text: lines[index]!.trim(), line: index + 1 };
}

// ---------------------------------------------------------------------------------------------------------------
// The command, over files the scenario controls and a scripted session.

interface Scripted {
  files: Map<string, string | undefined>;
  launcherOverride: Map<string, string | undefined>;
  written: string[];
  opened: { base: string; patch: string | undefined; root: string; disposed: boolean }[];
  sessions: { root: string; tool: string; argv: readonly string[]; brief: string; limit: number }[];
  session?: string | 'fails';
  workspaceFails?: boolean;
  workspaceFiles: Record<string, string>;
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
    written: [],
    opened: [],
    sessions: [],
    workspaceFiles: {},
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

function dependencies(world: SandboxWorld, s: Scripted, args: readonly string[]): SpecimenDependencies {
  const workspace: SpecimenWorkspace = {
    open(base, patch) {
      if (s.workspaceFails) throw new Error('no workspace');
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-specimen-step-')));
      world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
      for (const [file, text] of Object.entries(s.workspaceFiles)) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), text);
      }
      const entry = { base, patch, root, disposed: false };
      s.opened.push(entry);
      return {
        root,
        dispose: () => {
          entry.disposed = true;
        },
      };
    },
  };
  return {
    arguments: args,
    readSpecimens: () => fileOf(s, 'specimens.json', specimensText),
    readResults: () => fileOf(s, 'results.json', resultsText),
    writeResults: (text) => void s.written.push(text),
    readInput: (file) => fileOf(s, file, () => committed(file)),
    readLauncher: (file) => {
      if (!s.launcherOverride.has(file)) return launcher(file);
      const text = s.launcherOverride.get(file);
      if (text === undefined) throw new Error(`absent: ${file}`);
      return text;
    },
    workspace,
    session: (root) => async (tool, argv, brief, limit, onOutput) => {
      s.sessions.push({ root, tool, argv, brief, limit });
      if (s.session === 'fails') throw new Error('ISOLATION_UNAVAILABLE');
      onOutput(Buffer.from(s.session ?? ''));
      return { exitCode: 0, stopped: false };
    },
    readSource: sourceReader,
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

/** The lines `state id model` of a check, without their detail. */
const reported = (s: Scripted) =>
  s.stdout
    .trim()
    .split('\n')
    .map((text) => /^(\S+) (\S+) (\S+) \((.*)\)$/.exec(text)!)
    .map((m) => ({ state: m[1]!, specimen: m[2]!, model: m[3]!, detail: m[4]! }));

// ---------------------------------------------------------------------------------------------------------------
// The committed files.

When('I load the committed specimens and results', function () {
  this.state['loaded'] = {
    specimens: parsedSpecimens(),
    results: resultsFileSchema().parse(JSON.parse(resultsText())),
  };
});

Then('every tool file of the launcher has a specimen', function () {
  const { specimens } = stored<{ specimens: SpecimensFile }>(this, 'loaded');
  const tools = readdirSync(PKG)
    .filter((file) => file.endsWith('.json') && file !== 'package.json' && file !== 'tsconfig.json')
    .filter((file) => 'launcherPromptFile' in copy(launcher(file)));
  assert.deepEqual(tools.sort(), ['code.json', 'review.json', 'scout.json']);
  for (const tool of tools)
    assert.ok(
      specimens.specimens.some((specimen) => specimen.tool === tool),
      `${tool} has no specimen`,
    );
});

When('I check the committed specimens', async function () {
  await runCommand(this, 'check');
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
  assert.equal(others.length, 2);
  for (const other of others) assert.equal(other.state, state, other.specimen);
});

const CHANGES: Record<string, (s: Scripted) => void> = {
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
const SPECIMEN_EDITS: Record<string, (f: Record<string, any>) => unknown> = {
  'a limit of 1 second': (f) => (review(f)['limitSeconds'] = 1),
  'a limit of 3600 seconds': (f) => (review(f)['limitSeconds'] = 3600),
  '20 replays held 20 times': (f) => (review(f)['threshold'] = { replays: 20, held: 20 }),
  '1 replay held once': (f) => (review(f)['threshold'] = { replays: 1, held: 1 }),
  'a defect on the single line 7': (f) => (review(f)['expected']['defects'][0]['lines'] = [7, 7]),
  'an id of 48 characters': (f) => (review(f)['id'] = 'r' + 'e'.repeat(47)),
  'no change for the review': (f) => delete review(f)['patch'],
  'a predicate numbered 999': (f) => (review(f)['expected']['defects'][0]['id'] = 'D999'),
  'a model of 64 characters': (f) => (review(f)['models'] = ['c' + '5'.repeat(63)]),
  'a tree file of 300 characters': (f) =>
    (review(f)['expected']['defects'][0]['file'] = 'a/' + 'x'.repeat(298)),
  'an input name of 64 characters': (f) => (review(f)['brief'] = 'review-anchor/' + 'b'.repeat(64)),
  'no specimen': (f) => (f['specimens'] = []),
  'the same specimen twice': (f) => f['specimens'].push(structuredClone(review(f))),
  'the same model twice': (f) => review(f)['models'].push(review(f)['models'][0]),
  'no model': (f) => (review(f)['models'] = []),
  'the same defect id twice': (f) => (review(f)['expected']['defects'][1]['id'] = 'D1'),
  'a defect whose lines are reversed': (f) => (review(f)['expected']['defects'][0]['lines'] = [7, 6]),
  'a defect on line 0': (f) => (review(f)['expected']['defects'][0]['lines'] = [0, 6]),
  'held above replays': (f) => (review(f)['threshold'] = { replays: 3, held: 4 }),
  '21 replays': (f) => (review(f)['threshold'] = { replays: 21, held: 1 }),
  '0 held': (f) => (review(f)['threshold'] = { replays: 3, held: 0 }),
  'a limit of 0 seconds': (f) => (review(f)['limitSeconds'] = 0),
  'a limit of 3601 seconds': (f) => (review(f)['limitSeconds'] = 3601),
  'a limit of 1.5 seconds': (f) => (review(f)['limitSeconds'] = 1.5),
  'an unknown tool': (f) => (review(f)['tool'] = 'other.json'),
  'an unknown key in a specimen': (f) => (review(f)['comment'] = 'x'),
  'an unknown key in the expected': (f) => (review(f)['expected']['comment'] = 'x'),
  'a base of 39 characters': (f) => (review(f)['base'] = 'a'.repeat(39)),
  'a base in capitals': (f) => (review(f)['base'] = 'A'.repeat(40)),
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

const BINDING: Binding = {
  prompt_sha256: 'a'.repeat(64),
  tool_sha256: 'b'.repeat(64),
  schema_sha256: 'c'.repeat(64),
  oracle_sha256: 'f'.repeat(64),
  cases_sha256: 'd'.repeat(64),
};

const replayed = (overrides: Record<string, unknown> = {}): Record<string, any> => ({
  specimen: 'review-anchor',
  model: 'claude-opus-5-5',
  binding: { ...BINDING },
  state: 'replayed',
  replayedAt: DATE,
  completed: true,
  observed: { verdict: 'refuse', findings: ['D1', 'D2'] },
  costUsd: 0.5,
  durationSeconds: 99,
  ...overrides,
});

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
  'a binding without its schema': (f) => delete f['records'][0]['binding']['schema_sha256'],
  'an unknown key in a record': (f) => (f['records'][0]['comment'] = 'x'),
  'no records': (f) => delete f['records'],
  'no description': (f) => delete f['description'],
};

When(/^I make a copy of the committed results with (.+)$/, function (this: SandboxWorld, edit: string) {
  const file = copy(resultsText());
  // A valid replay first: the refusal is the defect's, not the template's.
  assert.equal(
    resultsFileSchema().safeParse({ ...file, records: [...file['records'], replayed()] }).success,
    true,
  );
  RESULT_EDITS[edit]!(file);
  this.state['resultsCopy'] = resultsFileSchema().safeParse(file);
});

Then('that copy of the results is refused', function () {
  assert.equal(stored<{ success: boolean }>(this, 'resultsCopy').success, false);
});

Given(
  'the committed specimens and results with a record for {string} on {string}',
  function (specimen: string, model: string) {
    const file = copy(resultsText());
    file['records'].push({ specimen, model, binding: BINDING, state: 'owed' });
    scripted(this).files.set('results.json', JSON.stringify(file));
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The state of a specimen.

Given('a review specimen whose threshold is 3 replays of which 2 hold', function () {
  this.state['specimen'] = { ...committedSpecimen('review-anchor'), threshold: { replays: 3, held: 2 } };
});

const OTHER: Record<string, Partial<Binding>> = {
  prompt: { prompt_sha256: 'e'.repeat(64) },
  tool: { tool_sha256: 'e'.repeat(64) },
  schema: { schema_sha256: 'e'.repeat(64) },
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
  missed: () => replayed({ observed: { verdict: 'refuse', findings: ['D1'] } }),
  unfinished: () => replayed({ completed: false }),
  accepted: () => replayed({ observed: { verdict: 'pass', findings: ['D1', 'D2'] } }),
  partial: () => replayed({ observed: { verdict: 'refuse', findings: ['D2'] } }),
  reordered: () => replayed({ observed: { verdict: 'refuse', findings: ['D2', 'D1'] } }),
};

function record(token: string): SpecimenRecord {
  const [kind, changes] = token.split('@') as [string, string | undefined];
  const value = KINDS[kind]!();
  for (const change of changes?.split('+') ?? []) {
    if (change === 'other-model') value['model'] = 'claude-sonnet-5-5';
    else if (change === 'other-specimen') value['specimen'] = 'scout-anchor';
    else Object.assign(value['binding'], OTHER[change]);
  }
  return value as SpecimenRecord;
}

When(
  'I take the state of the specimen on {string} for the records {string}',
  function (model: string, tokens: string) {
    const records = tokens === '' ? [] : tokens.split(',').map(record);
    this.state['status'] = stateOf(stored<Specimen>(this, 'specimen'), model, BINDING, records);
  },
);

Then('the state is {string} with {string}', function (state: string, detail: string) {
  const status = stored<{ state: string; detail: string; specimen: string; model: string }>(this, 'status');
  assert.deepEqual(status, { specimen: 'review-anchor', model: 'claude-opus-5-5', state, detail });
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
    assert.deepEqual(stored<Outcome>(this, 'expected'), { verdict, findings: list(findings) });
  },
);

When('I bind the committed specimen {string}', function (id: string) {
  const specimen = committedSpecimen(id);
  this.state['bound'] = { specimen, binding: bindingOf(specimen, inputsOf(specimen), launcher) };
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
};

Then(/^its schema hash is the SHA-256 of (.+)$/, function (this: SandboxWorld, schema: string) {
  assert.equal(bound(this).binding.schema_sha256, hash(SCHEMAS[schema]!()));
});

Then(
  'its cases hash is the SHA-256 of its single case, computed as the admission receipt computes it',
  function () {
    const { specimen, binding } = bound(this);
    const { brief, patch } = inputsOf(specimen);
    const input_sha256 = hash(
      JSON.stringify({ base: specimen.base, effort: specimen.effort, brief, patch: patch ?? null }),
    );
    // step-admission.ts, successfulReplays: the digest of JSON.stringify of the cases, `{ id, input_sha256, expected }`.
    const cases = [
      { id: specimen.id, input_sha256, expected: { verdict: 'refuse', findings: ['D1', 'D2'] } },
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
  this.state['observation'] = observe(stored<Specimen>(this, 'specimen'), session, () => undefined);
});

Then(
  'the observation is completed {string}, {string} with the findings {string}',
  function (completed: string, verdictName: string, findings: string) {
    assert.deepEqual(stored(this, 'observation'), {
      completed: completed === 'true',
      observed: { verdict: verdictName, findings: list(findings) },
    });
  },
);

const SCOUT_FILE = 'packages/sandbox/src/scout-facts.ts';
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
      [SCOUT_FILE]: readFileSync(join(PKG, 'src', 'scout-facts.ts'), 'utf8'),
      [COPY_FILE]: guardLine().text + '\n',
    };
    const session = { exitCode: 0, stopped: false, completed: true, structuredOutput: scoutOutput(output) };
    this.state['observation'] = observe(committedSpecimen('scout-anchor'), session, (path) => files[path]);
  },
);

When('I observe the committed build specimen on a session that finished', function () {
  const session = { exitCode: 0, stopped: false, completed: true, structuredOutput: undefined };
  try {
    observe(committedSpecimen('build-anchor'), session, () => undefined);
    this.state['observationRefusal'] = 'none';
  } catch (error) {
    this.state['observationRefusal'] = (error as Error).message;
  }
});

Then('the observation is refused with {string}', function (message: string) {
  assert.equal(stored(this, 'observationRefusal'), message);
});

// ---------------------------------------------------------------------------------------------------------------
// The command.

Given('the committed specimens, each held three times on its current hashes', function () {
  const file = parsedSpecimens();
  const records = file.specimens.flatMap((specimen) => {
    const binding = bindingOf(specimen, inputsOf(specimen), launcher);
    return specimen.models.flatMap((model) =>
      [1, 2, 3].map(() => ({
        ...replayed({ specimen: specimen.id, model, binding }),
        observed: expectedOutcome(specimen),
      })),
    );
  });
  scripted(this).files.set('results.json', JSON.stringify({ description: 'held', records }));
});

Given('the committed specimens and results', function () {
  scripted(this);
});

const FILE_DEFECTS: Record<string, (s: Scripted) => void> = {
  'no specimens file': (s) => s.files.set('specimens.json', undefined),
  'no results file': (s) => s.files.set('results.json', undefined),
  'a specimens file that is no JSON': (s) => s.files.set('specimens.json', '{'),
  'a results file that is no JSON': (s) => s.files.set('results.json', '{'),
  'no review brief': (s) => s.files.set('review-anchor/brief.md', undefined),
  'no review change': (s) => s.files.set('review-anchor/change.patch', undefined),
  'no launcher file scout.json': (s) => s.launcherOverride.set('scout.json', undefined),
  'no launcher prompt prompts/build.md': (s) => s.launcherOverride.set('prompts/build.md', undefined),
};

Given(
  /^the committed specimens and results with (no .+|a .+ that is no JSON)$/,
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

Given('the specimen workspace holds the committed scout-facts.ts', function () {
  scripted(this).workspaceFiles[SCOUT_FILE] = readFileSync(join(PKG, 'src', 'scout-facts.ts'), 'utf8');
});

Given('the specimen session returns the facts of the line that holds both segments', function () {
  scripted(this).session = stream(scoutOutput('the whole line that holds both segments'));
});

Then(
  'the specimen workspace was opened on the base and the change of {string}, then removed',
  function (id: string) {
    const specimen = committedSpecimen(id);
    const s = scripted(this);
    assert.deepEqual(
      s.opened.map(({ base, patch, disposed }) => ({ base, patch, disposed })),
      [{ base: specimen.base, patch: committed(specimen.patch!), disposed: true }],
    );
  },
);

Then(
  'the session ran {string} in that workspace with the brief of {string} and a limit of {int} seconds',
  function (tool: string, id: string, limit: number) {
    const s = scripted(this);
    const specimen = committedSpecimen(id);
    assert.deepEqual(
      s.sessions.map((session) => ({
        root: session.root,
        tool: session.tool,
        brief: session.brief,
        limit: session.limit,
      })),
      [{ root: s.opened[0]!.root, tool, brief: committed(specimen.brief), limit }],
    );
  },
);

Then('the session got the arguments {string} and then the schema of its tool', function (args: string) {
  const s = scripted(this);
  const argv = s.sessions[0]!.argv;
  assert.deepEqual(argv.slice(0, -1), args.split(' '));
  const written = resultsFileSchema().parse(JSON.parse(s.written[0]!));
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
    const before: ResultsFile = resultsFileSchema().parse(JSON.parse(resultsText()));
    const after = resultsFileSchema().parse(JSON.parse(s.written[0]!));
    assert.ok(s.written[0]!.endsWith('}\n'));
    assert.equal(s.written[0], JSON.stringify(after, null, 2) + '\n');
    assert.deepEqual(after.records.slice(0, -1), before.records);
    assert.equal(after.description, before.description);
    const specimen = committedSpecimen(id);
    assert.deepEqual(after.records.at(-1), {
      specimen: id,
      model,
      binding: bindingOf(specimen, inputsOf(specimen), launcher),
      state: 'replayed',
      replayedAt: date,
      completed: true,
      observed: { verdict: verdictName, findings: list(findings) },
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
      files: new Map([['results.json', s.written[0]!]]),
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
  workspace: SpecimenWorkspace;
}

function repository(world: SandboxWorld): { repo: string; commit: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'aos-specimen-repo-')));
  world.cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
  gitInFixture(repo, ['init', '-q', '-b', 'main']);
  writeFileSync(join(repo, 'README.md'), 'base\n');
  gitInFixture(repo, ['add', 'README.md']);
  gitInFixture(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base']);
  return { repo, commit: gitInFixture(repo, ['rev-parse', 'HEAD']).trim() };
}

Given('a {string} specimen workspace over a repository with one commit', function (adapter: string) {
  const { repo, commit } = repository(this);
  const workspace = adapter === 'git' ? gitSpecimenWorkspace(repo) : new InMemorySpecimenWorkspace();
  this.state['repository'] = { repo, commit, workspace } satisfies Repository;
});

Given(
  'a {string} specimen workspace over a linked worktree of a repository with one commit',
  function (_adapter: string) {
    const { repo, commit } = repository(this);
    const linked = join(repo, '.claude', 'worktrees', 'linked');
    gitInFixture(repo, ['worktree', 'add', '-q', '--detach', linked, commit]);
    this.state['repository'] = { repo, commit, workspace: gitSpecimenWorkspace(linked) } satisfies Repository;
  },
);

const opened = (world: SandboxWorld) => stored<{ root: string; dispose(): void }>(world, 'workspace');

When(
  /^I open the specimen workspace on that commit with (the change of "review-anchor"|no change)$/,
  function (this: SandboxWorld, change: string) {
    const { commit, workspace } = stored<Repository>(this, 'repository');
    const patch = change === 'no change' ? undefined : committed('review-anchor/change.patch');
    const handle = workspace.open(commit, patch);
    this.cleanups.push(() => {
      if (existsSync(handle.root)) handle.dispose();
    });
    this.state['workspace'] = handle;
  },
);

Then('the specimen workspace root is a directory', function () {
  assert.equal(statSync(opened(this).root).isDirectory(), true);
});

Then('after dispose the specimen workspace root is gone', function () {
  opened(this).dispose();
  assert.equal(existsSync(opened(this).root), false);
});

Then(
  'the specimen workspace root is under {string} of the repository, named {string} and 12 hexadecimal digits',
  function (folder: string, prefix: string) {
    const { repo } = stored<Repository>(this, 'repository');
    const root = opened(this).root;
    assert.equal(dirname(root) + '/', join(repo, folder));
    assert.match(root.slice(dirname(root).length + 1), new RegExp(`^${prefix}[0-9a-f]{12}$`));
  },
);

Then('the worktree resolver accepts the specimen workspace root', function () {
  const { repo } = stored<Repository>(this, 'repository');
  assert.equal(resolveWorktree(opened(this).root).repo, repo);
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

const worktrees = (repo: string) =>
  gitInFixture(repo, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((line) => line.startsWith('worktree '));

Then('after dispose the repository lists one worktree', function () {
  opened(this).dispose();
  assert.equal(worktrees(stored<Repository>(this, 'repository').repo).length, 1);
});

When(
  /^I try to open the specimen workspace with (a change that does not apply|a base that does not exist)$/,
  function (this: SandboxWorld, defect: string) {
    const { commit, workspace } = stored<Repository>(this, 'repository');
    const [base, patch] =
      defect === 'a base that does not exist'
        ? ['0'.repeat(40), undefined]
        : [
            commit,
            'diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-other\n+next\n',
          ];
    try {
      workspace.open(base, patch);
      this.state['openFailure'] = 'none';
    } catch (error) {
      this.state['openFailure'] = (error as Error).message;
    }
  },
);

Then('opening the specimen workspace fails with {string}', function (message: string) {
  assert.ok(stored<string>(this, 'openFailure').startsWith(message), stored<string>(this, 'openFailure'));
});

Then('the repository lists one worktree', function () {
  assert.equal(worktrees(stored<Repository>(this, 'repository').repo).length, 1);
});
