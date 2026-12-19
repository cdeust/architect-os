import { createHash } from 'node:crypto';
import {
  loadPlanForm,
  readPlanningPolicy,
  commitStage,
  StageRefusal,
  type Stage,
  type StageGate,
} from '@architect-os/sandbox';
import { hasAdmittedRun } from '@architect-os/sandbox/runtime-context';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import {
  specificationOfDefine,
  specPlanningConfig,
  type Review,
  type SpecPlanningConfig,
} from '@architect-os/contracts';
import { driveSpec } from './application/drive-spec.js';
import type { ClaudeModelDispatcher } from './domain/dispatcher.js';
import { openPlanningJournal } from './infrastructure/planning-journal.js';
import { confirmIntent } from './infrastructure/intent-decision.js';
import { askOperator, operatorAccepts, type IntentTerminal } from './infrastructure/operator-terminal.js';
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

/** The operator at the terminal and the work branch of the target, on which each accepted gate is committed. */
export interface PlanningOperator {
  readonly terminal: IntentTerminal;
  /** Opened at the first gate: a run refused before it reads no repository. */
  readonly stages: () => StageGate;
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Commits the accepted document of `stage` on `step/<plan step>`; a refusal of the gate names its code and stage, a
 * failure of Git itself, whose text may name a path, is `STAGE_UNREADABLE`.
 */
function gate(operator: PlanningOperator, config: SpecPlanningConfig, stage: Stage) {
  return (bytes: Uint8Array) => {
    try {
      commitStage(operator.stages(), {
        series: config.plan_step,
        stage,
        bytes,
        seconds: Math.floor(Date.now() / 1000),
      });
    } catch (error) {
      throw Error(`SPEC_GATE_REFUSED: ${error instanceof StageRefusal ? error.message : 'STAGE_UNREADABLE'}`);
    }
  };
}

/** `spec.md` of a Define, laid out by the host in the words of the Plan form, as `plan prepare` lays it out (§282). */
function specification(config: SpecPlanningConfig) {
  const form = loadPlanForm();
  return (define: string, review: Review) =>
    specificationOfDefine(form, { step: config.plan_step, define, define_sha256: digest(define), review });
}

const SPEC_PROMPT =
  'Type accept to have the Plan drafted from this specification, or any other word to stop the planning: ';

export async function runSpecPlanning(
  spec: SpecBundle,
  session: string,
  run: PlanningRun,
  operator: PlanningOperator,
) {
  admittedSession(session);
  const config = specPlanningConfig.parse(run.request);
  const journal = openPlanningJournal(planningDirectory(session));
  const commitSpec = gate(operator, config, 'spec');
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
            verifyIntent: () =>
              confirmIntent(config, run.resume, operator.terminal, gate(operator, config, 'intent')),
            readPolicy: readPlanningPolicy,
            authorize: (account) => run.model.authorize(account),
            invoke: (invocation, account) => run.model.invoke(invocation, account),
            ask: (question) => askOperator(operator.terminal, question),
            specification: specification(config),
            async acceptSpecification(document) {
              const accepted = await operatorAccepts(operator.terminal, document, SPEC_PROMPT, {
                terminal: 'SPEC_DEFINE_TERMINAL_REQUIRED',
                unread: 'SPEC_DEFINE_UNREAD',
              });
              if (accepted) commitSpec(Buffer.from(document));
              return accepted;
            },
          },
          config,
          run.resume,
        ),
    );
  } finally {
    journal.release();
  }
}
