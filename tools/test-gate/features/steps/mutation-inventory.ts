import assert from 'node:assert/strict';
import { Instrumenter } from '@stryker-mutator/instrumenter';
import { noopLogger } from '@stryker-mutator/util';
import { PluginKind } from '@stryker-mutator/api/plugin';
import { readNativeLotIgnorer, strykerPlugins } from '../../src/infrastructure/stryker-lot-plugin.js';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGate } from '../../src/infrastructure/gate.js';
import { mutationCatalog } from '../../src/infrastructure/mutation-catalog.js';
import { literalStrykerPattern } from '../../src/infrastructure/stryker-pattern.js';
import { Given, Then, When, repository } from './repository.js';

export function fixtureIgnorer(repo: ReturnType<typeof repository>) {
  const ignorer = readNativeLotIgnorer(repo.dir, repo.path('reports/mutation-inventory.json'));
  assert.ok(ignorer, 'the native inventory must produce a working ignorer for the instrumenter');
  return ignorer;
}

export type Inventory = {
  head: string;
  lots: {
    file: string;
    sourceSha256: string;
    whole: boolean;
    lines: number[];
    mutants: {
      start: { line: number; column: number };
      end: { line: number; column: number };
      mutatorName: string;
      replacement: string;
      ignored: string | null;
    }[];
  }[];
};

Then('the registered native plugin reads the inventory from its working directory', function () {
  const repo = repository(this);
  assert.equal(strykerPlugins.length, 1);
  const [plugin] = strykerPlugins;
  assert.ok(plugin);
  assert.equal(plugin.name, 'gate-native-lots');
  assert.equal(plugin.kind, PluginKind.Ignore);
  const cwd = process.cwd();
  const previous = process.env;
  const env = repo.admittedEnvironment();
  mkdirSync(join(env.ARCHITECT_OS_RUN_DIR!, 'reports'), { recursive: true });
  writeFileSync(
    join(env.ARCHITECT_OS_RUN_DIR!, 'reports', 'mutation-inventory.json'),
    repo.read('reports/mutation-inventory.json'),
  );
  repo.remove('reports/mutation-inventory.json');
  try {
    process.env = { ...previous, ...env };
    process.chdir(repo.dir);
    const ignorer = plugin.factory();
    assert.ok(ignorer, 'the registered factory returns an ignorer');
    const file = repo.path('src/scoped.mjs');
    assert.equal(ignorer.shouldIgnore({ hub: { file: { opts: { filename: file } } }, node: {} }), undefined);
  } finally {
    process.chdir(cwd);
    process.env = previous;
  }
});

Then('the native plugin refuses an inventory with invalid UTF-8 bytes or a byte-order mark', function () {
  const repo = repository(this);
  const path = repo.path('reports/mutation-inventory.json');
  const valid = readFileSync(path);
  const malformed = Buffer.from(valid);
  const insideQuotedPath = malformed.indexOf(Buffer.from('src/scoped.mjs'));
  assert(insideQuotedPath >= 0);
  malformed[insideQuotedPath] = 255;
  writeFileSync(path, malformed);
  assert.throws(() => readNativeLotIgnorer(repo.dir, repo.path('reports/mutation-inventory.json')), {
    code: 'ERR_ENCODING_INVALID_ENCODED_DATA',
  });
  writeFileSync(path, Buffer.concat([Buffer.from('\uFEFF'), valid]));
  assert.throws(
    () => readNativeLotIgnorer(repo.dir, repo.path('reports/mutation-inventory.json')),
    SyntaxError,
  );
});

Given('the gate source {string} begins with a byte-order mark', function (file: string) {
  const repo = repository(this);
  repo.write(file, '\uFEFFexport const value = true;\n');
});

Then('the inventory source digest includes every byte of {string}', function (file: string) {
  const repo = repository(this);
  const lot = readInventory(this).lots.find((item) => item.file === file);
  assert.ok(lot);
  const bytes = readFileSync(repo.path(file));
  assert.equal(lot.sourceSha256, createHash('sha256').update(bytes).digest('hex'));
});

When('the gate inventories the mutation scope', function () {
  return repository(this).run(['inventory', '--job', 'linux']);
});

export function readInventory(world: Parameters<typeof repository>[0]): Inventory {
  const repo = repository(world);
  assert.equal(repo.exitCode, 0);
  const result = JSON.parse(repo.read('reports/mutation-inventory.json')) as Inventory;
  assert.match(result.head, /^[a-f0-9]{40}$/);
  return result;
}

Then('the inventory files are {string}', function (paths: string) {
  assert.deepEqual(
    readInventory(this).lots.map(({ file }) => file),
    paths.split(', '),
  );
});

