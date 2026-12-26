// Entry of the checks of a change, executable by plain Node from the copy of the launcher a step froze
// (src/change-check.ts, docs/design/journal/451.md): `node change-check.mjs <check>` in the worktree of the step, with
// the facts of the host on its input.
import { readFileSync } from 'node:fs';

/** What the check says. Node ends with 1 a program that throws, and 1 refuses the change: nothing throws from here. */
async function answered() {
  try {
    const { playCheck } = await import('./src/change-check.ts');
    return playCheck(process.argv[2], readFileSync(0, 'utf8'), process.cwd());
  } catch (error) {
    return { code: 75, output: `Not established: the check could not be played.\n${error}\n` };
  }
}

const { code, output } = await answered();
process.stdout.write(output);
process.exitCode = code;
