// Entry of the checks of a change, executable by plain Node from the copy of the launcher a step froze
// (src/change-check.ts, docs/design/journal/451.md): `node change-check.mjs <check>` in the worktree of the step, with
// the facts of the host on its input.
import { readFileSync } from 'node:fs';
import { playCheck } from './src/change-check.ts';

const { code, output } = playCheck(process.argv[2], readFileSync(0, 'utf8'), process.cwd());
process.stdout.write(output);
process.exitCode = code;
