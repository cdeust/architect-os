import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArchitectWorld } from '../support/world.js';
import { providerFixture } from './hosted-download.js';
import { ROOT, Then } from './helpers.js';

/** The jobs of the gate that read what others left, when gh gives them no answer (docs/design/journal/445.md). */
const SILENCE = '::notice title=No answer::GITHUB';

/** What the script writes when gh stops at this call, saying this: `gh: Bad Gateway (HTTP 502)`. */
function stopped(world: ArchitectWorld, script: string, call: string, status: string): string[] {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-unanswered-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'runtime');
  mkdirSync(root);
  writeFileSync(
    join(root, '.architect-os-runtime-root'),
    'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
  );
  const admitted = world.admitFixture(root);
  const reports = join(admitted.ARCHITECT_OS_RUN_DIR!, 'reports');
  mkdirSync(reports, { recursive: true });
  writeFileSync(
    join(reports, 'mutation-plan.json'),
    JSON.stringify({ jobs: { suite: 2, first: 3, lanes: 16 } }),
  );
  const [file, ...operands] = script.split(' ') as [string, ...string[]];
  const output = join(dir, 'output');
  const env = { ...admitted, ...providerFixture(dir), GITHUB_OUTPUT: output, BASE_CASE: 'current' };
  const run = (STOPS: string) =>
    spawnSync('/bin/sh', [join(ROOT, 'tools/test-gate', file), ...operands], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...env, STOPS },
    });
  const { status: code, stderr } = run(JSON.stringify([call, `gh: ${status}\n::error::x (${status})`]));
  assert.notEqual(code, 0);
  assert.ok(!existsSync(output) && !existsSync(join(reports, 'base/gate-base.json')));
  // What gh writes begins no line, where GitHub would take it for a word of the job.
  assert.ok(stderr.includes(`gh said: ::error::x (${status})\n`), stderr);
  const lines = stderr.split('\n').filter((line) => line.startsWith('::'));
  // The same script, answered.
  assert.equal(run('[]').status, 0);
  return lines;
}

Then(
  '{string}, which gh stops at {string} with {string}, says that no answer came',
  function (script: string, call: string, status: string) {
    assert.deepEqual(stopped(this, script, call, status), [SILENCE]);
  },
);
Then(
  '{string}, which gh stops at {string} with {string}, does not',
  function (script: string, call: string, status: string) {
    assert.deepEqual(stopped(this, script, call, status), []);
  },
);
