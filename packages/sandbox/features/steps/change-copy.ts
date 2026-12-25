import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { contents, emittedIn, verifyCopy } from '../../src/change-check.js';
import { Given, Then, When } from './helpers.js';

const put = (root: string, file: string, bytes: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), bytes);
};

Given('two copies of a project with a tracked source, compiled module and configuration', function () {
  const root = mkdtempSync(join(tmpdir(), 'change-copy-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  for (const side of ['before', 'after']) {
    const folder = join(root, side);
    put(folder, 'src/core.ts', 'export const n = 1;');
    put(folder, 'dist/core.js', 'export const n = 1;');
    put(folder, 'config.json', '{}');
    symlinkSync('src', join(folder, 'workspace'));
  }
  this.state['copyComparison'] = root;
});

When('the second project copy contains {string}', function (difference: string) {
  const folder = join(this.state['copyComparison'] as string, 'after');
  const changes: Record<string, () => void> = {
    'the same bytes and paths': () => {},
    'a report in fresh scratch': () => put(folder, 'scratch/report.txt', 'done'),
    'another tracked source': () => put(folder, 'src/core.ts', 'export const n = 2;'),
    'another compiled module': () => put(folder, 'dist/core.js', 'export const n = 2;'),
    'no configuration': () => rmSync(join(folder, 'config.json')),
    'a further nested built module': () => put(folder, 'dist/nested/other.js', 'export {};'),
    'different executable bits': () => chmodSync(join(folder, 'src/core.ts'), 0o755),
    'a different linked workspace': () => {
      rmSync(join(folder, 'workspace'));
      symlinkSync('dist', join(folder, 'workspace'));
    },
  };
  changes[difference]!();
});

Then('the evidence comparison of the two project copies says {string}', function (expected: string) {
  const root = this.state['copyComparison'] as string;
  const compare = () =>
    verifyCopy({
      root: join(root, 'after'),
      files: contents(join(root, 'before')),
      outputDirs: new Set(['dist']),
    });
  if (expected === 'unchanged') assert.doesNotThrow(compare);
  else assert.throws(compare, (error) => error instanceof Error && error.message.startsWith(expected));
});

Given('a source tree already containing a package and a top-level module', function () {
  this.state['inputNames'] = new Map([
    ['packages/core/src/mod.ts', 's'],
    ['top.ts', 's'],
  ]);
});
When('its compiler emits into a new nested output and alongside the top-level source', function () {
  const inputs = this.state['inputNames'] as Map<string, string>;
  const files = new Map(inputs);
  files.set('packages/core/dist/nested/mod.js', 'm');
  files.set('top.js', 'm');
  files.set('misc/info.tsbuildinfo', 'i');
  this.state['emittedRoots'] = [...emittedIn(inputs, files)].sort();
});
Then('the measured output roots are the new output directory and the project root', function () {
  assert.deepEqual(this.state['emittedRoots'], ['.', 'packages/core/dist']);
});
