import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Readable } from 'node:stream';
import { preparePlan } from './application/prepare.js';
import {
  isApprovalConfirmation,
  verifiedPlanApproval,
  recordPlanApproval,
  renderPlanSummary,
} from './application/summary.js';
import { approvedReviewedPlan } from './application/admit.js';
import {
  admissionFolder,
  productionIssuers,
  specimenOutput,
  type AdmissionIssuers,
  type Issue,
  type IssueNext,
  type Prove,
} from './infrastructure/admission.js';
import { readApprovalLine, writeDecisionFile } from './infrastructure/decision.js';
import { OutputRefusal } from './infrastructure/private-output.js';
import { readStepInputs, isStepName } from './infrastructure/step-inputs.js';
import { publishStepInputs } from './infrastructure/publish.js';

interface PlanProcess {
  readonly argv: readonly string[];
  readonly env?: Readonly<NodeJS.ProcessEnv>;
  readonly stdin?: Readable & { readonly isTTY?: boolean };
  readonly stdout: { write(text: string): unknown; readonly isTTY?: boolean };
  readonly stderr: { write(text: string): unknown };
  readonly readLine?: () => string | null | Promise<string | null>;
}

function readText(path: string): string {
  // Preserve BOMs and refuse ill-formed UTF-8 so the SHA-256 covers the actual source bytes.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

export async function runPlan(proc: PlanProcess): Promise<number> {
  const [action, define, proposal, policy, ...extra] = proc.argv.slice(2);
  const refuse = (error: string): number => {
    proc.stderr.write(`architect-os plan: ${error}\n`);
    return 2;
  };
  if (
    !define ||
    !proposal ||
    !policy ||
    !(
      ((action === 'prepare' || action === 'summary') && extra.length === 0) ||
      (action === 'approve' && extra.length === 1 && extra[0] !== '') ||
      (action === 'materialize' && extra.length === 2)
    )
  ) {
    return refuse(
      'usage: plan prepare <define> <proposal> <policy> | plan summary <define> <proposal> <policy> | plan approve <define> <proposal> <policy> <decision-out> | plan materialize <define> <proposal> <policy> <decision> <folder>',
    );
  }

  let draft: ReturnType<typeof preparePlan>;
  try {
    const sources = {
      define: readText(define),
      proposal: readText(proposal),
      policy: readText(policy),
    };
    draft = preparePlan(sources, readStepInputs(sources.policy));
  } catch {
    return refuse('PLAN_INPUT_INVALID');
  }
  if (!isStepName(draft.manifest.step)) return refuse('PLAN_STEP_INVALID');
  if (action === 'prepare') {
    const { approvalView: _internal, ...preview } = draft;
    proc.stdout.write(`${JSON.stringify({ status: 'pending', ...preview })}\n`);
    return 0;
  }
  if (action === 'summary') {
    proc.stdout.write(renderPlanSummary(draft));
    return 0;
  }
  if (action === 'approve') {
    const decisionOut = extra[0]!;
    if (!proc.readLine && (!proc.stdin?.isTTY || !proc.stdout.isTTY))
      return refuse('PLAN_APPROVAL_TERMINAL_REQUIRED');
    const displayed = renderPlanSummary(draft);
    proc.stdout.write(displayed);
    proc.stderr.write('\nType approve to approve this displayed Plan: ');
    let answer: string | null;
    try {
      answer = await (proc.readLine ? proc.readLine() : readApprovalLine(proc.stdin!));
    } catch {
      return refuse('PLAN_APPROVAL_INPUT_UNAVAILABLE');
    }
    if (!isApprovalConfirmation(answer)) return refuse('PLAN_APPROVAL_DECLINED');
    try {
      writeDecisionFile(decisionOut, recordPlanApproval(draft, displayed));
    } catch (error) {
      return refuse(error instanceof OutputRefusal ? error.message : 'PLAN_DECISION_WRITE_REFUSED');
    }
    proc.stderr.write('Approved: decision saved.\n');
    return 0;
  }

  const [decisionPath, folder] = extra;
  try {
    if (!verifiedPlanApproval(draft, JSON.parse(readText(decisionPath!)))) return refuse('PLAN_NOT_APPROVED');
  } catch {
    return refuse('PLAN_NOT_APPROVED');
  }
  // A reviewed Plan is materialized like any other: the folder starts nothing until `npm run admit` has verified its
  // specimens and issued the receipt Step requires (journal, §125).
  try {
    publishStepInputs(folder!, draft.manifest.step, draft.files);
  } catch {
    return refuse('PLAN_PUBLISH_REFUSED');
  }
  proc.stdout.write(
    `${JSON.stringify({ status: 'materialized', manifest: draft.manifest, approval_sha256: draft.approval_sha256, folder })}\n`,
  );
  return 0;
}

const ADMIT_USAGE =
  'usage: admit <define> <reviewed-plan> <policy> <decision> <specimens> <step-folder> <worktree> <target> | admit proof <define> <reviewed-plan> <policy> <decision> <step-folder> <worktree> <target> [--out <specimens-out>] | admit auto <define> <reviewed-plan> <policy> <decision> <step-folder> <worktree> <target> | admit next <previous-receipt> <published-step-folder> <retained-state-folder> <next-folder> <worktree> | admit specimen <specimen>; the first word selects the form: a Define file named proof or auto is written ./proof or ./auto';

/** Le Plan revu et approuvé, re-dérivé de ses trois sources et de la décision de l'opérateur. */
function approvedPlan(define: string, proposal: string, policy: string, decision: string) {
  let draft: ReturnType<typeof preparePlan>;
  try {
    const sources = { define: readText(define), proposal: readText(proposal), policy: readText(policy) };
    draft = preparePlan(sources, readStepInputs(sources.policy));
  } catch {
    throw new Error('ADMIT_INPUT_INVALID');
  }
  return approvedReviewedPlan(draft, () => readText(decision));
}

function proofInputs(
  args: readonly string[],
  approved?: ReturnType<typeof approvedPlan>,
): Parameters<Prove>[0] {
  const [define, proposal, policy, decision, folder, worktree, target] = args as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const plan = approved ?? approvedPlan(define, proposal, policy, decision);
  return { plan, folder: admissionFolder(folder, plan.manifest.step), worktree, target };
}

function issueReviewedStep(inputs: Parameters<Prove>[0], specimens: unknown, issue: Issue) {
  const issued = issue({ ...inputs, specimens });
  return { status: 'issued', step: inputs.plan.manifest.step, ...issued };
}

/** The saved proof stays data: the same issuer still re-derives and compares it before creating a receipt. */
function admitStep(args: readonly string[], issue: Issue) {
  const [define, proposal, policy, decision, specimens, folder, worktree, target] = args as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const plan = approvedPlan(define, proposal, policy, decision);
  let declared: unknown;
  try {
    declared = JSON.parse(readText(specimens));
  } catch {
    throw new Error('ADMIT_SPECIMENS_REQUIRED');
  }
  const inputs = proofInputs([define, proposal, policy, decision, folder, worktree, target], plan);
  return issueReviewedStep(inputs, declared, issue);
}

/** Le reçu d'une passe suivante écrite par `npm run step:next` après un refus. */
function admitNext(args: readonly string[], issueNext: IssueNext): Record<string, unknown> {
  const [previousReceipt, published, retained, folder, worktree] = args as [
    string,
    string,
    string,
    string,
    string,
  ];
  const step = basename(folder);
  if (!isStepName(step)) throw new Error('ADMIT_FOLDER_INVALID');
  const issued = issueNext({
    previousReceipt,
    published,
    retained,
    folder: admissionFolder(folder, step),
    worktree,
  });
  return { status: 'issued', step, ...issued };
}

/**
 * `npm run admit` : émet le reçu d'admission d'une étape après avoir vérifié ce qu'il atteste (journal, §125), ou, par
 * `admit specimen <spécimen>`, le reçu étroit du spécimen de la construction (journal, §140), ou, par `admit proof`,
 * imprime, sans émettre de reçu, la preuve de spécimens à laquelle l'émission compare le fichier de l'opérateur (journal,
 * §151) : sa sortie standard, gardée dans un fichier, est ce fichier. Le premier mot choisit la forme : un Define nommé
 * `proof` s'écrit `./proof`, et `auto` s'écrit `./auto`. `auto` garde la preuve en mémoire, puis l'émetteur la
 * compare de la même façon ; `proof --out` exporte sans émettre. Une entrée distincte de `npm run step`. Code : 0 (émis,
 * ou preuve imprimée), 2 (refus nommé, rien sur la sortie standard), 3 (erreur inattendue, rien n'est attesté).
 */
export function runAdmit(proc: PlanProcess, issuers: AdmissionIssuers = productionIssuers): number {
  const args = proc.argv.slice(2);
  const fail = (message: string, code = 2): number => {
    proc.stderr.write(`architect-os admit: ${message}\n`);
    return code;
  };
  const specimen = args.length === 2 && args[0] === 'specimen';
  const next = args.length === 6 && args[0] === 'next';
  const exportProof = args[0] === 'proof' && args.length === 10 && args[8] === '--out';
  if (!(specimen || next || exportProof || args.length === 8) || args.some((arg) => arg === ''))
    return fail(ADMIT_USAGE);
  try {
    if (args[0] === 'proof' || args[0] === 'auto') {
      const save = exportProof ? specimenOutput(proc.env?.ARCHITECT_OS_RUNTIME_ROOT, args[9]!) : undefined;
      const inputs = proofInputs(args.slice(1, 8));
      const proof = issuers.proof(inputs);
      save?.(proof);
      const printed = args[0] === 'auto' ? issueReviewedStep(inputs, proof, issuers.step) : proof;
      proc.stdout.write(`${JSON.stringify(printed)}\n`);
      return 0;
    }
    const printed = specimen
      ? { status: 'issued', specimen: args[1], ...issuers.specimen(args[1]!) }
      : next
        ? admitNext(args.slice(1), issuers.next)
        : admitStep(args, issuers.step);
    proc.stdout.write(`${JSON.stringify(printed)}\n`);
    return 0;
  } catch (error) {
    // Only a named refusal keeps its name; anything else attests nothing.
    if (error instanceof OutputRefusal) return fail(error.message);
    if (error instanceof Error && /^ADMIT_[A-Z_]+$/.test(error.message)) return fail(error.message);
    return fail('ADMIT_UNEXPECTED_ERROR', 3);
  }
}
