import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Then, When, stored } from './helpers.js';

/** `.github/claude/admit.py`, as the job gate-linux-admission of gate-run.yml runs it (docs/design/journal/430.md). */

const JUDGED = '1'.repeat(40);
const COMMITS: Record<string, string> = {
  'the judged commit': JUDGED,
  'another commit': '2'.repeat(40),
  'no commit': '',
};
const SUCCESSES = {
  SUITE_RESULT: 'success',
  PLAN_RESULT: 'success',
  LANES_RESULT: 'success',
  PROOF_RESULT: 'success',
  PROVED_COMMIT: JUDGED,
  GITHUB_SHA: JUDGED,
};
interface Admission {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
}

function admit(world: ArchitectWorld, env: Record<string, string>, planted: string[] = []): Admission {
  const folder = mkdtempSync(join(tmpdir(), 'aos-admit-'));
  world.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of planted) writeFileSync(join(folder, `${name}.py`), 'raise SystemExit("planted")\n');
  const output = join(folder, 'output');
  const { status, stdout, stderr } = spawnSync(
    'python3',
    ['-I', '-B', join(ROOT, '.github/claude/admit.py')],
    { cwd: folder, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', GITHUB_OUTPUT: output, ...env } },
  );
  return { status, stdout, stderr, output: existsSync(output) ? readFileSync(output, 'utf8') : '' };
}
const admission = (world: ArchitectWorld): Admission => stored<Admission>(world, 'admission');

When(
  /^the admission reads the results "(\w*)", "(\w*)", "(\w*)" and "(\w*)", and the proof of (.+)$/,
  function (suite: string, plan: string, lanes: string, proof: string, which: string) {
    const commit = COMMITS[which];
    assert.ok(commit !== undefined, `no commit named "${which}"`);
    this.state['admission'] = admit(this, {
      SUITE_RESULT: suite,
      PLAN_RESULT: plan,
      LANES_RESULT: lanes,
      PROOF_RESULT: proof,
      PROVED_COMMIT: commit,
      GITHUB_SHA: JUDGED,
    });
  },
);
When(
  /^the admission reads four successes and the judged commit, without (\w+)$/,
  function (variable: string) {
    assert.ok(variable in SUCCESSES);
    const others = Object.entries(SUCCESSES).filter(([name]) => name !== variable);
    this.state['admission'] = admit(this, Object.fromEntries(others));
  },
);
When(
  'the admission reads four successes and the judged commit, in a directory with modules named as those it imports',
  function () {
    this.state['admission'] = admit(this, SUCCESSES, ['os', 'runpy', 'pathlib', 'functools', 'collections']);
  },
);

Then('it answers {string}, says {string} and ends with 0', function (answer: string, said: string) {
  const { status, stdout, stderr, output } = admission(this);
  assert.deepEqual([status, stderr, output], [0, '', `answer=${answer}\n`]);
  assert.ok(stdout.startsWith(`${answer}: `) && stdout.includes(said), stdout);
});
Then('it fails and answers nothing', function () {
  const { status, output } = admission(this);
  assert.deepEqual([status, output], [1, '']);
});
