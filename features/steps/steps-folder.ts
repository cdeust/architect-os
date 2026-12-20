import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  type Dirent,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  buildRecord,
  isStepName,
  parseStepFile,
  stepRecordSchema,
  type StepFile,
  type StepRecord,
} from '@architect-os/sandbox';
import type { ArchitectWorld } from '../support/world.js';
import { installedWorkspace } from '../support/installed-workspace.js';
import { Given, Then, When, stored } from './helpers.js';

// The gate reads steps/ (docs/design/orchestration-fable-5-2.md, §14): the rule of one folder is a function, which the
// scenarios on broken copies reuse.

const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

/**
 * What git could commit under `steps/`: the first component of each path (a step folder, or an entry of `steps/`) and,
 * for each, its second components (the files of the folder). Tracked paths and untracked ones that the rules of the
 * repository do not ignore; the exclusion file of the host is not read, as the fingerprint does not read it. What git
 * ignores, and an empty directory, do not appear: they can never be committed, so the rule does not judge them.
 */
function committable(repository: string): Map<string, Set<string>> {
  const listed = execFileSync(
    'git',
    [
      '-c',
      'core.excludesFile=/dev/null',
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      'steps',
    ],
    { cwd: repository, encoding: 'utf8' },
  );
  const folders = new Map<string, Set<string>>();
  for (const path of listed.split('\0').filter((entry) => entry !== '')) {
    const [, name, file] = path.split('/') as [string, string, string | undefined];
    const files = folders.get(name) ?? new Set<string>();
    if (file !== undefined) files.add(file);
    folders.set(name, files);
  }
  return folders;
}

/** A folder of `steps/` as the rule reads it: its entries, those git could commit when it lists them, and its step. */
interface Folder {
  readonly name: string;
  readonly path: string;
  /** The files git lists under it, or `undefined` outside a repository. */
  readonly files: ReadonlySet<string> | undefined;
  readonly entries: readonly Dirent[];
  readonly present: ReadonlySet<string>;
  readonly step: StepFile;
}

/** The folder with its step file, or what is wrong before it can be read. */
function readFolder(steps: string, name: string, files: ReadonlySet<string> | undefined): Folder | string {
  const path = join(steps, name);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return `${name}: is not a directory`;
  if (!isStepName(name)) return `${name}: its name is refused by the expression of the step names`;
  const entries = readdirSync(path, { withFileTypes: true }).filter(
    (entry) => files === undefined || files.has(entry.name),
  );
  const present = new Set(entries.map((entry) => entry.name));
  if (!present.has('step.json')) return `${name}: step.json is missing`;
  try {
    const step = parseStepFile(JSON.parse(readFileSync(join(path, 'step.json'), 'utf8')));
    return { name, path, files, entries, present, step };
  } catch {
    return `${name}: step.json is refused`;
  }
}

/**
 * The inputs the record must hash: the brief, the step file, each scout's notes, and the specification and the plan
 * when the step was given them (journal, §282), each one present and none absent.
 */
function inputsOf({ present, step }: Folder): string[] {
  const documents = ['spec.md', 'plan.md'].filter((file) => present.has(file));
  return ['brief.md', 'step.json', ...step.scouts.map(({ name }) => `scout.${name}.md`), ...documents];
}

/** Each file the folder must hold, and none other, each a regular file. The report is the host's (journal, §287). */
function layoutDefect(folder: Folder): string | null {
  const { name, present, files, entries } = folder;
  const report = present.has('report.md') ? ['report.md'] : [];
  const expected = [...inputsOf(folder), 'record.json', ...report];
  const missing = expected.find((file) => !present.has(file));
  if (missing !== undefined) return `${name}: ${missing} is missing`;
  const excess = [...present].sort().find((file) => !expected.includes(file));
  if (excess !== undefined) return `${name}: ${excess} is in excess`;
  const gone = [...(files ?? [])].sort().find((file) => !present.has(file));
  if (gone !== undefined) return `${name}: ${gone} is not a regular file`;
  const odd = entries.find((entry) => !entry.isFile());
  return odd === undefined ? null : `${name}: ${odd.name} is not a regular file`;
}