Then('the mutation plugin retains an unlocated node of {string}', function (file: string) {
  const repo = repository(this);
  const plugin = readNativeLotIgnorer(repo.dir, repo.path('reports/mutation-inventory.json'));
  assert.equal(
    plugin.shouldIgnore({ hub: { file: { opts: { filename: repo.path(file) } } }, node: {} }),
    undefined,
  );
});

Then('the whole-file plugin retains the unmutated identifier of {string}', function (file: string) {
  const repo = repository(this);
  const plugin = readNativeLotIgnorer(repo.dir, repo.path('reports/mutation-inventory.json'));
  const loc = { start: { line: 1, column: 13 }, end: { line: 1, column: 18 } };
  assert.equal(
    plugin.shouldIgnore({ hub: { file: { opts: { filename: repo.path(file) } } }, node: { loc } }),
    undefined,
  );
});

Then('native instrumentation refuses the unplanned file {string}', async function (file: string) {
  const repo = repository(this);
  const name = repo.path(file);
  await assert.rejects(
    new Instrumenter(noopLogger).instrument([{ name, content: 'export const value = true;', mutate: true }], {
      plugins: null,
      excludedMutations: [],
      ignorers: [fixtureIgnorer(repo)],
    }),
    { message: 'instrumentation hors inventaire : ' + name },
  );
});

Then('the mutation inventory retains the scoped multiline nodes', function () {
  const result = readInventory(this);
  const [lot] = result.lots;
  assert.equal(result.lots.length, 1);
  assert.ok(lot);
  assert.equal(lot.file, 'src/scoped.mjs');
  assert.equal(lot.whole, false);
  assert.deepEqual(lot.lines, [4]);
  assert.equal(lot.sourceSha256, createHash('sha256').update(repository(this).read(lot.file)).digest('hex'));
  assert(lot.mutants.some((mutant) => mutant.mutatorName === 'BlockStatement' && mutant.start.line === 2));
  assert(lot.mutants.some((mutant) => mutant.mutatorName === 'EqualityOperator' && mutant.start.line === 3));
  assert(lot.mutants.every((mutant) => mutant.start.line <= 4 && mutant.end.line >= 4));
});

Then('the inventory marks {string} as whole', function (file: string) {
  const result = readInventory(this);
  const lot = result.lots.find((candidate) => candidate.file === file);
  assert.ok(lot);
  assert.equal(lot.whole, true);
  assert.deepEqual(lot.mutants, []);
});

/** An output that, on the announcement of the inventory, finds the inventory written, then fails. */
function interruptedOutput(repo: ReturnType<typeof repository>, inventory: string) {
  const seen = { output: '', wasWritten: false };
  const write = (text: string) => {
    if (!text.startsWith('inventaire ')) return void (seen.output += text);
    const published = JSON.parse(repo.read(inventory));
    assert.ok(Array.isArray(published.lots));
    seen.wasWritten = true;
    throw new Error('fixture output interrupted');
  };
  return { seen, out: { write } };
}

Then('the inventory announcement failure invalidates the written inventory', async function () {
  const repo = repository(this);
  const inventory = 'reports/mutation-inventory.json';
  const { seen, out } = interruptedOutput(repo, inventory);
  const code = await runGate(['node', 'test-gate', 'inventory', '--job', 'linux'], {
    root: repo.dir,
    env: {},
    out,
  });
  assert.equal(code, 1, seen.output);
  assert.equal(seen.output, 'porte de test : fixture output interrupted\n');
  assert.equal(seen.wasWritten, true);
  assert.equal(repo.exists(inventory), false);
});

Then('the mutation inventory is refused', function () {
  const repo = repository(this);
  assert.equal(repo.exitCode, 1);
  assert.equal(repo.exists('reports/mutation-inventory.json'), false);
});

Then('the inventory retains the native ignore reason', function () {
  const result = readInventory(this);
  const fixture = result.lots.find(({ file }) => file === 'src/scoped.mjs');
  assert.ok(fixture);
  const mutant = fixture.mutants.find(({ mutatorName }) => mutatorName === 'BooleanLiteral');
  assert.ok(mutant);
  assert.match(mutant.ignored ?? '', /fixture reason/);
});

