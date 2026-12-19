import { readPlanningPolicy } from '@architect-os/sandbox';
import { hasAdmittedRun } from '@architect-os/sandbox/runtime-context';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { specPlanningConfig } from '@architect-os/contracts';
import { driveSpec } from './application/drive-spec.js';
import type { ClaudeModelDispatcher } from './domain/dispatcher.js';
import { openPlanningJournal } from './infrastructure/planning-journal.js';
import { operatorHost, type PlanningOperator } from './infrastructure/operator-host.js';
import { withPlanningSpec } from './infrastructure/prd-gen.js';

export type { ClaudeModelDispatcher } from './domain/dispatcher.js';
export type { PlanningOperator } from './infrastructure/operator-host.js';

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

/** Where the pinned Spec bundle is and the Node that starts it. */
export interface SpecBundle {
  readonly node: string;
  readonly root: string;
}

/** One command of a planning session: its request, the dispatcher of its model turns, and whether it resumes. */
export interface PlanningRun {
  readonly request: unknown;
  readonly model: ClaudeModelDispatcher;
  readonly resume: boolean;
}

export async function runSpecPlanning(
  spec: SpecBundle,
  session: string,
  run: PlanningRun,
  operator: PlanningOperator,
) {
  admittedSession(session);
  const config = specPlanningConfig.parse(run.request);
  const journal = openPlanningJournal(planningDirectory(session));
  try {
    return await withPlanningSpec(
      spec.node,
      spec.root,
      journal.home,
      process.env.TMPDIR!,
      config,
      (call, checkStartup) =>
        driveSpec(
          {
            ...journal,
            call,
            checkStartup,
            ...operatorHost(operator, config, run.resume),
            readPolicy: readPlanningPolicy,
            authorize: (account) => run.model.authorize(account),
            invoke: (invocation, account) => run.model.invoke(invocation, account),
          },
          config,
          run.resume,
        ),
    );
  } finally {
    journal.release();
  }
}