/** The record of the folder, if its schema accepts it. */
function recordOf({ path }: Folder): StepRecord | undefined {
  try {
    const parsed = stepRecordSchema().safeParse(JSON.parse(readFileSync(join(path, 'record.json'), 'utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the record hashes each input, and only those, at the bytes the folder holds. */
function inputsDefect(folder: Folder, record: StepRecord): string | null {
  const { name, path } = folder;
  const inputs = inputsOf(folder);
  const hashed = new Map(Object.entries(record.inputs));
  const unhashed = inputs.find((file) => !hashed.has(file));
  if (unhashed !== undefined) return `${name}: record.inputs has no hash of ${unhashed}`;
  const extra = [...hashed.keys()].find((file) => !inputs.includes(file));
  if (extra !== undefined) return `${name}: record.inputs holds the hash of ${extra}, which is not an input`;
  const changed = inputs.find((file) => hashed.get(file) !== sha256(readFileSync(join(path, file))));
  return changed === undefined ? null : `${name}: ${changed} is not the file the record hashed`;
}

/** Whether the report of the folder is the one its record binds (journal, §287): both or neither, at its SHA-256. */
function reportDefect({ name, path, present }: Folder, record: StepRecord): string | null {
  const bound = record.report_sha256;
  if (!present.has('report.md')) return bound === undefined ? null : `${name}: report.md is missing`;
  if (bound === undefined) return `${name}: report.md is not bound by the record`;
  return bound === sha256(readFileSync(join(path, 'report.md')))
    ? null
    : `${name}: report.md is not the report the record binds`;
}

/** Whether the record's tickets are the step's, and each valid verdict gives a status for each criterion, in order. */
function reviewsDefect({ name, step }: Folder, record: StepRecord): string | null {
  if (!isDeepStrictEqual(record.tickets, step.tickets))
    return `${name}: record.tickets differs from step.json`;
  const acceptance = JSON.stringify(step.acceptance ?? []);
  const uncovered = record.reviews.find(
    (review) =>
      review.verdict !== 'invalid' &&
      JSON.stringify((review.criteria ?? []).map(({ id }) => id)) !== acceptance,
  );
  return uncovered === undefined
    ? null
    : `${name}: the review ${uncovered.name} does not give a status for each criterion of step.json`;
}

/** What is wrong with the folder `steps/<name>`, or null. `reason` strings are the ones the scenarios expect. */
function folderDefect(steps: string, name: string, files: ReadonlySet<string> | undefined): string | null {
  const folder = readFolder(steps, name, files);
  if (typeof folder === 'string') return folder;
  const layout = layoutDefect(folder);
  if (layout !== null) return layout;
  const record = recordOf(folder);
  if (record === undefined) return `${name}: record.json is refused`;
  if (record.step !== name) return `${name}: record.step is ${record.step}, not ${name}`;
  return inputsDefect(folder, record) ?? reportDefect(folder, record) ?? reviewsDefect(folder, record);
}

/**
 * The first defect among the entries of `steps/`, or null. In a repository the entries are the paths git could commit;
 * outside one, those of the disk. An absent `steps/` has no defect, unless git still lists paths under it.
 */
function stepsDefect(steps: string, repository?: string): string | null {
  const own = lstatSync(steps, { throwIfNoEntry: false });
  if (own === undefined) {
    // Absent from the disk: no defect, unless git still lists paths under it (removed and not yet from the index).
    return repository !== undefined && committable(repository).size > 0 ? 'steps: is not a directory' : null;
  }
  if (!own.isDirectory()) return 'steps: is not a directory';
  const folders = repository === undefined ? undefined : committable(repository);
  const names = folders === undefined ? readdirSync(steps) : [...folders.keys()];
  for (const name of names.sort()) {
    const defect = folderDefect(steps, name, folders?.get(name));
    if (defect !== null) return defect;
  }
  return null;
}

interface Steps {
  steps: string;
  /** The repository whose exclusion rules apply to `steps`, when it is in one. */
  repository?: string;
}
const own = (world: ArchitectWorld) => stored<Steps>(world, 'stepsFolder');

const STEP_FILE: Pick<StepFile, 'build' | 'scouts'> = {
  build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 },
  scouts: [{ name: 'files', model: 'claude-haiku-5-5', effort: 'low', limitSeconds: 300 }],
};
const INPUTS = {
  'brief.md': 'Build the thing.\n',
  'scout.files.md': 'Where is the thing?\n',
};
/** The specification and the plan a step is given beside its brief, when Plan laid them out (journal, §282). */
const DOCUMENTS = {
  'spec.md': '# Specification: `demo`\n',
  'plan.md': '# Plan: `demo`\n',
};
/** The report of the step, as the host lays it out after the last review (journal, §287). */
const REPORT = '# Report: `demo`\n';

/** A folder `steps/<name>` as the host writes it. */
function writeValid(
  steps: string,
  name: string,
  tickets?: StepFile['tickets'],
  reviewed = false,
  reported = false,
): void {
  const folder = join(steps, name);
  mkdirSync(folder, { recursive: true });
  const review = { name: 'quality', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900 } as const;
  const inputs = {
    ...INPUTS,
    'step.json': `${JSON.stringify(
      { ...STEP_FILE, tickets, ...(reviewed ? { reviews: [review], acceptance: ['AC-001'] } : {}) },
      null,
      2,
    )}\n`,
    ...(reported ? DOCUMENTS : {}),
  };
  const record = buildRecord({
    step: name,
    startedAt: new Date('2026-11-18T09:30:00.000Z'),
    tree: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: true },
    inputs,
    tickets,
    launcher: { 'code.json': '{}' },
    sessions: [
      {
        role: 'build',
        config: STEP_FILE.build,
        exitCode: 0,
        completed: true,
        stopped: false,
        durationSeconds: 1,
        costUsd: 0.5,
        costByModel: { 'claude-sonnet-5-5': 0.5 },
      },
    ],
    checks: [],
    ...(reviewed
      ? {
          claims: { valid: true, given: [{ id: 'CL-1', sha256: 'c'.repeat(64) }] },
          reviews: [
            {
              name: 'quality',
              verdict: 'accept' as const,
              findings: 0,
              criteria: [{ id: 'AC-001', status: 'met' as const }],
              claims: [{ id: 'CL-1', status: 'verified' as const }],
            },
          ],
        }
      : { reviews: [] }),
    outcome: 'passed',
    ...(reported ? { report: REPORT } : {}),
  });
  for (const [file, text] of Object.entries({
    ...inputs,
    'record.json': `${JSON.stringify(record, null, 2)}\n`,
    ...(reported ? { 'report.md': REPORT } : {}),
  })) {
    writeFileSync(join(folder, file), text);
  }
}

Given('a copy of steps\\/ holding a ticketed step folder {string}', function (name: string) {
  const steps = mkdtempSync(join(tmpdir(), 'aos-ticket-archive-'));
  this.cleanups.push(() => rmSync(steps, { recursive: true }));
  this.state['stepsFolder'] = { steps } satisfies Steps;
  writeValid(steps, name, [
    { id: 'TICKET-001', story_points: 5, depends_on: [], acceptance_ids: ['AC-001'] },
  ]);
});

Given('the committed folder steps\\/ of the repository', function () {
  this.state['stepsFolder'] = {
    steps: join(installedWorkspace, 'steps'),
    repository: installedWorkspace,
  } satisfies Steps;
});

/**
 * Every git command of the scenarios that build a repository, started with a closed environment: PATH to find git, no
 * global and no system configuration (and no HOME, so no file of the home either), no template and no hooks, so that
 * nothing of the host or of the environment of the suite changes what the scenarios prove. The one call that reads the configuration of
 * the host on purpose is the rule's own (`committable`), which the scenario of the exclusion file of the host exercises.
 */
function git(cwd: string | undefined, ...args: string[]): void {
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    stdio: 'ignore',
    env: { PATH: process.env['PATH'] ?? '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });
}

const copy = (world: ArchitectWorld): string => {
  const root = mkdtempSync(join(tmpdir(), 'aos-steps-gate-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const steps = join(root, 'steps');
  mkdirSync(steps);
  world.state['stepsFolder'] = { steps } satisfies Steps;
  return steps;
};

Given('a copy of steps\\/ holding the valid step folder {string}', function (name: string) {
  writeValid(copy(this), name);
});

Given(
  'a copy of steps\\/ holding the reviewed step folder {string}, whose build declared a claim',
  function (name: string) {
    writeValid(copy(this), name, undefined, true);
  },
);

Given('a copy of steps\\/ holding the reported step folder {string}', function (name: string) {
  writeValid(copy(this), name, undefined, false, true);
});

Given('a copy of steps\\/ holding no step folder', function () {
  copy(this);
});

Given(
  'a copy of steps\\/ in a repository that ignores {string} and {string}, holding the valid step folder {string}',
  function (first: string, second: string, name: string) {
    const steps = copy(this);
    const repository = dirname(steps);
    git(undefined, 'init', '-q', '--template=', repository);
    writeFileSync(join(repository, '.gitignore'), `${first}\n${second}\n`);
    writeValid(steps, name);
    own(this).repository = repository;
  },
);

Given('a copy of steps\\/ in a repository, holding the valid step folder {string}', function (name: string) {
  const steps = copy(this);
  const repository = dirname(steps);
  git(undefined, 'init', '-q', '--template=', repository);
  writeValid(steps, name);
  own(this).repository = repository;
});

When('the copy is added and committed', function () {
  const repository = own(this).repository;
  assert.ok(repository, 'the copy is not in a repository');
  git(repository, 'add', '--', 'steps');
  git(
    repository,
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-q',
    '-m',
    'steps',
  );
});

When('the path {string} of the copy is removed from the disk only', function (path: string) {
  rmSync(join(own(this).steps, path), { recursive: true });
});

When('the folder steps\\/ of the copy is removed from the disk only', function () {
  rmSync(own(this).steps, { recursive: true });
});

When('the copy holds the file {string}', function (path: string) {
  const file = join(own(this).steps, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'left by a file browser\n');
});

When('the copy holds the empty directory {string}', function (path: string) {
  mkdirSync(join(own(this).steps, path), { recursive: true });
});

Given('the global git configuration of the host excludes {string}', function (pattern: string) {
  // The global configuration of git, for this scenario: an exclusion file that names the pattern. Unlike the git
  // commands that build the copy (`git`, which ignores it), the call of the rule itself reads it: that is what is proved.
  const home = mkdtempSync(join(tmpdir(), 'aos-steps-home-'));
  const before = process.env['GIT_CONFIG_GLOBAL'];
  this.cleanups.push(() => {
    if (before === undefined) delete process.env['GIT_CONFIG_GLOBAL'];
    else process.env['GIT_CONFIG_GLOBAL'] = before;
    rmSync(home, { recursive: true, force: true });
  });
  writeFileSync(join(home, 'ignore'), `${pattern}\n`);
  writeFileSync(join(home, 'gitconfig'), `[core]\n\texcludesFile = ${join(home, 'ignore')}\n`);
  process.env['GIT_CONFIG_GLOBAL'] = join(home, 'gitconfig');
});

Then('every entry of it follows the rule of the folders of steps', function () {
  assert.equal(stepsDefect(own(this).steps, own(this).repository), null);
});

const record = (steps: string) => join(steps, 'demo', 'record.json');
const edit = (path: string, change: (text: string) => string) =>
  writeFileSync(path, change(readFileSync(path, 'utf8')));
const withRecord = (steps: string, change: (record: Record<string, any>) => void) =>
  edit(record(steps), (text) => {
    const parsed = JSON.parse(text) as Record<string, any>;
    change(parsed);
    return JSON.stringify(parsed, null, 2);
  });

const BROKEN: Record<string, (steps: string) => void> = {
  'a brief edited after the run': (steps) =>
    edit(join(steps, 'demo', 'brief.md'), (text) => `${text}One more line.\n`),
  'a step file edited after the run': (steps) =>
    edit(join(steps, 'demo', 'step.json'), (text) => text.replace('2400', '2401')),
  'a question edited after the run': (steps) =>
    edit(join(steps, 'demo', 'scout.files.md'), (text) => text.replace('thing', 'other thing')),
  'a file in excess': (steps) => writeFileSync(join(steps, 'demo', 'notes.md'), 'notes\n'),
  'a directory in place of the brief': (steps) => {
    rmSync(join(steps, 'demo', 'brief.md'));
    mkdirSync(join(steps, 'demo', 'brief.md'));
  },
  'a missing scout question': (steps) => rmSync(join(steps, 'demo', 'scout.files.md')),
  'a missing brief': (steps) => rmSync(join(steps, 'demo', 'brief.md')),
  'a missing record': (steps) => rmSync(record(steps)),
  'a missing step file': (steps) => rmSync(join(steps, 'demo', 'step.json')),
  'a step file the schema refuses': (steps) =>
    writeFileSync(join(steps, 'demo', 'step.json'), '{"build":1}\n'),
  'a record whose step is another name': (steps) => withRecord(steps, (parsed) => (parsed['step'] = 'other')),
  'a record with an unknown field': (steps) => withRecord(steps, (parsed) => (parsed['extra'] = 1)),
  'a different recorded estimate': (steps) =>
    withRecord(steps, (parsed) => (parsed['tickets'][0].story_points = 8)),
  'tickets removed from the record': (steps) => withRecord(steps, (parsed) => delete parsed['tickets']),
  'a cycle in the recorded tickets': (steps) =>
    withRecord(steps, (parsed) => (parsed['tickets'][0].depends_on = ['TICKET-001'])),
  'a record that is not JSON': (steps) => writeFileSync(record(steps), '{nope'),
  'a record without the hash of the brief': (steps) =>
    withRecord(steps, (parsed) => delete parsed['inputs']['brief.md']),
  'a record with the hash of another file': (steps) =>
    withRecord(steps, (parsed) => (parsed['inputs']['scout.other.md'] = 'f'.repeat(64))),
  'a claim status removed from the review': (steps) =>
    withRecord(steps, (parsed) => delete parsed['reviews'][0]['claims']),
  'a claim refuted in a record that passed': (steps) =>
    withRecord(steps, (parsed) => (parsed['reviews'][0]['claims'][0].status = 'refuted')),
  'a criterion unmet in a record that passed': (steps) =>
    withRecord(steps, (parsed) => (parsed['reviews'][0]['criteria'][0].status = 'unmet')),
  'the review removed from a record that passed with a claim': (steps) =>
    withRecord(steps, (parsed) => (parsed['reviews'] = [])),
  'the criteria removed from the review': (steps) =>
    withRecord(steps, (parsed) => delete parsed['reviews'][0]['criteria']),
  'another criterion in the review': (steps) =>
    withRecord(steps, (parsed) => (parsed['reviews'][0]['criteria'][0].id = 'AC-002')),
  'a report edited after the run': (steps) =>
    edit(join(steps, 'demo', 'report.md'), (text) => `${text}One more line.\n`),
  'a missing report': (steps) => rmSync(join(steps, 'demo', 'report.md')),
  'a record that binds no report': (steps) => withRecord(steps, (parsed) => delete parsed['report_sha256']),
  'a plan edited after the run': (steps) =>
    edit(join(steps, 'demo', 'plan.md'), (text) => `${text}One more line.\n`),
  'a missing plan': (steps) => rmSync(join(steps, 'demo', 'plan.md')),
  'a specification the record did not hash': (steps) =>
    withRecord(steps, (parsed) => delete parsed['inputs']['spec.md']),
  'a steps/x that is a file': (steps) => writeFileSync(join(steps, 'x'), 'not a folder\n'),
  'a folder named with an upper-case letter': (steps) => renameSync(join(steps, 'demo'), join(steps, 'Demo')),
};

When('the copy is broken with {}', function (defect: string) {
  const broken = BROKEN[defect];
  assert.ok(broken, `unknown defect: ${defect}`);
  broken(own(this).steps);
});

Then('that copy of steps\\/ is refused, because {string}', function (reason: string) {
  assert.equal(stepsDefect(own(this).steps, own(this).repository), reason);
});
