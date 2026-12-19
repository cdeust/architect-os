// The answers to Spec are the operator's, typed at the terminal (journal §333). A question of Spec (a clarification, an
// objection of its review, whether to go on) is shown to the operator and answered by what they type; no file, no
// session and no model answers in their place. The one question Spec stops on after its review of the Define,
// `define_acceptance`, is the gate of the specification: the host lays `spec.md` out from that Define, shows it, and
// answers `accept` only when the operator typed `accept` and the host has committed `spec.md` on the work branch.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  DEFINE_ACCEPTANCE,
  DEFINE_ACCEPTANCE_QUESTION,
  type Review,
  type SpecHostAction,
  type SpecHostJournal,
  type SpecHostResult,
  type SpecPlanningConfig,
} from '@architect-os/contracts';

export type Question = Extract<SpecHostAction, { kind: 'ask_user' }>;
type Answer = Extract<SpecHostResult, { kind: 'user_answer' }>;

/** What the gates and the answers ask of the host: the operator at the terminal, and the work branch. */
export interface OperatorHost {
  /** The operator's answer to a question, read at the terminal; a refusal by name without one. */
  ask(question: Question): Promise<{ selected: string[]; freeform: string }>;
  /** `spec.md` laid out from a Define, its texts drafted and reviewed as `review` says. */
  specification(define: string, review: Review): string;
  /**
   * Shows `spec.md` and reads the operator's word: `accept` commits it on `step/<name>` and gives true; any other
   * word gives false. A refusal by name without a terminal.
   */
  acceptSpecification(document: string): Promise<boolean>;
  /** One read of the producer, for the Define the gate shows. */
  call(tool: 'get_pipeline_state', args: Record<string, unknown>): Promise<string>;
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** The gate's question is Spec's contract, byte for byte: two options, `accept` then `stop`, one to choose. */
const contractQuestion = (question: Question): boolean =>
  isDeepStrictEqual(question, DEFINE_ACCEPTANCE_QUESTION);

/** The review the routes of the request name: who drafts the Define and who reviews it. */
export function requestReview(config: SpecPlanningConfig): Review {
  return { drafter: config.drafter.route, reviewer: config.reviewer.route };
}

/**
 * The gate of the specification. The Define is read as `done` will give it (its LF appended, as Spec signs the file),
 * laid out with the routes the request names, shown, and accepted or not at the terminal. Accepted, the journal keeps
 * the digests of the Define and of `spec.md`, which `done` must give back.
 */
async function acceptDefine(
  host: OperatorHost,
  state: SpecHostJournal,
  config: SpecPlanningConfig,
  question: Question,
): Promise<Answer> {
  if (!contractQuestion(question)) throw Error('SPEC_DEFINE_ACCEPTANCE_INVALID');
  if (state.define_acceptance) throw Error('SPEC_DEFINE_ACCEPTANCE_REPEATED');
  const run_id = state.run_id;
  const define = (await host.call('get_pipeline_state', { run_id, format: 'define_handoff_v1' })) + '\n';
  const document = host.specification(define, requestReview(config));
  const accepted = await host.acceptSpecification(document);
  // The journal keeps the operator's `accept` and the digest Spec records for it (`accepted_define.define_sha256`):
  // `done` must give back that Define, whatever the state of Spec on disk says.
  if (accepted)
    state.define_acceptance = {
      answer: 'accept',
      define_sha256: digest(define),
      spec_sha256: digest(document),
    };
  return {
    kind: 'user_answer',
    question_id: question.question_id,
    selected: [accepted ? 'accept' : 'stop'],
    freeform: '',
  };
}

/** The answer to a question of Spec: the gate of the specification, or the operator's own words. */
export async function answerQuestion(
  host: OperatorHost,
  state: SpecHostJournal,
  config: SpecPlanningConfig,
  question: Question,
): Promise<Answer> {
  if (question.question_id === DEFINE_ACCEPTANCE) return acceptDefine(host, state, config, question);
  const { selected, freeform } = await host.ask(question);
  return { kind: 'user_answer', question_id: question.question_id, selected, freeform };
}

/**
 * At `done`, `spec.md` laid out from the Define with the review its receipt records is the document the operator
 * accepted and the host committed: otherwise the Plan was drafted from another specification. `spec.md` shows the
 * SHA-256 of the Define it was laid out from as its fingerprint (`renderSpecification`), so the same `spec.md` is the
 * same Define, byte for byte.
 */
export function requireAcceptedDefine(
  host: Pick<OperatorHost, 'specification'>,
  state: SpecHostJournal,
  define: string,
  review: Review,
): void {
  const accepted = state.define_acceptance;
  if (!accepted) throw Error('SPEC_DEFINE_ACCEPTANCE_MISSING');
  if (digest(host.specification(define, review)) !== accepted.spec_sha256)
    throw Error('SPEC_DEFINE_ACCEPTANCE_MISMATCH');
}
