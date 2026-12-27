import {
  BEHAVIOR_CONTRACT_MAX_BYTES,
  parsePlanPolicy,
  readModernizationBehaviorContract,
  type ModernizationBehaviorContract,
} from '@architect-os/contracts';
import { DEFAULT_SESSION_PROVIDER, isStepName, parseStepPolicy } from '@architect-os/sandbox';
import type { StepInputs } from '../application/prepare.js';
import { INVALID_BEHAVIOR_CONTRACT } from './behavior-contract.js';

export { isStepName };

/** A named refusal without echoing any supplied prose or evidence paths. */
export class BehaviorContractRefusal extends Error {}

function behaviorInputs(raw: unknown): ModernizationBehaviorContract | undefined {
  if (raw === undefined) return undefined;
  let preview: ReturnType<typeof readModernizationBehaviorContract>;
  if (Buffer.byteLength(JSON.stringify(raw)) > BEHAVIOR_CONTRACT_MAX_BYTES)
    throw new BehaviorContractRefusal(INVALID_BEHAVIOR_CONTRACT);
  try {
    preview = readModernizationBehaviorContract(raw);
  } catch {
    throw new BehaviorContractRefusal(INVALID_BEHAVIOR_CONTRACT);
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
  const written = policy.step as object;
  // The provider of the build and of each review, when the file names none, is the host's (`DEFAULT_SESSION_PROVIDER`):
  // shown with its value and marked as the host's, like each setting the parse filled.
  const sessions: readonly (readonly [string, { readonly provider?: string }])[] = [
    ['build', step.build],
    ...step.reviews.map((review, index) => [`reviews.${index}`, review] as const),
  ];
  return {
    behavior: behaviorInputs(policy.modernization_behavior_contract),
    ...(policy.grounding && { grounding: policy.grounding }),
    step,
    shown: {
      ...step,
      build: withProvider(step.build),
      reviews: step.reviews.map(withProvider),
      ...(policy.grounding && {
        scouts: step.scouts.map((session) => ({ ...session, provider: DEFAULT_SESSION_PROVIDER })),
      }),
    },
    defaults: [
      ...Object.keys(step).filter((key) => !Object.hasOwn(written, key)),
      ...(policy.grounding ? step.scouts.map((_, index) => `scouts.${index}.provider`) : []),
      ...sessions.filter(([, session]) => session.provider === undefined).map(([at]) => `${at}.provider`),
    ],
    questions: Object.fromEntries(step.scouts.map(({ name }) => [`scout.${name}.md`, questions[name]!])),
  };
}

/** A session as the page shows it: with the provider its file names, or the host's when it names none. */
function withProvider<Session extends { readonly provider?: string }>(
  session: Session,
): Session & { provider: string } {
  return { ...session, provider: session.provider ?? DEFAULT_SESSION_PROVIDER };
}
