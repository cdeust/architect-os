import { readPlanningPolicy } from '@architect-os/sandbox';
import { hasAdmittedRun } from '@architect-os/sandbox/runtime-context';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { specHostAnswer, specPlanningConfig } from '@architect-os/contracts';
import { driveSpec } from './application/drive-spec.js';
import type { ClaudeModelDispatcher } from './domain/dispatcher.js';
import { openPlanningJournal } from './infrastructure/planning-journal.js';
import { confirmIntent, type IntentTerminal } from './infrastructure/intent-decision.js';
import { withPlanningSpec } from './infrastructure/prd-gen.js';

export type { ClaudeModelDispatcher } from './domain/dispatcher.js';

/** The private folder of a planning session under the admitted runtime root: its journal, `define.json` and `reviewed-plan.json`. */
export const planningDirectory = (session: string) =>
  privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['spec-planning', session]);

/**
 * Refuses a run outside an admitted runtime (`RUNTIME_ENTRY_REQUIRED`) and a session name that is not one plain
 * component (`SPEC_SESSION_INVALID`), before anything is written under the runtime root.
 */
export function admittedSession(session: string): void {
  if (!hasAdmittedRun(process.env)) throw Error('RUNTIME_ENTRY_REQUIRED');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(session)) throw Error('SPEC_SESSION_INVALID');
}

export async function runSpecPlanning(
  node: string,
  specRoot: string,
  session: string,
  request: unknown,
  model: ClaudeModelDispatcher,
  resume: boolean,
  operatorAnswer?: unknown,
  terminal: IntentTerminal = process,
) {
  admittedSession(session);
  const config = specPlanningConfig.parse(request);
  const answer = operatorAnswer === undefined ? undefined : specHostAnswer.parse(operatorAnswer);
  const journal = openPlanningJournal(planningDirectory(session));
  try {
    return await withPlanningSpec(
      node,
      specRoot,
      journal.home,
      process.env.TMPDIR!,
      config,
      (call, checkStartup) =>
        driveSpec(
          {
            ...journal,
            call,
            checkStartup,
            verifyIntent: () => confirmIntent(config, resume, terminal),
            readPolicy: readPlanningPolicy,
            authorize: (account) => model.authorize(account),
            invoke: (invocation, account) => model.invoke(invocation, account),
          },
          config,
          resume,
          answer,
        ),
    );
  } finally {
    journal.release();
  }
}
