import assert from 'node:assert/strict';
import { readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_PATH } from '../../src/infrastructure/config.js';
import { FIXTURES, Given, Then, repository } from './repository.js';

// The keys of the configuration that speak of the mutants, the cucumber.mjs of a fixture repository, and the edits a
// scenario makes to the mutation report `check` reads.

const MUTATION = 'reports/mutation/mutation.json';
const ROOT_MODULES = join(FIXTURES, '..', '..', '..', 'node_modules');

interface Mutant {
  id: string;
}

interface Report {
  files: Record<string, { source: string; mutants: Mutant[] }>;
}

function editReport(world: Parameters<typeof repository>[0], edit: (report: Report) => void): void {
  const repo = repository(world);
  const report = JSON.parse(repo.read(MUTATION)) as Report;
  edit(report);
  repo.write(MUTATION, JSON.stringify(report));
}

Given('the gate repository can run the fixture suite with cucumber-js', function () {
  const repo = repository(this);
  repo.write('.gitignore', 'reports/\nnode_modules\n');
  symlinkSync(ROOT_MODULES, repo.path('node_modules'));
  repo.write(
    'specs/steps/steps.mjs',
    readFileSync(join(FIXTURES, 'suite', 'specs', 'steps', 'steps.mjs'), 'utf8'),
  );
  repo.write(
    'cucumber.mjs',
    "export default {};\nexport const replay = { import: ['specs/steps/*.mjs'], retry: 0, strict: true };\n",
  );
});

Given('the gate configuration declares the mutants', function () {
  const repo = repository(this);
  const config = JSON.parse(repo.read(CONFIG_PATH)) as Record<string, unknown>;
  config['mutants'] = { profile: 'replay', work: 'reports/mutants' };
  repo.write(CONFIG_PATH, JSON.stringify(config));
});

Given('the gate configuration declares the canary {string} with:', function (file: string, text: string) {
  const repo = repository(this);
  const config = JSON.parse(repo.read(CONFIG_PATH)) as Record<string, unknown>;
  config['canary'] = { file, functions: JSON.parse(text) as unknown };
  repo.write(CONFIG_PATH, JSON.stringify(config));
});

Given('the gate mutation report keeps only the mutants {string}', function (ids: string) {
  const kept = new Set(ids.split(', '));
  editReport(this, (report) => {
    for (const file of Object.values(report.files)) file.mutants = file.mutants.filter((m) => kept.has(m.id));
  });
});

Then('the gate output includes {string}', function (expected: string) {
  const actual = repository(this).output;
  assert.ok(actual.includes(expected), actual);
});

Given(
  'the file {string} of the gate mutation report is renamed {string}',
  function (from: string, to: string) {
    editReport(this, (report) => {
      const file = report.files[from];
      assert.ok(file !== undefined, `${from} is not in the mutation report`);
      delete report.files[from];
      report.files[to] = file;
    });
  },
);

Given(
  'the gate mutation report has first a Killed StringLiteral mutant {string} on line {int} of {string}',
  function (id: string, line: number, path: string) {
    editReport(this, (report) => {
      const file = report.files[path];
      assert.ok(file !== undefined, `${path} is not in the mutation report`);
      const synthetic = {
        id,
        mutatorName: 'StringLiteral',
        replacement: '""',
        status: 'Killed',
        static: false,
        killedBy: [],
        coveredBy: [],
        location: { start: { line, column: 1 }, end: { line, column: 2 } },
      };
      file.mutants.unshift(synthetic);
    });
  },
);

Given('the gate mutation report mutated {string}', function (patterns: string) {
  editReport(this, (report) => {
    (report as Report & { config: { mutate: string[] } }).config.mutate = patterns.split(', ');
  });
});
