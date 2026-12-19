// The gates of `npm run plan:spec` (journal §333): the work branch of the worktree the command was started from, and
// the host's issuer of the receipts of its gates, which records the acceptance of the intent and of the specification
// the operator types at the terminal. The one adapter of Define that may reach the issuer (rule
// `step-admission-issuer-only-from-the-issuing-host` of `.dependency-cruiser.cjs`).
import type { StageGate } from '@architect-os/sandbox';
import { hostStageGate } from '@architect-os/sandbox/stage-issuer';

/** The gate of the worktree `npm run` was started from: it moves to the launcher and keeps that one in `INIT_CWD`. */
export function planningStageGate(env: NodeJS.ProcessEnv, cwd: string): StageGate {
  return hostStageGate(env['INIT_CWD'] ?? cwd);
}
