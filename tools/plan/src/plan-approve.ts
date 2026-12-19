// The gate of the Plan (journal §172, §282 and §333): the operator reads the displayed Plan at a terminal and types
// `approve`; the host then commits that document, byte for byte, as `steps/<name>/plan.md` on the work branch of the
// target, above the accepted intent and the accepted specification, with the receipt of its gate, and the issuer
// records the approval in the host authority directory. The specification the Plan holds must be the one the operator accepted at its gate: the
// `spec.md` of the bundle is the one committed on the branch.
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { SPEC_DOCUMENT, type PlanForm } from '@architect-os/contracts';
import { commitStage, stageMarks, StageRefusal, type StageGate } from '@architect-os/sandbox';
import type { preparePlan } from './application/prepare.js';
import { isApprovalConfirmation, planApprovalOf, renderPlanSummary } from './application/summary.js';
import { leftBehind, type AdmissionIssuers } from './infrastructure/admission.js';
import { readGateDecision } from './infrastructure/decision.js';

type Draft = ReturnType<typeof preparePlan>;

export interface ApprovalTerminal {
  readonly stdin?: Readable & { readonly isTTY?: boolean };
  readonly stdout: { write(text: string): unknown; readonly isTTY?: boolean };
  readonly stderr: { write(text: string): unknown };
  readonly readLine?: () => string | null | Promise<string | null>;
}

/** What the gate of the Plan judges: the Plan, its form, the work branch of the target, and the issuers. */
export interface PlanGate {
  readonly draft: Draft;
  readonly form: PlanForm;
  /** The work branch of the target and the issuer of the receipts of its gates, opened when the gate first reads it. */
  readonly stages: () => StageGate;
  readonly issuers: AdmissionIssuers;
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** A refusal of the gate: its code, and what a refused writer of the authority left behind. */
export interface GateRefusal {
  readonly code: string;
  readonly left: readonly string[];
}
const refusal = (code: string, left: readonly string[] = []): GateRefusal => ({ code, left });

/**
 * The refusal of the stage, under the prefix of Plan (`STAGE_TREE_DIRTY` is `PLAN_STAGE_TREE_DIRTY`); a failure of Git
 * itself, whose text may name a path, is `PLAN_STAGE_UNREADABLE`.
 */
const stageRefusal = (error: unknown) =>
  refusal(error instanceof StageRefusal ? `PLAN_${error.message}` : 'PLAN_STAGE_UNREADABLE');

/**
 * Before the Plan is shown: the work branch of its step, with the intent and the specification committed, each with
 * its receipt, and the specification of this Plan the one committed.
 */
function acceptedSpecification(gate: PlanGate): StageGate | GateRefusal {
  try {
    const branch = gate.stages();
    const head = branch.repository.head();
    if (head.branch !== `step/${gate.draft.manifest.step}`) return refusal('PLAN_STAGE_BRANCH_REFUSED');
    const marks = stageMarks(branch, head.commit, gate.draft.manifest.step);
    // The gates found are the first of their order (`stageMarks`): the specification's comes after the intent's.
    if (marks.spec === undefined) return refusal('PLAN_STAGE_ORDER');
    // A prepared Plan always holds its `spec.md` (`preparePlan`).
    if (digest(gate.draft.files[SPEC_DOCUMENT]!) !== marks.spec.sha256)
      return refusal('PLAN_SPECIFICATION_NOT_ACCEPTED');
    return branch;
  } catch (error) {
    return stageRefusal(error);
  }
}

/**
 * The approval recorded by the issuer, after the commit of `plan.md`: a host that dies between the two leaves the
 * commit, which the next `approve` of the same Plan finds as its own (`commitStage`), and no approval, which it records.
 */
function record(gate: PlanGate, displayed: string): GateRefusal | undefined {
  try {
    // The issuer alone writes the host authority directory (journal, §172).
    gate.issuers.approve(planApprovalOf(gate.draft, displayed));
    return undefined;
  } catch (error) {
    const code = error instanceof Error && /^ADMIT_[A-Z_]+$/.test(error.message);
    const named = code
      ? 'PLAN_' + (error as Error).message.slice('ADMIT_'.length)
      : 'PLAN_APPROVAL_WRITE_FAILED';
    return refusal(named, leftBehind(error));
  }
}

/** `plan approve`: the gate of the Plan; its refusal by name, or `undefined` once committed and recorded. */
export async function approvePlan(
  terminal: ApprovalTerminal,
  gate: PlanGate,
): Promise<GateRefusal | undefined> {
  if (!terminal.readLine && (!terminal.stdin?.isTTY || !terminal.stdout.isTTY))
    return refusal('PLAN_APPROVAL_TERMINAL_REQUIRED');
  const branch = acceptedSpecification(gate);
  if ('code' in branch) return branch;
  const displayed = renderPlanSummary(gate.draft, gate.form);
  // The Plan, then the prompt; an empty line asks again, and what was typed before the Plan was shown is dropped.
  const ask = (again: boolean) => {
    if (!again) terminal.stdout.write(displayed);
    terminal.stderr.write('\nType approve to approve this displayed Plan: ');
  };
  let answer: string | null;
  try {
    if (!terminal.readLine) answer = await readGateDecision(terminal.stdin!, ask);
    else {
      ask(false);
      answer = await terminal.readLine();
    }
  } catch {
    return refusal('PLAN_APPROVAL_INPUT_UNAVAILABLE');
  }
  if (!isApprovalConfirmation(answer)) return refusal('PLAN_APPROVAL_DECLINED');
  try {
    commitStage(branch, {
      series: gate.draft.manifest.step,
      stage: 'plan',
      bytes: Buffer.from(displayed),
      seconds: Math.floor(Date.now() / 1000),
    });
  } catch (error) {
    return stageRefusal(error);
  }
  return record(gate, displayed);
}
