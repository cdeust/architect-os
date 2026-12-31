// The checks a target requires, played by the host on a tree the Step did not test (docs/design/journal/506.md): the
// commit proposed to a maintainer. The isolation is the one of the Step (`sandboxCheck`, profile `checker`): the
// worktree and its repository read-only, no network, no secret of the host.
import type { SandboxRunner } from './port.js';
import { passed, type CheckReport } from './step-checks.js';
import { runCheck, sandboxCheck } from './step-tool.js';
import type { StepFile } from './step-file.js';

type CheckDeclaration = StepFile['checks'][number];

/** Starts the limit of a check and gives what cancels it: `fire` ends the check. */
export type Schedule = (fire: () => void, ms: number) => () => void;

/** Plays one check in `worktree`, a linked worktree of its repository. */
export type PlayTargetCheck = (
  check: CheckDeclaration,
  schedule: Schedule,
) => Promise<CheckReport & { readonly passed: boolean }>;

export function targetCheckPlayer(runner: SandboxRunner, worktree: string): PlayTargetCheck {
  return async (check, schedule) => {
    const report = await runCheck(sandboxCheck(runner, worktree, schedule), Date.now, check);
    return { ...report, passed: passed(report) };
  };
}
