import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FIRST_RUN } from '../../tools/test-gate/src/infrastructure/first-run.js';
import { gateReportPath } from '../../tools/test-gate/src/infrastructure/report-paths.js';
import { ROOT, Then } from './helpers.js';

// The same launch as the mutation tool's: the Node of the suite, no loader, and an admitted run, whose report and
// temporary locations a configuration reads when it loads. The run is not the one of the suite: the first run of the gate
// plays this scenario too, and has its own part there.
Then(
  'plain Node imports {string}, whose test runner is {string} and whose Cucumber profile is {string}',
  function (file: string, runner: string, profile: string) {
    const runtime = mkdtempSync(join(tmpdir(), 'aos-mutation-config-'));
    this.cleanups.push(() => rmSync(runtime, { recursive: true, force: true }));
    writeFileSync(
      join(runtime, '.architect-os-runtime-root'),
      'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
    );
    const env = this.admitFixture(runtime);
    const part = gateReportPath(env, FIRST_RUN);
    mkdirSync(dirname(part), { recursive: true });
    writeFileSync(part, JSON.stringify({ lots: [], features: [], limitMs: 60_000 }));
    const said = '({ default: it }) => process.stdout.write(it.testRunner + " " + it.cucumber.profile)';
    const done = spawnSync(process.execPath, ['-e', `import('./${file}').then(${said})`], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
    });
    assert.equal(done.status, 0, done.stderr);
    assert.equal(done.stdout, runner + ' ' + profile);
  },
);

/** Refuses a text that starts the first run otherwise than by its file, or after an assignment. */
function assertOwnFile(text: string): void {
  const launches = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /\bstryker run\b/.test(line));
  assert.equal(launches.length, 1, 'one launch of the mutation tool');
  const launch = launches[0] as string;
  assert.doesNotMatch(launch, /(^|\s)\w+=/, 'the launch sets a variable');
  assert.match(
    launch,
    /\bstryker run tools\/test-gate\/first-run\.config\.mjs( |$)/,
    'the launch names no file',
  );
}

const read = (place: string) => readFileSync(join(ROOT, place), 'utf8');

Then('{string} starts the first run with its own file and gives it no variable', function (place: string) {
  assertOwnFile(read(place));
});

Then('the first run chosen by a variable in {string} is refused', function (place: string) {
  const text = read(place);
  const line = text.split('\n').find((line) => /\bstryker run\b/.test(line)) as string;
  const set = text.replace(line, line.replace(/\S/, 'AOS_FIRST_RUN=1 $&'));
  assert.throws(() => assertOwnFile(set), /the launch sets a variable/);
  const unnamed = text.replace(line, line.replace(' tools/test-gate/first-run.config.mjs', ''));
  assert.throws(() => assertOwnFile(unnamed), /the launch names no file/);
});
