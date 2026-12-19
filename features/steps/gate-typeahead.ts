// The gate of a decision on a real pseudo-terminal (journal §333): features/scripts/gate-pty.py plays the probe in a
// pseudo-terminal of the system and says, as JSON, what the gate read.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, Then, When } from './helpers.js';

const DRIVER = join(ROOT, 'features/scripts/gate-pty.py');
const PROBE = join(ROOT, 'features/scripts/gate-probe.ts');

interface Read {
  readonly decision: string | null;
  readonly asked_again: number;
  readonly modes_restored: boolean;
}

/** The texts of `raw`, typed one after another (`+` parts them), each `\n` a line feed. */
const texts = (raw: string) => (raw === '' ? [] : raw.split('+').map((text) => text.replaceAll('\\n', '\n')));

When(
  'the gate reads a decision on a pseudo-terminal, {string} typed before it asks and {string} after',
  function (this: { state: Record<string, unknown> }, before: string, after: string) {
    const run = spawnSync(
      'python3',
      ['-I', DRIVER, process.execPath, PROBE, JSON.stringify({ before: texts(before), after: texts(after) })],
      { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
    );
    // A refusal of the driver (GATE_PTY_UNAVAILABLE, GATE_PTY_TIMEOUT) fails the scenario by its name.
    assert.equal(run.status, 0, run.stdout + run.stderr);
    this.state['pty read'] = JSON.parse(run.stdout) as Read;
  },
);

Then(
  'the decision is {string} after asking again {int} times, the terminal back in the modes it had',
  function (this: { state: Record<string, unknown> }, decision: string, again: number) {
    const read = this.state['pty read'] as Read;
    assert.deepEqual(read, { decision, asked_again: again, modes_restored: true });
  },
);
