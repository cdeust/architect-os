// The gate of the specification in the scripted producer of spec-host-recovery.ts (journal §333): Spec #494 stops on
// `define_acceptance` once its review passed the Define, serves the Define while it waits, and no Plan format before
// `accept`; `stop` ends the run `failed` with `define_declined`. And the operator's stand-in at that gate.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DEFINE_ACCEPTANCE_QUESTION, type Review, type SpecHostJournal } from '@architect-os/contracts';
import type { SpecHost } from '../../src/application/drive-spec.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** A stand-in layout of `spec.md`: its Define and the two models of its review, nothing else. */
export function specificationOf(define: string, review: Review) {
  return `spec of ${hash(define)} drafted by ${review.drafter.model}, reviewed by ${review.reviewer.model}\n`;
}

/**
 * The operator's side of the host under test: no intent to accept, no question expected, and at the gate of the
 * specification what the host showed and the word typed, `accept` unless the scenario says. `check`: the operator saw
 * `spec.md` of `define`, laid out with `review`, and the host's journal keeps the answer and the two digests.
 */
export function operatorStandIn() {
  const gate = {
    shown: [] as string[],
    accept: true,
    check(define: string, review: Review, journal: SpecHostJournal | undefined) {
      assert.deepEqual(gate.shown, [specificationOf(define, review)]);
      const accepted = { answer: 'accept', define_sha256: hash(define), spec_sha256: hash(gate.shown[0]!) };
      assert.deepEqual(journal?.define_acceptance, accepted);
    },
  };
  const host: Pick<SpecHost, 'verifyIntent' | 'ask' | 'specification' | 'acceptSpecification'> = {
    verifyIntent: async () => undefined,
    ask: async () => assert.fail('unexpected question to the operator'),
    specification: specificationOf,
    async acceptSpecification(document) {
      gate.shown.push(document);
      return gate.accept;
    },
  };
  return { gate, host };
}

type Gate = 'open' | 'accept' | 'stop';
type Action = { readonly kind: string } & Record<string, unknown>;

/** The gate's question as a producer under test words it: Spec's contract, or one change of it. */
const GATE_QUESTIONS: Record<string, object> = {
  'reordered options': { options: [{ label: 'stop' }, { label: 'accept' }] },
  'multi select': { multi_select: true },
  'third option': { options: [{ label: 'accept' }, { label: 'stop' }, { label: 'later' }] },
  'free question': { options: null },
  'reworded question': { header: 'Accept the Define?' },
};

/**
 * The action a producer under test gives at its `n`th read: the gate until it is answered (none for `no gate`), the
 * gate again after `accept` for `repeated gate`, `failed` after `stop`, `done` after `accept`.
 */
function gateAction(change: string, gate: Gate, n: number): Action {
  // Spec #494: `stop` ends the run `failed` with `define_declined`, and no Plan is drafted.
  if (gate === 'stop') return { kind: 'failed', step: 'implementation_gate', reason: 'define_declined' };
  const again = change === 'repeated gate' && n === 2;
  if ((gate === 'open' && change !== 'no gate') || again)
    return { ...DEFINE_ACCEPTANCE_QUESTION, ...GATE_QUESTIONS[change] };
  return { kind: 'done', summary: 'complete', outcome: { status: 'passed', reasons: [] } };
}

/** What the MCP adapter of the host (prd-gen.ts) throws for an error result, such as #494's `define_not_accepted`. */
const notAccepted = () => {
  throw Error('SPEC_TOOL_REFUSED: get_pipeline_state');
};

/** The pause of a scripted producer of the run `run_id`, played as `change` says. */
export function definePause(change: string, run_id: string) {
  // A run whose acceptance was written in Spec's state on disk by hand: Spec serves its Plan without any pause.
  let gate: Gate = change === 'accepted on the disk of Spec' ? 'accept' : 'open';
  let reads = 0;
  // Whether the last action Spec gave is its pause: #494 serves the Define then, and after an `accept` only.
  let paused = false;
  return {
    /** The host's answer at the gate: `accept`, as Spec's contract names it, or `stop`, which ends the run. */
    submit(args: Record<string, unknown>): string {
      const word = change === 'stopped at the gate' ? 'stop' : 'accept';
      assert.deepEqual(args, {
        run_id,
        result: { kind: 'user_answer', question_id: 'define_acceptance', selected: [word], freeform: '' },
      });
      gate = word;
      return JSON.stringify({ run_id }) + '\n';
    },
    action() {
      const action = gateAction(change, gate, ++reads);
      paused = action.kind === 'ask_user';
      return action;
    },
    /** The Define it serves, or the error result; a producer that gives `done` another Define than the one shown. */
    define(define: string): string {
      if (!paused && gate !== 'accept') notAccepted();
      if (gate === 'accept' && change === 'Define changed after the gate') return define.slice(0, -2) + ' }';
      return define.slice(0, -1);
    },
    /** Spec #494 serves no Plan format while the pause waits for `accept`: the error result of the MCP tool. */
    plan() {
      if (gate !== 'accept') notAccepted();
    },
  };
}

/**
 * The operator's answer to a question of Spec, typed at the terminal (journal §333); none without one, and the question
 * stays pending for a resume. `check`: the question was asked once when the run reaches it, and never otherwise.
 */
export function typedAnswer(change: string, question: object) {
  const asked: unknown[] = [];
  return {
    async ask(action: unknown) {
      asked.push(action);
      if (change === 'question without a terminal') throw Error('SPEC_ANSWER_TERMINAL_REQUIRED');
      return { selected: ['choice'], freeform: 'notes' };
    },
    check(journal: SpecHostJournal | undefined) {
      const askedOnce = ['bound answer', 'foreign submit run', 'question without a terminal'].includes(
        change,
      );
      assert.deepEqual(asked, askedOnce ? [question] : []);
      if (change !== 'question without a terminal') return;
      const [entry] = journal!.history;
      assert.equal(entry?.phase, 'pending');
      assert.equal(entry?.result, undefined);
    },
  };
}
