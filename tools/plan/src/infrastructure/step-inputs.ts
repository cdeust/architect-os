import {
  BEHAVIOR_CONTRACT_MAX_BYTES,
  parsePlanPolicy,
  readModernizationBehaviorContract,
  type ModernizationBehaviorContract,
} from '@architect-os/contracts';
import { isStepName, parseStepPolicy } from '@architect-os/sandbox';
import type { StepInputs } from '../application/prepare.js';

export { isStepName };

/** A named refusal without echoing any supplied prose or evidence paths. */
export class BehaviorContractRefusal extends Error {}

function behaviorInputs(raw: unknown): ModernizationBehaviorContract | undefined {
  if (raw === undefined) return undefined;
  let preview: ReturnType<typeof readModernizationBehaviorContract>;
  try {
    if (Buffer.byteLength(JSON.stringify(raw)) > BEHAVIOR_CONTRACT_MAX_BYTES)
      throw new Error('behavior contract size');
    preview = readModernizationBehaviorContract(raw);
  } catch {
    throw new BehaviorContractRefusal('PLAN_BEHAVIOR_CONTRACT_INVALID');
  }
  if (preview.blockers.length) {
    const names = preview.blockers.map(({ code, rule_id }) => (rule_id ? `${code}:${rule_id}` : code));
    throw new BehaviorContractRefusal(`PLAN_BEHAVIOR_CONTRACT_INCOMPLETE: ${names.join(', ')}`);
  }
  const { version, source_commit, phase, basis, validation, unresolved_questions } = preview;
  return { version, source_commit, phase, basis, validation, unresolved_questions };
}

export function readStepInputs(text: string): StepInputs {
  const policy = parsePlanPolicy(JSON.parse(text));
  const step = parseStepPolicy(policy.step);
  const questions = policy.scout_questions;
  if (
    Object.keys(questions).length !== step.scouts.length ||
    step.scouts.some(({ name }) => !Object.hasOwn(questions, name))
  ) {
    throw new Error('PLAN_SCOUT_QUESTIONS_INVALID');
  }
  const behavior = behaviorInputs(policy.modernization_behavior_contract);
  return {
    ...(behavior === undefined ? {} : { behavior }),
    step,
    questions: Object.fromEntries(step.scouts.map(({ name }) => [`scout.${name}.md`, questions[name]!])),
  };
}
