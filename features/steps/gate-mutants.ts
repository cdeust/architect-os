import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repository, type GateRepository } from '../../tools/test-gate/features/steps/repository.js';
import { CONFIG_PATH } from '../../tools/test-gate/src/infrastructure/config.js';
import { FIRST_RUN_NATIVE, FIRST_RUN_TIMES } from '../../tools/test-gate/src/infrastructure/first-run.js';
import { runHostedGate } from '../../tools/test-gate/src/infrastructure/hosted-gate.js';
import { gateReportPath } from '../../tools/test-gate/src/infrastructure/report-paths.js';
import { HOSTED_WORK } from '../../tools/test-gate/src/infrastructure/work-policy.js';
import { Workspace } from '../../tools/test-gate/src/infrastructure/workspace.js';
import { ROOT, Given, Then, When } from './helpers.js';

// Steps of features/repository/gate-mutants.feature: nothing of the mutation gate is played by a model here.

/** The file `stryker run` is given for the first run. */
const FIRST_RUN_CONFIG = 'tools/test-gate/first-run.config.mjs';

const CHANGE = `export const shown = true;
export const spare = true;
export function no(n) {
  return !n;
}
export function ran(n) {
  n;
}
export function lost(n) {
  n;
}
`;

const STEPS = `import { Given } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { sum } from '../../src/sum.mjs';
import * as change from '../../src/change.mjs';
Given('one and two are three', () => assert.equal(sum(1, 2), 3));
Given('nothing', () => {});
Given('the value is shown', () => assert.equal(change.shown, true));
Given('no is not yes', () => {
  change.ran(1);
  assert.equal(change.no(true), false);
});
`;

const scenario = (name: string, step: string) => `  Scenario: ${name}\n    Given ${step}\n`;

function suiteOf(repo: GateRepository): void {
  repo.write(
    'specs/a.feature',
    'Feature: A\n' + scenario('sums', 'one and two are three') + scenario('idle', 'nothing'),
  );
  repo.write(
    'specs/b.feature',
    'Feature: B\n\n' + scenario('shown', 'the value is shown') + scenario('no', 'no is not yes'),
  );
  repo.write('specs/steps/steps.mjs', STEPS);
  repo.write(
    'cucumber.mjs',
    "const base = { import: ['specs/steps/*.mjs'], retry: 0, strict: true };\n" +
      "export default { ...base, paths: ['specs/*.feature'] };\n" +
      "export const mutation = { ...base, paths: ['specs/*.feature'] };\n" +
      'export const replay = base;\n',
  );
}

Given(
  'its suite asserts a sum, and its change adds functions and values that it asserts, runs or never reaches',
  function () {
    const repo = repository(this);
    const config = JSON.parse(repo.read(CONFIG_PATH)) as Record<string, unknown>;
    config['canary'] = { file: 'src/sum.mjs', functions: { sum: 'Killed' } };
    config['mutants'] = { profile: 'replay', work: 'reports/mutants' };
    repo.write(CONFIG_PATH, JSON.stringify(config));
    // The numbers of this repository, but one job a stage, and a first look of one scenario: something is left to the units.
    const policy = JSON.parse(readFileSync(join(ROOT, HOSTED_WORK), 'utf8')) as object;
    repo.write(HOSTED_WORK, JSON.stringify({ ...policy, maxJobs: 1, jobStartMs: 1 }));
    repo.write('.gitignore', 'reports/\nnode_modules\n');
    repo.write('src/sum.mjs', 'export function sum(a, b) {\n  return a + b;\n}\n');
    suiteOf(repo);
    // The configuration of this repository, whose plugin is a path of this repository.
    repo.write(
      FIRST_RUN_CONFIG,
      `import base from ${JSON.stringify(join(ROOT, FIRST_RUN_CONFIG))};\n` +
        `const placed = (name) => (name.startsWith('.') ? ${JSON.stringify(ROOT + '/')} + name : name);\n` +
        'export default { ...base, plugins: base.plugins.map(placed) };\n',
    );
    // Stryker links the node_modules of the directory it copies: a directory, whose packages are those of this one.
    mkdirSync(repo.path('node_modules'));
    for (const name of readdirSync(join(ROOT, 'node_modules')))
      symlinkSync(join(ROOT, 'node_modules', name), repo.path(join('node_modules', name)));
    repo.commit('first parent');
    repo.write('src/change.mjs', CHANGE);
    repo.commit('head');
  },
);

interface Judged {
  output: string;
  read: (path: string) => string;
}

When(
  'the jobs of the hosted gate judge it, Stryker playing the first run',
  { timeout: 600_000 },
  async function () {
    const repo = repository(this);
    // Outside the repository: Stryker copies the directory it runs in, and a run holds a FIFO its launcher keeps open.
    const runtime = mkdtempSync(join(tmpdir(), 'aos-gate-run-'));
    this.cleanups.push(() => rmSync(runtime, { recursive: true, force: true }));
    writeFileSync(
      join(runtime, '.architect-os-runtime-root'),
      'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
    );
    const env = this.admitFixture(runtime);
    const own = repo.workspace();
    const workspace = new Workspace(repo.dir, (path) => gateReportPath(env, path), own.replacement);
    const read = (path: string) => workspace.read(path) as string;
    let output = '';
    const out = { write: (text: string) => (output += text) };
    const run = async (...args: string[]) =>
      assert.equal(await runHostedGate(args, { root: repo.dir, out, workspace }), 0, output);

    await run('plan');
    await run('first', '1');
    const played = spawnSync(join(ROOT, 'node_modules/.bin/stryker'), ['run', FIRST_RUN_CONFIG], {
      cwd: repo.dir,
      env,
      encoding: 'utf8',
    });
    assert.equal(played.status, 0, played.stdout + played.stderr);
    workspace.write('reports/first-runs/1/native.json', read(FIRST_RUN_NATIVE));
    workspace.write('reports/first-runs/1/times.json', read(FIRST_RUN_TIMES));
    for (const job of ['evidence', 'lane 1', 'units', 'unit 1']) await run(...job.split(' '));
    await run('collect', '[1]', '[1]', '[1]', '[1]');
    this.state['judged'] = { output, read } satisfies Judged;
  },
);

Then('the jobs say:', function (text: string) {
  assert.equal((this.state['judged'] as Judged).output.trimEnd(), text);
});

interface ReportedMutant {
  readonly location: { readonly start: { readonly line: number } };
  readonly mutatorName: string;
  readonly status: string;
  readonly killedBy: readonly string[];
}

interface Reported {
  readonly files: Record<string, { source: string; mutants: ReportedMutant[] }>;
  readonly testFiles: Record<string, { tests: { id: string; name: string }[] }>;
}

Then('the mutants of its change are:', function (table: DataTable) {
  const { read } = this.state['judged'] as Judged;
  const { files, testFiles } = JSON.parse(read('reports/mutation/mutation.json')) as Reported;
  const names = new Map(
    Object.values(testFiles).flatMap(({ tests }) => tests.map(({ id, name }) => [id, name])),
  );
  const { source, mutants } = files['src/change.mjs'] as Reported['files'][string];
  const lines = source.split('\n');
  assert.deepEqual(
    mutants.map(({ location, mutatorName, status, killedBy }) => ({
      code: (lines[location.start.line - 1] as string).trim(),
      mutator: mutatorName,
      status,
      'killed by': killedBy.map((id) => names.get(id)).join(', '),
    })),
    table.hashes(),
  );
});
