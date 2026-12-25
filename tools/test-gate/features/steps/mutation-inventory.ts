import { PluginKind } from '@stryker-mutator/api/plugin';
import { Instrumenter } from '@stryker-mutator/instrumenter';
import { noopLogger } from '@stryker-mutator/util';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readPartIgnorer, strykerPlugins } from '../../src/infrastructure/first-run-plugin.js';
import { FIRST_RUN } from '../../src/infrastructure/first-run.js';
import { GitRepository } from '../../src/infrastructure/git.js';
import { perimeterIn, settled } from '../../src/infrastructure/hosted-job.js';
import { catalog } from '../../src/infrastructure/mutation-catalog.js';
import { mutationLots } from '../../src/infrastructure/mutation-inventory.js';
import type { Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { Given, Then, When, repository, type GateWorld } from './repository.js';

// Steps of features/mutation-inventory.feature: the mutants of the changed lines, discovered by Stryker's instrumenter
// from the tree, and the plugin that keeps an instrumentation to them. The inventory is what every job of the gate plans
// from (gate-plan.ts).

/** The ignorer of the inventory the gate repository holds. */
export function fixtureIgnorer(repo: ReturnType<typeof repository>) {
  return readPartIgnorer(repo.dir, repo.path(FIRST_RUN));
}

When('the gate inventories the mutation scope', async function () {
  const repo = repository(this);
  const job = settled({ root: repo.dir, out: { write: () => undefined }, workspace: repo.workspace() });
  const git = new GitRepository(repo.dir);
  try {
    const config = repo.layout();
    const perimeter = perimeterIn({ job, config, repository: git, judged: git.judged(config.destination) });
    const lots = await mutationLots(repo.dir, perimeter, config.canary?.file, (file) =>
      job.workspace.readSource(file),
    );
    this.state['mutation inventory'] = lots;
    repo.write(FIRST_RUN, JSON.stringify({ lots }));
  } catch (error) {
    this.state['mutation inventory'] = error;
  }
});

export function inventoryOf(world: GateWorld): Lot[] {
  const found = world.state['mutation inventory'];
  if (found instanceof Error) throw found;
  assert.ok(Array.isArray(found), 'the mutation scope must be inventoried first');
  return found as Lot[];
}

function inventoryRefused(world: GateWorld, message: string): void {
  const found = world.state['mutation inventory'];
  assert.ok(found instanceof Error, 'an inventory was made');
  assert.equal(found.message, message);
}

Then('the mutation inventory is refused with {string}', function (message: string) {
  inventoryRefused(this, message);
});

Then('the mutation inventory is refused with:', function (message: string) {
  inventoryRefused(this, message);
});

Then('the registered native plugin reads the inventory from its working directory', function () {
  const repo = repository(this);
  const plugin = strykerPlugins.find(({ kind }) => kind === PluginKind.Ignore);
  assert.ok(plugin);
  assert.equal(plugin.name, 'gate-lots');
  const cwd = process.cwd();
  const previous = process.env;
  const env = repo.admittedEnvironment();
  const admitted = join(env.ARCHITECT_OS_RUN_DIR!, FIRST_RUN);
  mkdirSync(dirname(admitted), { recursive: true });
  writeFileSync(admitted, repo.read(FIRST_RUN));
  repo.remove(FIRST_RUN);
  try {
    process.env = { ...previous, ...env };
    process.chdir(repo.dir);
    const ignorer = (plugin.factory as unknown as () => ReturnType<typeof readPartIgnorer>)();
    const file = repo.path('src/scoped.mjs');
    assert.equal(ignorer.shouldIgnore({ hub: { file: { opts: { filename: file } } }, node: {} }), undefined);
  } finally {
    process.chdir(cwd);
    process.env = previous;
  }
});

Then('the native plugin refuses an inventory with invalid UTF-8 bytes or a byte-order mark', function () {
  const repo = repository(this);
  const path = repo.path(FIRST_RUN);
  const valid = readFileSync(path);
  const malformed = Buffer.from(valid);
  const insideQuotedPath = malformed.indexOf(Buffer.from('src/scoped.mjs'));
  assert(insideQuotedPath >= 0);
  malformed[insideQuotedPath] = 255;
  writeFileSync(path, malformed);
  assert.throws(() => fixtureIgnorer(repo), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
  writeFileSync(path, Buffer.concat([Buffer.from('\uFEFF'), valid]));
  assert.throws(() => fixtureIgnorer(repo), SyntaxError);
});

Given('the gate source {string} begins with a byte-order mark', function (file: string) {
  repository(this).write(file, '\uFEFFexport const value = true;\n');
});

Then('the inventory source digest includes every byte of {string}', function (file: string) {
  const lot = inventoryOf(this).find((item) => item.file === file);
  assert.ok(lot);
  const bytes = readFileSync(repository(this).path(file));
  assert.equal(lot.sourceSha256, createHash('sha256').update(bytes).digest('hex'));
});

Then('the inventory files are {string}', function (paths: string) {
  assert.deepEqual(
    inventoryOf(this).map(({ file }) => file),
    paths.split(', '),
  );
});

Then('the mutation plugin retains an unlocated node of {string}', function (file: string) {
  const repo = repository(this);
  assert.equal(
    fixtureIgnorer(repo).shouldIgnore({
      hub: { file: { opts: { filename: repo.path(file) } } },
      node: {},
    } as never),
    undefined,
  );
});

Then('the whole-file plugin retains the unmutated identifier of {string}', function (file: string) {
  const repo = repository(this);
  const loc = { start: { line: 1, column: 13 }, end: { line: 1, column: 18 } };
  assert.equal(
    fixtureIgnorer(repo).shouldIgnore({
      hub: { file: { opts: { filename: repo.path(file) } } },
      node: { loc },
    } as never),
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
  const lots = inventoryOf(this);
  const [lot] = lots;
  assert.equal(lots.length, 1);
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
  const lot = inventoryOf(this).find((candidate) => candidate.file === file);
  assert.ok(lot);
  assert.equal(lot.whole, true);
  assert.deepEqual(lot.mutants, []);
});

Then('the inventory retains the native ignore reason', function () {
  const fixture = inventoryOf(this).find(({ file }) => file === 'src/scoped.mjs');
  assert.ok(fixture);
  const mutant = fixture.mutants.find(({ mutatorName }) => mutatorName === 'BooleanLiteral');
  assert.ok(mutant);
  assert.match(mutant.ignored ?? '', /fixture reason/);
});

// An active mutant beyond the inventory, or one missing from it, makes the gate refuse the report of the first run
// (`verifyMutationLots`): the plugin leaves active exactly those the inventory holds.
Then(
  'an instrumentation limited by the plugin holds the active mutants of the inventory, and no other',
  async function () {
    const repo = repository(this);
    const lots = inventoryOf(this);
    const instrumented = await new Instrumenter(noopLogger).instrument(
      lots.map(({ file }) => ({ name: repo.path(file), content: repo.read(file), mutate: true })),
      { plugins: null, excludedMutations: [], ignorers: [fixtureIgnorer(repo)] },
    );
    const identity = (file: string, line: number, column: number, name: string, replacement: string) =>
      [file, line, column, name, replacement].join(' ');
    const active = instrumented.mutants
      .filter(({ status }) => status !== 'Ignored')
      .map(({ fileName, location: { start }, mutatorName, replacement }) =>
        identity(fileName, start.line + 1, start.column + 1, mutatorName, replacement),
      );
    const planned = lots.flatMap(({ file, mutants }) =>
      mutants
        .filter(({ ignored }) => ignored === null)
        .map(({ start, mutatorName, replacement }) =>
          identity(repo.path(file), start.line, start.column, mutatorName, replacement),
        ),
    );
    assert.deepEqual(active.sort(), planned.sort());
  },
);

Then(
  'the {word} catalogue of the suite is refused when it is empty or partly invalid',
  async function (profile) {
    const repo = repository(this);
    const read = () => catalog(repo.dir, profile as 'default' | 'mutation');
    repo.write(
      'cucumber.mjs',
      `const own = { paths: ['specs/*.feature'] };\nexport default ${profile === 'default' ? 'own' : '{}'};\n` +
        'export const mutation = own;\n',
    );
    repo.write('specs/empty.feature', 'Feature: no examples\n');
    const refused = { message: `profil Cucumber ${profile} incomplet ou illisible` };
    await assert.rejects(read(), refused);
    repo.holdSpecs(['green.feature']);
    const valid = await read();
    assert.equal(valid.length, 4);
    assert.ok(valid.includes('specs/green.feature:12'));
    repo.write('specs/bad.feature', 'Not a Gherkin feature\n');
    await assert.rejects(read(), refused);
  },
);
