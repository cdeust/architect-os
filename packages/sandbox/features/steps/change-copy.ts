import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { contents, directories, emittedIn, verifyCopy } from '../../src/change-check.js';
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

Given('a project with binary data, executable code, links and Git metadata', function () {
  const root = mkdtempSync(join(tmpdir(), 'change-evidence-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  put(root, '.git/HEAD', 'not part of evidence');
  put(root, 'src/data.txt', 'abc');
  put(root, 'src/run.js', 'abc');
  put(root, 'config.txt', 'abc');
  chmodSync(join(root, 'src/data.txt'), 0o640);
  chmodSync(join(root, 'src/run.js'), 0o750);
  chmodSync(join(root, 'config.txt'), 0o640);
  writeFileSync(join(root, 'src/binary'), Buffer.from([0x00, 0xff]));
  chmodSync(join(root, 'src/binary'), 0o640);
  symlinkSync('src', join(root, 'link'));
  this.state['manifestRoot'] = root;
});

Then('its evidence includes exactly the file fingerprints and symbolic link targets', function () {
  const root = this.state['manifestRoot'] as string;
  const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  assert.deepEqual(
    contents(root),
    new Map([
      ['config.txt', '0:' + abc],
      ['link', 'link:src'],
      ['src/data.txt', '0:' + abc],
      ['src/run.js', '72:' + abc],
      ['src/binary', '0:06eb7d6a69ee19e5fbdf749018d3d2abfa04bcbd1365db312eb86dc7169389b8'],
    ]),
  );
});

Then('selecting a subtree and one file from its evidence excludes other entries', function () {
  const root = this.state['manifestRoot'] as string;
  assert.deepEqual(
    [
      ...contents(
        root,
        (path) => path.endsWith('/run.js'),
        (dir) => dir === 'src',
      ).keys(),
    ],
    ['src/run.js'],
  );
  assert.deepEqual(
    [
      ...contents(
        root,
        () => true,
        () => false,
      ).keys(),
    ].sort(),
    ['config.txt', 'link'],
  );
  assert.equal(contents(root, () => false).size, 0);
});

Given('an input tree with earlier JavaScript and a package directory', function () {
  this.state['emissionInputs'] = new Map([
    ['earlier.js', 'previous'],
    ['pkg/keep.txt', 'unchanged'],
  ]);
});

When('the compiler also produces the file {string}', function (file: string) {
  const before = this.state['emissionInputs'] as Map<string, string>;
  const after = new Map(before);
  if (!before.has(file)) after.set(file, 'emitted');
  this.state['emissionRoots'] = [...emittedIn(before, after)].sort();
});

Then('the new compiler output root is {string}', function (root: string) {
  assert.deepEqual(this.state['emissionRoots'], root === 'none' ? [] : [root]);
});

When('the second copy adds {string}', function (file: string) {
  const root = this.state['copyComparison'] as string;
  put(join(root, 'after'), file, 'new file');
});

Then('the comparison with the root and dist as compiler outputs says {string}', function (verdict: string) {
  const root = this.state['copyComparison'] as string;
  const compare = () =>
    verifyCopy({
      root: join(root, 'after'),
      files: contents(join(root, 'before')),
      outputDirs: new Set(['.', 'dist']),
    });
  if (verdict === 'unchanged') assert.doesNotThrow(compare);
  else assert.throws(compare, (error) => error instanceof Error && error.message.startsWith(verdict));
});

When('the post-compilation snapshot {string}', function (difference: string) {
  const before = this.state['emissionInputs'] as Map<string, string>;
  const after = new Map(before);
  after.set('new-output/main.js', 'emitted');
  if (difference === 'changes a source') after.set('earlier.js', 'revised source');
  else if (difference === 'is missing a source') after.delete('pkg/keep.txt');
  this.state['emissionAfter'] = after;
});

Then('compiler observation {string}', function (expected: string) {
  const before = this.state['emissionInputs'] as Map<string, string>;
  const after = this.state['emissionAfter'] as Map<string, string>;
  if (expected === 'identifies the new output') {
    assert.deepEqual([...emittedIn(before, after)], ['new-output']);
  } else assert.throws(() => emittedIn(before, after), /the tested copy changed/);
});

Given('a copy containing a named pipe instead of a regular document', function () {
  const folder = mkdtempSync(join(tmpdir(), 'change-pipe-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const pipe = join(folder, 'document');
  assert.equal(spawnSync('mkfifo', [pipe]).status, 0);
  this.state['pipeRoot'] = folder;
});

Then('the manifest cannot establish its evidence and does not read the pipe', function () {
  // A pipe is not a finite document; prevent accidental blocking reads by observing the file API.
  const called = mock.method(fs, 'readFileSync', () => {
    throw Error('a regular file read was attempted');
  });
  syncBuiltinESMExports();
  try {
    const folder = this.state['pipeRoot'] as string;
    assert.throws(() => contents(folder), /unreadable file of the tested copy.*document/);
    assert.equal(called.mock.callCount(), 0);
  } finally {
    called.mock.restore();
    syncBuiltinESMExports();
  }
});

Given('an empty input snapshot', function () {
  this.state['emissionInputs'] = new Map<string, string>();
});

Then('verification visits only the tracked and emitted directory trees', function () {
  const root = this.state['copyComparison'] as string;
  const before = contents(join(root, 'before'));
  const after = join(root, 'after');
  // An ordinary report in an unrelated fixture directory need not be read or visited.
  // Measure the scope of the real directory traversal rather than imposing artificial failures on it.
  const read = mock.method(fs, 'readdirSync');
  syncBuiltinESMExports();
  try {
    verifyCopy({ root: after, files: before, outputDirs: new Set(['dist']) });
    const visited = read.mock.calls.map(({ arguments: [path] }) => path);
    assert.deepEqual(new Set(visited), new Set([after, join(after, 'src'), join(after, 'dist')]));
  } finally {
    read.mock.restore();
    syncBuiltinESMExports();
  }
});

Given('an input tree with shared ancestors and a top-level file', function () {
  this.state['emissionInputs'] = new Map([
    ['pkg/src/lib/a.ts', 'a'],
    ['pkg/src/lib/b.ts', 'b'],
    ['pkg/src/tools/c.ts', 'c'],
    ['pkg/readme.txt', 'r'],
    ['top.ts', 't'],
  ]);
});

Given('an ordinary nested project with shared ancestors and a top-level document', function () {
  const root = mkdtempSync(join(tmpdir(), 'change-ancestors-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  for (const file of [
    'pkg/src/lib/a.ts',
    'pkg/src/lib/b.ts',
    'pkg/src/tools/c.ts',
    'pkg/readme.txt',
    'top.ts',
  ])
    put(root, file, 'ordinary file');
  this.state['ancestorRoot'] = root;
});

Then(
  'the known directories include the shared ancestors exactly once and none of the file paths',
  function () {
    const root = this.state['ancestorRoot'] as string;
    const known = directories(contents(root).keys());
    assert.deepEqual(known, new Set(['pkg', 'pkg/src', 'pkg/src/lib', 'pkg/src/tools']));
  },
);
