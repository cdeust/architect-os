// The operator's side of a planning run (journal §333): the gate of the intent, the answers to Spec's questions and the
// gate of the specification, each typed at the terminal; each accepted document is committed on the work branch of the
// step by the host's gate, with its receipt, before Spec is told.
import { createHash } from 'node:crypto';
import { commitStage, loadPlanForm, StageRefusal, type Stage, type StageGate } from '@architect-os/sandbox';
import { specificationOfDefine, type Review, type SpecPlanningConfig } from '@architect-os/contracts';
import type { Question } from '../application/operator-answers.js';
import { confirmIntent } from './intent-decision.js';
import { askOperator, operatorAccepts, type IntentTerminal } from './operator-terminal.js';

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

/**
 * What the run asks the operator: the intent (a start only), each question of Spec, and the specification once Spec's
 * review passed its Define. The specification is committed when, and only when, the operator typed `accept`; a gate
 * that refuses the commit stops the run by name, and Spec is answered nothing.
 */
export function operatorHost(operator: PlanningOperator, config: SpecPlanningConfig, resume: boolean) {
  const commitSpec = gate(operator, config, 'spec');
  return {
    verifyIntent: () => confirmIntent(config, resume, operator.terminal, gate(operator, config, 'intent')),
    ask: (question: Question) => askOperator(operator.terminal, question),
    specification: specification(config),
    async acceptSpecification(document: string): Promise<boolean> {
      const accepted = await operatorAccepts(operator.terminal, document, SPEC_PROMPT, {
        terminal: 'SPEC_DEFINE_TERMINAL_REQUIRED',
        unread: 'SPEC_DEFINE_UNREAD',
      });
      if (accepted) commitSpec(Buffer.from(document));
      return accepted;
    },
  };
}
