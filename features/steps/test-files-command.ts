import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
  assert.deepEqual(profile.format, ['progress'], 'the files profile writes no report');
}

const filesProfile = async (): Promise<FilesProfile | undefined> => {
  const module = (await import(pathToFileURL(join(ROOT, 'cucumber.mjs')).href)) as Record<
    string,
    FilesProfile
  >;
  return module['files'];
};

Then(
  'the files profile has no paths, no tags, no name, retry 0, strict and writes no report',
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
