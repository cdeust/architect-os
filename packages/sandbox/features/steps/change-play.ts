import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  contents,
  withEntryDiagnostic,
  latestUnloaded,
  play,
  runnerHelpers,
  withRecording,
} from '../../src/change-check.js';
import { CHANGE_PROJECT } from '../change-project.js';
import { Given, When, Then, ROOT, stored } from './helpers.js';

Given('an isolated feature with an ordinary case and a database case', function () {
  const folder = mkdtempSync(join(tmpdir(), 'change-play-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const root = join(folder, 'copy');
  mkdirSync(join(root, 'features', 'steps'), { recursive: true });
  mkdirSync(join(folder, 'root'), { mode: 0o700 });
  writeFileSync(
    join(folder, 'root', '.architect-os-runtime-root'),
    'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
  );
  writeFileSync(join(root, 'aos'), CHANGE_PROJECT.aos!);
  chmodSync(join(root, 'aos'), 0o700);
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(join(root, 'cucumber.mjs'), CHANGE_PROJECT['cucumber.mjs']!);
  symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'), 'dir');
  writeFileSync(
    join(root, 'features', 'ordinary.feature'),
    'Feature: ordinary\n  Scenario: arithmetic\n    Then two and two are four\n\n  @postgres\n  Scenario: needs a database\n    Then a database would be necessary\n',
  );
  writeFileSync(
    join(root, 'features', 'steps', 'ordinary.mjs'),
    `import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
Then('two and two are four', () => assert.equal(2+2, 4));
Then('a database would be necessary', () => { throw Error('this scenario needs a database'); });\n`,
  );
  this.state['changeRoot'] = { folder, root };
});

When('the driver observes a real run of the ordinary case', function () {
  const { folder, root } = stored<{ folder: string; root: string }>(this, 'changeRoot');
  const events: string[] = [];
  class ObservedFiles extends Map<string, string> {
    override keys() {
      events.push('observe copy');
      return super.keys();
    }
  }
  const files = new ObservedFiles(contents(root));
  const start = ((command: string, args: string[], opts: SpawnSyncOptions) => {
    events.push('start runner');
    assert.deepEqual(args.slice(0, 7), [
      '--',
      'node',
      'node_modules/@cucumber/cucumber/bin/cucumber.js',
      '--profile',
      'replay',
      '--tags',
      'not @postgres',
    ]);
    // This fixture observes the actual driver contract. Keep all the named options and never
    // forward an opaque options object to a synchronous launch (journal §417).
    assert.deepEqual(Object.keys(opts).sort(), ['cwd', 'env', 'killSignal', 'stdio', 'timeout']);
    const { cwd, env, stdio, killSignal, timeout } = opts;
    return spawnSync(command, args, { cwd, env, stdio, killSignal, timeout });
  }) as typeof spawnSync;
  const common = { path: 'features/ordinary.feature', steps: '[]', own: '[]' };
  const cases = [
    { ...common, line: 2, title: 'arithmetic' },
    {
      ...common,
      line: 6,
      title: 'needs a database',
      result: { status: 'database' as const, why: 'requires PostgreSQL' },
    },
  ];
  const checked = play(
    { folder, worktree: root, now: Date.now, start },
    {
      root,
      taken: [],
      files,
      outputDirs: new Set(),
      compiled: { code: 0, signal: null, stopped: false, ending: 'exit 0', said: '' },
      tookMs: 0,
    },
    cases,
    Date.now() + 20_000,
  );
  this.state['changePlay'] = { checked, events };
});

Then('the copy is observed before and after one runner', function () {
  const { events } = stored<{ events: string[] }>(this, 'changePlay');
  assert.deepEqual(events, ['observe copy', 'start runner', 'observe copy']);
});

Then('both the passed case and the known database case retain their results', function () {
  const { checked } = stored<{ checked: ReturnType<typeof play> }>(this, 'changePlay');
  assert.deepEqual([...checked.results.entries()].map(([key, { status }]) => [key, status]).sort(), [
    ['["features/ordinary.feature",2]', 'passed'],
    ['["features/ordinary.feature",6]', 'database'],
  ]);
  assert.deepEqual(checked.unloaded, []);
});

Given('a runner scratch folder with its recording, formatter and config', function () {
  const folder = mkdtempSync(join(tmpdir(), 'change-helpers-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  for (const file of ['messages.ndjson', 'record.mjs', 'config.mjs']) writeFileSync(join(folder, file), file);
  this.state['changeHelpers'] = folder;
});

Then('the helper snapshot names its formatter and config alone', function () {
  const folder = stored<string>(this, 'changeHelpers');
  assert.deepEqual([...runnerHelpers(folder).keys()].sort(), ['config.mjs', 'record.mjs']);
});

Then(
  'recording observations with second device {int}, inode {int}, regular {string} should {string}',
  function (dev: number, ino: number, regular: string, result: string) {
    const first = { dev: 12, ino: 34, isFile: () => true };
    const next = { dev, ino, isFile: () => regular === 'yes' };
    let reads = 0;
    const read = () => {
      reads++;
      return 'recorded messages';
    };
    if (result === 'agree') {
      assert.equal(withRecording(first, next, read), 'recorded messages');
      assert.equal(reads, 1);
    } else {
      assert.throws(() => withRecording(first, next, read), /the runner recording was replaced/);
      assert.equal(reads, 0);
    }
  },
);

Then(
  'the entry diagnostic {string} with changed file {string} should {string}',
  function (said: string, path: string, result: string) {
    let reads = 0;
    const check = () =>
      withEntryDiagnostic(said.replaceAll('\\n', '\n'), [{ status: 'M', path }], () => {
        reads++;
        return 'recorded messages';
      });
    if (result === 'allow') {
      assert.equal(check(), 'recorded messages');
      assert.equal(reads, 1);
    } else {
      assert.throws(check, /the entry of the repository started no runner:/);
      assert.equal(reads, 0);
    }
  },
);

Then(
  'prior unloaded files {string} and new files {string} establish {string}',
  function (prior: string, next: string, result: string) {
    const observations = (name: string) =>
      name === 'none'
        ? []
        : [{ what: 'Does not load there:', place: name, why: 'import lacks a declaration' }];
    assert.deepEqual(latestUnloaded(observations(prior), observations(next)), observations(result));
  },
);
