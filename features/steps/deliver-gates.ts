// The commands of the packaged wrapper at the gates (journal §333): `plan-approve` names the worktree of the Plan, whose
// work branch carries the gates, and every answer to Spec is typed at the terminal, never read from a file.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** What the commands below read of the workspace of a scenario of the wrapper. */
interface Workspace {
  readonly launcher: string;
  readonly worktree: string;
  readonly specRoot: string;
  readonly staging: string;
  readonly defineFile: string;
  readonly planFile: string;
  readonly policyFile: string;
}

/** `plan-approve` of the sources of the workspace, on the worktree of its Plan. */
export function approveArgs(ws: Workspace): string[] {
  const sources = ['--define', ws.defineFile, '--plan', ws.planFile, '--policy', ws.policyFile];
  return ['plan-approve', '--launcher', ws.launcher, ...sources, '--worktree', ws.worktree];
}

/** A command the wrapper refuses before it runs anything: an answer file, or an approval without its worktree. */
export function refusedGateCall(ws: Workspace, call: string): string[] {
  const answerFile = join(ws.staging, 'answer.json');
  writeFileSync(answerFile, '{}', 'utf8');
  const resume = ['plan-resume', '--launcher', ws.launcher, '--worktree', ws.worktree, '--session', 'sess-1'];
  const calls: Record<string, string[]> = {
    'a file of answers for plan-resume': [
      ...resume,
      ...['--spec-root', ws.specRoot, '--request', ws.defineFile, '--answer', answerFile],
    ],
    'a plan-approve without its worktree': approveArgs(ws).slice(0, -2),
    'a plan-approve with a relative worktree': [...approveArgs(ws).slice(0, -1), 'worktree'],
  };
  return calls[call]!;
}
