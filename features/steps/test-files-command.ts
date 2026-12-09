import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfiguration, loadSources } from '@cucumber/cucumber/api';
import { ROOT, Then, When, stored } from './helpers.js';

interface FilesProfile {
  paths?: string[];
  tags?: string;
  name?: string[];
  retry?: number;
  strict?: boolean;
  format?: string[];
  [key: string]: unknown;
}
interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** The profile as `loadConfiguration` resolves it: the rejection of a copy is the same judgement as the committed one. */
function assertFilesProfile(profile: FilesProfile | undefined): void {
  assert.ok(profile !== undefined, 'cucumber.mjs has no files profile');
  assert.equal(
    profile.paths,
    undefined,
    'the files profile must have no paths: paths add to those of the command line',
  );
  assert.equal(profile.tags, undefined, 'no tags');
  assert.equal(profile.name, undefined, 'no name filter');
  assert.equal(profile.retry, 0, 'retry must be 0');
  assert.equal(profile.strict, true, 'strict must be true');
  assert.equal(profile.format, undefined, 'the files profile names no format: the script sets the only one');
}

const filesProfile = async (): Promise<FilesProfile | undefined> => {
  const module = (await import(pathToFileURL(join(ROOT, 'cucumber.mjs')).href)) as Record<
    string,
    FilesProfile
  >;
  return module['files'];
};

Then(
  'the files profile has no paths, no tags, no name, retry 0, strict and names no format',
  async function () {
    assertFilesProfile(await filesProfile());
    const { runConfiguration } = await loadConfiguration({ profiles: ['files'] }, { cwd: ROOT });
    assert.deepEqual(runConfiguration.formats.files, {});
  },
);

Then('the package script test:files runs scripts\\/test-files.mjs', function () {
  const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  assert.equal(scripts['test:files'], 'node scripts/require-run.mjs && node scripts/test-files.mjs');
});

Then('a files profile with paths is rejected', async function () {
  const profile = await filesProfile();
  assert.throws(() => assertFilesProfile({ ...profile, paths: ['features/**/*.feature'] }));
});

Then('a files profile that writes a report is rejected', async function () {
  const profile = await filesProfile();
  assert.throws(() => assertFilesProfile({ ...profile, format: ['message:reports/cucumber.ndjson'] }));
});

When('test:files is started with no argument', function () {
  this.state['filesRun'] = start([]);
});

When('test:files is started with {string}', function (argument: string) {
  this.state['filesRun'] = start([argument]);
});

