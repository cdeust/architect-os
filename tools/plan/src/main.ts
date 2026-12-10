import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Readable } from 'node:stream';
import { preparePlan } from './application/prepare.js';
import { planProposalRefusal, type PlanForm } from '@architect-os/contracts';
import {
  isApprovalConfirmation,
  missingPlanSection,
  verifiedPlanApproval,
  recordPlanApproval,
  renderPlanSummary,
  type PlanRefusal,
} from './application/summary.js';
import { approvedReviewedPlan } from './application/admit.js';
import {
  admissionFolder,
  productionIssuers,
  type AdmissionIssuers,
  type Issue,
  type IssueNext,
  type Prove,
} from './infrastructure/admission.js';
import { readApprovalLine, writeDecisionFile } from './infrastructure/decision.js';
import { loadPlanForm } from './infrastructure/forms.js';
import { OutputRefusal, requirePrivateOutputs, writePrivateOutput } from './infrastructure/private-output.js';
import { readStepInputs, isStepName } from './infrastructure/step-inputs.js';
import { publishStepInputs } from './infrastructure/publish.js';

interface PlanProcess {
  readonly argv: readonly string[];
  readonly stdin?: Readable & { readonly isTTY?: boolean };
  readonly stdout: { write(text: string): unknown; readonly isTTY?: boolean };
  readonly stderr: { write(text: string): unknown };
  readonly readLine?: () => string | null | Promise<string | null>;
}

const PLAN_REFUSAL: Record<PlanRefusal, string> = {
  not_approved: 'PLAN_NOT_APPROVED',
  document_changed: 'PLAN_DOCUMENT_CHANGED',
};