When('the native plugin instruments the inventory files', async function () {
  const repo = repository(this);
  const { lots } = readInventory(this);
  const instrumenter = new Instrumenter(noopLogger);
  const inputs = lots.map(({ file }) => ({ name: repo.path(file), content: repo.read(file), mutate: true }));
  const result = await instrumenter.instrument(inputs, {
    plugins: null,
    excludedMutations: [],
    ignorers: [fixtureIgnorer(repo)],
  });
  const files = Object.fromEntries(
    lots.map(({ file }) => [
      file,
      {
        source: repo.read(file),
        mutants: result.mutants
          .filter(({ fileName }) => fileName === repo.path(file))
          .map((mutant) => {
            const point = ({ line, column }: { line: number; column: number }) => ({
              line: line + 1,
              column: column + 1,
            });
            const { start, end } = mutant.location;
            return {
              ...mutant,
              status: mutant.status ?? 'Pending',
              location: { start: point(start), end: point(end) },
            };
          }),
      },
    ]),
  );
  // Stryker reports the patterns it was given: the literal pattern of each file (stryker.config.mjs).
  repo.write(
    'reports/mutation/native.json',
    JSON.stringify({
      files,
      config: { mutate: lots.map(({ file }) => literalStrykerPattern(repo.dir, file)) },
    }),
  );
});

Then('the native report names {string} as the file it mutated', function (pattern: string) {
  const { config } = JSON.parse(repository(this).read('reports/mutation/native.json')) as {
    config: { mutate: string[] };
  };
  assert.deepEqual(config.mutate, [pattern]);
});

When('the gate projects the native report', function () {
  return repository(this).run(['inventory-project', '--job', 'linux']);
});

Then('the verified projection contains only the inventory mutants', function () {
  const repo = repository(this);
  const { lots } = readInventory(this);
  const projected = JSON.parse(repo.read('reports/mutation/mutation.json'));
  assert.deepEqual(
    projected.gateNativeScope,
    lots.map(({ file, whole, lines }) => ({ file, whole, lines })),
  );
  for (const lot of lots) {
    const seen = projected.files[lot.file].mutants as unknown[];
    assert.equal(seen.length, lot.mutants.length);
  }
  assert.ok(repo.exists('reports/mutation/native.json'));
});

Given('the checked mutation projection is compact JSON', function () {
  const repo = repository(this);
  const path = 'reports/mutation/mutation.json';
  const compact = JSON.stringify(JSON.parse(repo.read(path)));
  repo.write(path, compact);
  this.state['compact mutation projection'] = compact;
});

Then('the mutation projection kept its original bytes', function () {
  assert.equal(
    repository(this).read('reports/mutation/mutation.json'),
    this.state['compact mutation projection'],
  );
});

When('the gate checks its mutation inventory', function () {
  return repository(this).run(['inventory-check', '--job', 'linux']);
});

Then('the mutation inventory check returns {string}', function (expected: string) {
  const repo = repository(this);
  assert.equal(repo.exitCode, expected === 'pass' ? 0 : 1, repo.output);
  assert.ok(repo.output.includes(expected === 'pass' ? 'lots de mutation vérifiés' : expected), repo.output);
});

Then('the independent mutation catalogue refuses empty and partly invalid sources', async function () {
  const repo = repository(this);
  const config = "export default {};\nexport const mutation = { paths: ['specs/*.feature'] };\n";
  repo.write('cucumber.mjs', config);
  repo.write('specs/empty.feature', 'Feature: no examples\n');
  await assert.rejects(mutationCatalog(repo.dir), /profil de mutation incomplet ou illisible/);
  repo.holdSpecs(['green.feature']);
  const valid = await mutationCatalog(repo.dir);
  assert.equal(valid.size, 4);
  assert.ok(valid.has('specs/green.feature:12'));
  repo.write('specs/bad.feature', 'Not a Gherkin feature\n');
  await assert.rejects(mutationCatalog(repo.dir), /profil de mutation incomplet ou illisible/);
});

When('the local multiline mutation report marks its enclosing and contained mutants killed', function () {
  const repo = repository(this);
  const path = 'reports/mutation/mutation.json';
  const report = JSON.parse(repo.read(path));
  const { mutants } = report.files['src/scoped.mjs'];
  assert.ok(mutants.some((m: { location: { start: { line: number } } }) => m.location.start.line < 3));
  for (const mutant of mutants) mutant.status = 'Killed';
  repo.write(path, JSON.stringify(report));
});

When(
  'the local multiline mutation report drops its enclosing mutant and retains {int} contained mutants',
  function (contained: number) {
    const repo = repository(this);
    const path = 'reports/mutation/mutation.json';
    const report = JSON.parse(repo.read(path));
    const file = report.files['src/scoped.mjs'];
    file.mutants = file.mutants.filter(
      (m: { location: { start: { line: number } } }) => m.location.start.line === 3,
    );
    assert.equal(file.mutants.length, contained);
    repo.write(path, JSON.stringify(report));
  },
);