/** The script is started directly with the environment of this admitted run, as `npm run test:files` does after its backstop. */
function start(args: string[]): Run {
  const run = spawnSync(process.execPath, ['scripts/test-files.mjs', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

Then('it is refused with status 2 and runs nothing', function () {
  const run = stored<Run>(this, 'filesRun');
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /name at least one feature path/);
  assert.equal(run.stdout, '', 'nothing ran');
});

Then('it is refused with status 2 and says {}', function (reason: string) {
  const run = stored<Run>(this, 'filesRun');
  assert.equal(run.status, 2, run.stderr);
  assert.ok(run.stderr.includes(reason), run.stderr);
  assert.equal(run.stdout, '', 'nothing ran');
});

const ran = (run: Run): number => {
  const match = /^(\d+) scenarios? \(/m.exec(run.stdout);
  assert.ok(match !== null, run.stdout);
  return Number(match[1]);
};

Then('it passes and ran exactly the scenarios of that feature file', async function () {
  const run = stored<Run>(this, 'filesRun');
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const environment = { cwd: ROOT };
  const { runConfiguration } = await loadConfiguration(
    { profiles: ['files'], provided: { paths: ['features/descriptive/ruleset-main.feature'] } },
    environment,
  );
  const { plan } = await loadSources(runConfiguration.sources, environment);
  assert.ok(plan.length > 1);
  assert.ok(plan.every(({ uri }) => uri === 'features/descriptive/ruleset-main.feature'));
  assert.equal(ran(run), plan.length);
});

Then('it passes and ran exactly {int} scenarios', function (count: number) {
  const run = stored<Run>(this, 'filesRun');
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(ran(run), count);
});

/**
 * A repository of its own for the script: the committed scripts/test-files.mjs copied under its scripts/ (its root is
 * the parent of its own directory), a stub of the manifest backstop, the node_modules of this checkout, a `files`
 * profile whose one step records the name each scenario gives it, and features whose names Cucumber would read as a
 * glob. Fixture features live only under this temporary root, never in the suite.
 */
const FIXTURE_FEATURES: Record<string, string> = {
  'x[1].feature': [
    'Feature: bracket',
    '  Scenario: bracket first',
    '    Given the fixture ran "bracket-first"',
    '',
    '  Scenario: bracket second',
    '    Given the fixture ran "bracket-second"',
  ].join('\n'),
  'x1.feature': ['Feature: plain', '  Scenario: other', '    Given the fixture ran "other-x1"'].join('\n'),
  'multi.feature': [
    'Feature: multi',
    '  Scenario: first',
    '    Given the fixture ran "first"',
    '',
    '  Scenario: second',
    '    Given the fixture ran "second"',
    '',
    '  Scenario Outline: outline',
    '    Given the fixture ran "<name>"',
    '',
    '    Examples:',
    '      | name      |',
    '      | outline-a |',
    '      | outline-b |',
  ].join('\n'),
  'empty.feature': 'Feature: empty\n',
  '@at.feature': ['Feature: at', '  Scenario: at', '    Given the fixture ran "at"'].join('\n'),
  'x{1,2}.feature': ['Feature: braces', '  Scenario: braces', '    Given the fixture ran "braces"'].join(
    '\n',
  ),
  'fails.feature': [
    'Feature: fails',
    '  Scenario: fails',
    '    Given the fixture ran "fails" and failed',
  ].join('\n'),
  'plain.feature': ['Feature: plain', '  Scenario: plain', '    Given the fixture ran "plain"'].join('\n'),
  'back\\slash.feature': [
    'Feature: backslash',
    '  Scenario: backslash',
    '    Given the fixture ran "backslash"',
  ].join('\n'),
};

/**
 * Names that reach a file by another path, beside the features: a link to a feature of the root, a link to a file
 * that is not a feature, a hard link, and a link to a file and to a directory outside the root (`../outside`, a
 * sibling of the fixture root under the same temporary directory).
 */
function linkFixture(features: string, outside: string): void {
  symlinkSync('plain.feature', join(features, 'link.feature'));
  writeFileSync(
    join(features, 'notes.txt'),
    'Feature: notes\n  Scenario: notes\n    Given the fixture ran "notes"\n',
  );
  symlinkSync('notes.txt', join(features, 'notes.feature'));
  linkSync(join(features, 'plain.feature'), join(features, 'hard.feature'));
  mkdirSync(outside);
  writeFileSync(
    join(outside, 'o.feature'),
    'Feature: outside\n  Scenario: outside\n    Given the fixture ran "outside"\n',
  );
  symlinkSync(outside, join(features, 'outlink'));
  symlinkSync(join(outside, 'o.feature'), join(features, 'outfile.feature'));
}

/**
 * Paths the filesystem will not give, beside the features: a feature this process may not read, a feature in a
 * directory it may not search. Their modes are given back before the fixture is removed.
 */
function lockedFixture(features: string): () => void {
  writeFileSync(
    join(features, 'locked.feature'),
    'Feature: locked\n  Scenario: locked\n    Given the fixture ran "locked"\n',
  );
  chmodSync(join(features, 'locked.feature'), 0o000);
  mkdirSync(join(features, 'sealed'));
  writeFileSync(
    join(features, 'sealed', 's.feature'),
    'Feature: sealed\n  Scenario: sealed\n    Given the fixture ran "sealed"\n',
  );
  chmodSync(join(features, 'sealed'), 0o000);
  return () => {
    chmodSync(join(features, 'sealed'), 0o700);
    chmodSync(join(features, 'locked.feature'), 0o600);
  };
}

/** The files profile of the fixture: its one step file, and the formats a row gives it (none by default). */
const fixtureProfile = (formats: string[]): string =>
  `export default {};\nexport const files = { import: ['steps/*.mjs'], retry: 0, strict: true${
    formats.length === 0 ? '' : `, format: ${JSON.stringify(formats)}`
  } };\n`;

/** The entries of the fixture root before a run; anything else after it, but the fixture's own log, was written by the run. */
const FIXTURE_ROOT = [
  '..x.feature',
  'cucumber.mjs',
  'features',
  'node_modules',
  'ran.log',
  'scripts',
  'steps',
];

interface FixtureRun extends Run {
  ran: string[];
  foldsCase: boolean;
  written: string[];
}

/**
 * `throughAlias`: the script is started by an absolute path through `<temporary>/alias`, a link to the fixture root, and
 * `<alias>` in an argument is that link. `formats`: the formats the fixture's files profile names.
 */
function startInFixture(args: string[], throughAlias = false, formats: string[] = []): FixtureRun {
  const temporary = mkdtempSync(join(tmpdir(), 'aos-test-files-'));
  const root = join(temporary, 'repo');
  const alias = join(temporary, 'alias');
  let unlock = (): void => undefined;
  try {
    mkdirSync(root);
    symlinkSync(root, alias);
    writeFileSync(
      join(root, '..x.feature'),
      ['Feature: dotdot', '  Scenario: dotdot', '    Given the fixture ran "dotdot"'].join('\n'),
    );
    mkdirSync(join(root, 'scripts'));
    for (const name of ['test-files.mjs', 'test-files-plugin.mjs']) {
      copyFileSync(join(ROOT, 'scripts', name), join(root, 'scripts', name));
    }
    writeFileSync(join(root, 'scripts', 'require-run.mjs'), '');
    symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
    writeFileSync(join(root, 'cucumber.mjs'), fixtureProfile(formats));
    mkdirSync(join(root, 'steps'));
    writeFileSync(
      join(root, 'steps', 'ran.mjs'),
      [
        "import { Given } from '@cucumber/cucumber';",
        "import { appendFileSync } from 'node:fs';",
        "const log = (name) => appendFileSync(new URL('../ran.log', import.meta.url), name + '\\n');",
        "Given('the fixture ran {string}', log);",
        "Given('the fixture ran {string} and failed', (name) => { log(name); throw new Error('fixture failure'); });",
      ].join('\n'),
    );
    mkdirSync(join(root, 'features'));
    for (const [name, text] of Object.entries(FIXTURE_FEATURES))
      writeFileSync(join(root, 'features', name), text);
    linkFixture(join(root, 'features'), join(temporary, 'outside'));
    unlock = lockedFixture(join(root, 'features'));
    const foldsCase = existsSync(join(root, 'features', 'PLAIN.feature'));
    const script = throughAlias ? join(alias, 'scripts', 'test-files.mjs') : 'scripts/test-files.mjs';
    const named = args.map((argument) => argument.replaceAll('<alias>', alias));
    const run = spawnSync(process.execPath, [script, ...named], {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
    });
    const log = join(root, 'ran.log');
    const ran = existsSync(log)
      ? readFileSync(log, 'utf8')
          .split('\n')
          .filter((line) => line !== '')
      : [];
    const written = readdirSync(root).filter((entry) => !FIXTURE_ROOT.includes(entry));
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, ran, foldsCase, written };
  } finally {
    unlock();
    rmSync(temporary, { recursive: true, force: true });
  }
}

When('test:files is started in a fixture repository with {string}', function (argumentsText: string) {
  this.state['fixtureRun'] = startInFixture(argumentsText.split(' '));
});

When(
  'test:files is started by a link to a fixture repository with {string}',
  function (argumentsText: string) {
    this.state['fixtureRun'] = startInFixture(argumentsText.split(' '), true);
  },
);

When(
  'test:files is started in a fixture repository whose files profile names the formats {string}, with {string}',
  function (formatsText: string, argumentsText: string) {
    this.state['fixtureRun'] = startInFixture(argumentsText.split(' '), false, formatsText.split(' '));
  },
);

Then('it exits 0, ran exactly {string} and wrote no file', function (expected: string) {
  const run = stored<FixtureRun>(this, 'fixtureRun');
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual([...run.ran].sort(), expected.split(',').sort());
  assert.deepEqual(run.written, [], 'the run wrote no report');
  assert.match(run.stdout, /^\d+ scenarios? \(/m, 'progress on stdout');
});

Then(
  'it exits 1, ran exactly {string}, reported the failed scenario and refused nothing',
  function (expected: string) {
    const run = stored<FixtureRun>(this, 'fixtureRun');
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.deepEqual([...run.ran].sort(), expected.split(',').sort());
    assert.match(run.stdout, /^\d+ scenarios? \((\d+ failed)/m, 'Cucumber reported the failure');
    assert.doesNotMatch(run.stderr, /test:files:/, 'no refusal: a failed scenario is not a refused input');
  },
);

Then('it exits 0 and ran exactly {string}', function (expected: string) {
  const run = stored<Run & { ran: string[] }>(this, 'fixtureRun');
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(
    [...run.ran].sort(),
    expected.split(',').sort(),
    'each planned scenario ran once, and nothing else',
  );
});

const assertRefused = (run: Run & { ran: string[] }, refusal: string): void => {
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.ok(run.stderr.includes(refusal), run.stderr);
  assert.deepEqual(run.ran, []);
  assert.equal(run.stdout, '', 'Cucumber did not start');
  assert.doesNotMatch(run.stderr, /^\s+at /m, 'a refusal by name, not a stack');
};

Then('it exits 2, ran nothing and says {}', function (refusal: string) {
  assertRefused(stored<Run & { ran: string[] }>(this, 'fixtureRun'), refusal);
});

/**
 * Where the filesystem of the fixture folds case (APFS by default), the other case of a name is the same file and runs
 * once under its real name; where it does not (ext4 of the hosted runners), that name does not exist.
 */
Then(
  'it ran {string} once where the filesystem folds case, else refused {string} as missing',
  function (expected: string, argument: string) {
    const run = stored<Run & { ran: string[]; foldsCase: boolean }>(this, 'fixtureRun');
    if (!run.foldsCase) {
      assertRefused(run, `${JSON.stringify(argument)} does not exist`);
      return;
    }
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.deepEqual(run.ran, [expected]);
  },
);

interface FilterablePickle {
  pickle: { uri: string; location: { line: number } };
}
type Filter = (pickles: FilterablePickle[]) => FilterablePickle[];
interface PluginModule {
  default: {
    type: string;
    optionsKey: string;
    coordinator: (context: {
      transform: (key: string, filter: Filter) => void;
      options: { planned: string[] };
    }) => void;
  };
  PLAN_NOT_PARSED: string;
}

/** The `pickles:filter` the plugin registers for a plan, as Cucumber's PluginManager would call it. */
async function pluginFilter(planned: string[]): Promise<{ filter: Filter; code: string }> {
  const module = (await import(
    pathToFileURL(join(ROOT, 'scripts', 'test-files-plugin.mjs')).href
  )) as PluginModule;
  assert.equal(module.default.type, 'plugin');
  assert.equal(module.default.optionsKey, 'testFiles');
  const filters = new Map<string, Filter>();
  module.default.coordinator({ transform: (key, filter) => filters.set(key, filter), options: { planned } });
  assert.deepEqual([...filters.keys()], ['pickles:filter']);
  return { filter: filters.get('pickles:filter') as Filter, code: module.PLAN_NOT_PARSED };
}

const parsed = (uri: string, line: number): FilterablePickle => ({ pickle: { uri, location: { line } } });

Then('the test:files plugin keeps only the planned pickles', async function () {
  const { filter } = await pluginFilter(['features/a.feature:2', 'features/b.feature:5']);
  const kept = filter([
    parsed('features/a.feature', 2),
    parsed('features/a.feature', 5),
    parsed('features/b.feature', 2),
    parsed('features/b.feature', 5),
  ]);
  assert.deepEqual(kept, [parsed('features/a.feature', 2), parsed('features/b.feature', 5)]);
});

Then('the test:files plugin refuses a planned pickle that Cucumber did not parse', async function () {
  const { filter, code } = await pluginFilter(['features/a.feature:2', 'features/a.feature:9']);
  assert.throws(
    () => filter([parsed('features/a.feature', 2), parsed('features/a.feature', 5)]),
    (error: Error & { code?: string }) =>
      error.code === code && error.message.includes('missing features/a.feature:9'),
  );
});