function readText(path: string): string {
  // Preserve BOMs and refuse ill-formed UTF-8 so the SHA-256 covers the actual source bytes.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

export async function runPlan(proc: PlanProcess, readForm: () => PlanForm = loadPlanForm): Promise<number> {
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
  } catch (error) {
    // A file or a risk the proposal names is refused by the name of its rule (journal, §230).
    const named = planProposalRefusal(error);
    return refuse(named === undefined ? 'PLAN_INPUT_INVALID' : `PLAN_INPUT_INVALID: ${named}`);
  }
  if (!isStepName(draft.manifest.step)) return refuse('PLAN_STEP_INVALID');
  // The form of the displayed Plan (journal, §191): a broken form shows nothing, a required part left empty is named.
  let form: PlanForm;
  try {
    form = readForm();
  } catch {
    return refuse('PLAN_FORM_INVALID');
  }
  const missing = missingPlanSection(draft, form);
  if (missing !== undefined) return refuse(`PLAN_SECTION_REQUIRED: ${missing}`);
  if (action === 'prepare') {
    const { approvalView: _internal, ...preview } = draft;
    proc.stdout.write(`${JSON.stringify({ status: 'pending', ...preview })}\n`);
    return 0;
  }
  if (action === 'summary') {
    proc.stdout.write(renderPlanSummary(draft, form));
    return 0;
  }
  if (action === 'approve') {
    const decisionOut = extra[0]!;
    if (!proc.readLine && (!proc.stdin?.isTTY || !proc.stdout.isTTY))
      return refuse('PLAN_APPROVAL_TERMINAL_REQUIRED');
    const displayed = renderPlanSummary(draft, form);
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
  let verdict: ReturnType<typeof verifiedPlanApproval>;
  try {
    verdict = verifiedPlanApproval(draft, JSON.parse(readText(decisionPath!)), form);
  } catch {
    return refuse('PLAN_NOT_APPROVED');
  }
  if ('refused' in verdict) return refuse(PLAN_REFUSAL[verdict.refused]);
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
  'usage: admit <define> <reviewed-plan> <policy> <decision> <specimens> <step-folder> <worktree> <target> | admit proof <define> <reviewed-plan> <policy> <decision> <step-folder> <worktree> <target> [<new-output>] | admit next <previous-receipt> <published-step-folder> <retained-state-folder> <next-folder> <worktree> | admit specimen <specimen>; the first word selects the form: a Define file named proof is written ./proof';

const SPECIMENS_OUTPUT = 'ADMIT_SPECIMENS_OUTPUT';

/** Un refus nommé du lieu où garder la preuve ; toute autre erreur de la vérification devient `_REFUSED`. */
function namedOutputRefusal(error: unknown): Error {
  return error instanceof OutputRefusal ? error : new Error(`${SPECIMENS_OUTPUT}_REFUSED`);
}

function checkSpecimensOutput(path: string): void {
  try {
    requirePrivateOutputs(SPECIMENS_OUTPUT, [path]);
  } catch (error) {
    throw namedOutputRefusal(error);
  }
}

/** La ligne imprimée, gardée dans un fichier neuf (0600) ; la politique est rejouée à l'écriture, après la dérivation. */
function keepSpecimensOutput(path: string, line: string): void {
  try {
    writePrivateOutput(SPECIMENS_OUTPUT, path, line);
  } catch (error) {
    throw namedOutputRefusal(error);
  }
}

/** Le Plan revu et approuvé, re-dérivé de ses trois sources et de la décision de l'opérateur. */
function approvedPlan(
  define: string,
  proposal: string,
  policy: string,
  decision: string,
  readForm: () => PlanForm,
) {
  let draft: ReturnType<typeof preparePlan>;
  try {
    const sources = { define: readText(define), proposal: readText(proposal), policy: readText(policy) };
    draft = preparePlan(sources, readStepInputs(sources.policy));
  } catch {
    throw new Error('ADMIT_INPUT_INVALID');
  }
  let form: PlanForm;
  try {
    form = readForm();
  } catch {
    throw new Error('ADMIT_PLAN_FORM_INVALID');
  }
  return approvedReviewedPlan(draft, () => readText(decision), form);
}

/** Le reçu d'une étape : le Plan revu et approuvé re-dérivé de ses sources, puis l'émetteur. */
function admitStep(args: readonly string[], issue: Issue, readForm: () => PlanForm): Record<string, unknown> {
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
  const plan = approvedPlan(define, proposal, policy, decision, readForm);
  let declared: unknown;
  try {
    declared = JSON.parse(readText(specimens));
  } catch {
    throw new Error('ADMIT_SPECIMENS_REQUIRED');
  }
  const issued = issue({
    plan,
    specimens: declared,
    folder: admissionFolder(folder, plan.manifest.step),
    worktree,
    target,
  });
  return { status: 'issued', step: plan.manifest.step, ...issued };
}

/**
 * La preuve de spécimens d'une étape, telle que l'émetteur la dérive et la comparera au fichier de l'opérateur : les
 * entrées de l'émission moins ce fichier, les mêmes contrôles avant la dérivation, et aucun reçu émis.
 */
function stepProof(args: readonly string[], prove: Prove, readForm: () => PlanForm): ReturnType<Prove> {
  const [define, proposal, policy, decision, folder, worktree, target] = args as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const plan = approvedPlan(define, proposal, policy, decision, readForm);
  return prove({ plan, folder: admissionFolder(folder, plan.manifest.step), worktree, target });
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
 * `proof` s'écrit `./proof`, et l'usage le dit. Une entrée distincte de `npm run step`, qui ne l'appelle jamais. Code de sortie : 0 (émis,
 * ou preuve imprimée), 2 (refus nommé, rien sur la sortie standard), 3 (erreur inattendue, rien n'est attesté).
 */
export function runAdmit(
  proc: PlanProcess,
  issuers: AdmissionIssuers = productionIssuers,
  readForm: () => PlanForm = loadPlanForm,
): number {
  const args = proc.argv.slice(2);
  const fail = (message: string, code = 2): number => {
    proc.stderr.write(`architect-os admit: ${message}\n`);
    return code;
  };
  const specimen = args.length === 2 && args[0] === 'specimen';
  const next = args.length === 6 && args[0] === 'next';
  // The proof form takes the seven inputs of the issuance without the specimens file, and may take a new file to keep
  // the proof in, written here by the host where no session writes (`requirePrivateOutputs`).
  const proofOut = args.length === 9 && args[0] === 'proof';
  if (!(specimen || next || proofOut || args.length === 8) || args.some((arg) => arg === ''))
    return fail(ADMIT_USAGE);
  const output = proofOut ? args[8]! : undefined;
  try {
    // A refusal of where the proof would be kept comes before the derivation, and nothing is printed.
    if (output !== undefined) checkSpecimensOutput(output);
    const printed = specimen
      ? { status: 'issued', specimen: args[1], ...issuers.specimen(args[1]!) }
      : next
        ? admitNext(args.slice(1), issuers.next)
        : args[0] === 'proof'
          ? stepProof(args.slice(1), issuers.proof, readForm)
          : admitStep(args, issuers.step, readForm);
    const line = `${JSON.stringify(printed)}\n`;
    if (output !== undefined) keepSpecimensOutput(output, line);
    proc.stdout.write(line);
    return 0;
  } catch (error) {
    // Only a named refusal keeps its name; anything else attests nothing.
    if (error instanceof Error && /^ADMIT_[A-Z_]+$/.test(error.message)) return fail(error.message);
    return fail('ADMIT_UNEXPECTED_ERROR', 3);
  }
}
