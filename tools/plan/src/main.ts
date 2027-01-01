import { nativeSpecimenRouteSchema } from '@architect-os/sandbox/step-admission';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Readable } from 'node:stream';
import { preparePlan, type PlanSources } from './application/prepare.js';
import { executionPlan, localPlan } from './local-pages.js';
import type { LocalReview } from '@architect-os/sandbox';
import {
  PLAN_DOCUMENT,
  planProposalRefusal,
  readModernizationBehaviorContract,
  readSpecImpactContext,
  unseenTextRefusal,
  type PlanForm,
} from '@architect-os/contracts';
import {
  isApprovalConfirmation,
  missingPlanSection,
  verifiedPlanApproval,
  planApprovalOf,
  renderPlanSummary,
} from './application/summary.js';
import { approvedReviewedPlan } from './application/admit.js';
import {
  admissionFolder,
  leftBehind,
  productionIssuers,
  type AdmissionIssuers,
  type IssueNext,
} from './infrastructure/admission.js';
import { readApprovalLine } from './infrastructure/decision.js';
import { loadPlanForm } from './infrastructure/forms.js';
import { OutputRefusal, requirePrivateOutputs, writePrivateOutput } from './infrastructure/private-output.js';
import { BehaviorContractRefusal, isStepName } from './infrastructure/step-inputs.js';
import { publishStepInputs } from './infrastructure/publish.js';
import { INVALID_BEHAVIOR_CONTRACT, readBehaviorContract } from './infrastructure/behavior-contract.js';
import { codeGraphPreview } from './application/code-graph-preview.js';
import type { CodeGraph, CodeGraphResult } from './domain/code-graph.js';
import { pinFor } from './infrastructure/codebase-pin.js';
import { readImpactJson, type ImpactJson } from './infrastructure/impact-context.js';
import { SandboxCodeGraph } from './infrastructure/sandbox-code-graph.js';

interface PlanProcess {
  readonly argv: readonly string[];
  readonly stdin?: Readable & { readonly isTTY?: boolean };
  readonly stdout: { write(text: string): unknown; readonly isTTY?: boolean };
  readonly stderr: { write(text: string): unknown; readonly isTTY?: boolean };
  readonly readLine?: () => string | null | Promise<string | null>;
  readonly reviewPull?: LocalReview;
  /** The signals of the process (`process.on`, `process.off`): an interruption of the operator ends a code graph reading. */
  readonly on?: (signal: InterruptSignal, handler: () => void) => unknown;
  readonly off?: (signal: InterruptSignal, handler: () => void) => unknown;
}

/** The signals by which the operator interrupts a command: Ctrl-C, and the end asked by a supervisor. */
const INTERRUPT_SIGNALS = ['SIGINT', 'SIGTERM'] as const;
type InterruptSignal = (typeof INTERRUPT_SIGNALS)[number];

function readText(path: string): string {
  // Preserve BOMs and refuse ill-formed UTF-8 so the SHA-256 covers the actual source bytes.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

/**
 * The refusal of `plan` for a refusal of the issuer: its name, under the prefix of Plan (`ADMIT_NOT_APPROVED` is
 * `PLAN_NOT_APPROVED`); anything else, which names nothing, is `fallback`.
 */
function planRefusal(error: unknown, fallback: string): string {
  return error instanceof Error && /^ADMIT_[A-Z_]+$/.test(error.message)
    ? 'PLAN_' + error.message.slice('ADMIT_'.length)
    : fallback;
}

const PLATFORM_ROOT = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));

/**
 * The CodeGraph of production (journal §276): the binary the operator provisioned, compared with the pin of this
 * platform in `pinsFile` (the committed tools/runtime/codebase-pins; an absent file names no pin), launched under the
 * `codebase` profile of the platform's srt runner, its graph in a private folder under the tmp of the run. `root` is
 * the platform whose profiles and canary the runner takes, this checkout by default; the profile refuses to read the
 * runs of the runtime root, so a scenario run from the mutation tool's copy, which lies there, names the installed
 * checkout (journal §286).
 */
export async function productionCodeGraph(
  binary: string,
  pinsFile: string = join(PLATFORM_ROOT, 'tools', 'runtime', 'codebase-pins'),
  root: string = PLATFORM_ROOT,
): Promise<SandboxCodeGraph> {
  const { SrtSandboxRunner, processRunnerOptions } = await import('@architect-os/sandbox');
  let pins = '';
  try {
    pins = readFileSync(pinsFile, 'utf8');
  } catch {
    // No pin file: `pinFor` names no pin, and the reading is refused as unpinned before any launch.
  }
  return new SandboxCodeGraph({
    runner: (variables) => new SrtSandboxRunner(processRunnerOptions(root, process.execPath, variables)),
    binary,
    pin: pinFor(pins, `${process.platform}-${process.arch}`),
    graphParent: join(process.env['ARCHITECT_OS_RUN_DIR']!, 'tmp'),
  });
}

/**
 * `prepare-impact` (journal §294): the Plan as `prepare` prints it and, beside it, the Spec impact projection the
 * operator kept, if it is the one expected for this Plan; otherwise the refusal that names why nothing is shown.
 */
function impactPreview(
  draft: ReturnType<typeof preparePlan>,
  paths: readonly string[],
): { readonly line: string } | { readonly refused: string } {
  const [expected, projection] = paths.map(readImpactJson) as [ImpactJson, ImpactJson];
  if (!('json' in expected)) return expected;
  if (!('json' in projection)) return projection;
  const read = readSpecImpactContext(expected.json, projection.json, draft.manifest);
  if (read.status === 'refused') return { refused: read.code };
  const { approvalView: _internal, ...plan } = draft;
  return { line: `${JSON.stringify({ plan: { status: 'pending', ...plan }, impact: read.impact })}\n` };
}

export async function runPlan(
  proc: PlanProcess,
  issuers: AdmissionIssuers = productionIssuers,
  readForm: () => PlanForm = loadPlanForm,
  codeGraph: (binary: string) => Promise<CodeGraph> = productionCodeGraph,
): Promise<number> {
  const [action, define, proposal, policy, ...extra] = proc.argv.slice(2);
  // A refusal of the writer of the authority names, after its code, each name it created and could not remove.
  const refuse = (error: string, left: readonly string[] = []): number => {
    proc.stderr.write(`architect-os plan: ${error}\n`);
    for (const path of left) proc.stderr.write(`architect-os plan: left behind: ${path}\n`);
    return 2;
  };
  // The command line of before §172, where the caller named the file of the decision: refused by name, never read.
  if ((action === 'approve' && extra.length === 1) || (action === 'materialize' && extra.length === 2))
    return refuse('PLAN_DECISION_ARGUMENT_REFUSED');
  if (
    !define ||
    !proposal ||
    !policy ||
    !(
      ((action === 'prepare' || action === 'summary' || action === 'approve') && extra.length === 0) ||
      ((action === 'materialize' || action === 'prepare-behavior-contract') && extra.length === 1) ||
      (action === 'prepare-impact' && extra.length === 2) ||
      (action === 'prepare-graph' && extra.length === 2 && extra.every((path) => isAbsolute(path)))
    )
  ) {
    if (action === 'prepare-behavior-contract')
      return refuse('usage: plan prepare-behavior-contract <define> <proposal> <policy> <contract.json>');
    return refuse(
      'usage: plan prepare <define> <proposal> <policy> | plan prepare-graph <define> <proposal> <policy> <absolute-repo> <absolute-codebase-binary> | plan prepare-impact <define> <proposal> <policy> <expected.json> <projection.json> | plan summary <define> <proposal> <policy> | plan approve <define> <proposal> <policy> | plan materialize <define> <proposal> <policy> <folder>',
    );
  }

  // The form of the displayed Plan (journal, §191), and of the specification the bundle holds (§282): a broken form
  // shows nothing, a required part left empty is named.
  let form: PlanForm;
  try {
    form = readForm();
  } catch {
    return refuse('PLAN_FORM_INVALID');
  }
  let draft: ReturnType<typeof preparePlan>;
  let sources: PlanSources;
  try {
    sources = {
      define: readText(define),
      proposal: readText(proposal),
      policy: readText(policy),
    };
    draft = executionPlan(policy, sources, form);
  } catch (error) {
    if (error instanceof BehaviorContractRefusal) return refuse(error.message);
    // A file or a risk the proposal names is refused by the name of its rule (journal, §230), a text that hides
    // characters by their code point and the path of its field (§282).
    const named = planProposalRefusal(error) ?? unseenTextRefusal(error);
    return refuse(named === undefined ? 'PLAN_INPUT_INVALID' : `PLAN_INPUT_INVALID: ${named}`);
  }
  if (!isStepName(draft.manifest.step)) return refuse('PLAN_STEP_INVALID');
  const missing = missingPlanSection(draft, form);
  if (missing !== undefined) return refuse(`PLAN_SECTION_REQUIRED: ${missing}`);
  if (action === 'prepare-behavior-contract') {
    const { approvalView: _internal, ...plan } = draft;
    if (plan.modernization !== undefined) return refuse('PLAN_BEHAVIOR_CONTRACT_ALREADY_IN_POLICY');
    try {
      const behavior_contract = readModernizationBehaviorContract(readBehaviorContract(extra[0]!));
      proc.stdout.write(`${JSON.stringify({ plan: { status: 'pending', ...plan }, behavior_contract })}\n`);
      return behavior_contract.status === 'incomplete' ? 1 : 0;
    } catch {
      return refuse(INVALID_BEHAVIOR_CONTRACT);
    }
  }
  if (action === 'prepare-impact') {
    const shown = impactPreview(draft, extra);
    if ('refused' in shown) return refuse(shown.refused);
    proc.stdout.write(shown.line);
    return 0;
  }
  if (action === 'prepare') {
    const { approvalView: _internal, ...preview } = draft;
    proc.stdout.write(`${JSON.stringify({ status: 'pending', ...preview })}\n`);
    return 0;
  }
  if (action === 'prepare-graph') {
    // The Plan as `prepare` prints it, and beside it what the code graph holds of its files: data, no approval binding.
    const { approvalView, ...preview } = draft;
    const [repo, binary] = extra as [string, string];
    // Ctrl-C or SIGTERM during the reading: the adapter stops the sandbox and removes the graph folder, then answers.
    const interruption = new AbortController();
    const handlers = INTERRUPT_SIGNALS.map((name) => [name, () => interruption.abort(name)] as const);
    for (const [name, handler] of handlers) proc.on?.(name, handler);
    let read: CodeGraphResult;
    try {
      read = await (await codeGraph(binary)).files(repo, interruption.signal);
    } finally {
      for (const [name, handler] of handlers) proc.off?.(name, handler);
    }
    // What the reading left behind is said beside its outcome, never instead of it.
    if (read.leftover !== undefined)
      proc.stderr.write(`architect-os plan: PLAN_${read.leftover.code}: ${read.leftover.message}\n`);
    if (read.status === 'failed') return refuse(`PLAN_${read.error.code}: ${read.error.message}`);
    const code_graph = codeGraphPreview(repo, approvalView.data.files ?? [], read.graph);
    proc.stdout.write(`${JSON.stringify({ plan: { status: 'pending', ...preview }, code_graph })}\n`);
    return 0;
  }
  if (action === 'summary') {
    proc.stdout.write(renderPlanSummary(draft, form));
    return 0;
  }
  const displayed = renderPlanSummary(draft, form);
  let local: ReturnType<typeof localPlan> | undefined;
  if (draft.approvalView.policy.build.provider === 'openai') {
    if (!draft.grounding) return refuse('PLAN_LOCAL_GROUNDING_REQUIRED');
    try {
      local = localPlan({ define, proposal, policy }, sources, draft, displayed);
      if (action !== 'approve') local.requireAccepted();
    } catch {
      return refuse('PLAN_LOCAL_STAGE_INVALID');
    }
  }
  if (action === 'approve') {
    if (proc.reviewPull) {
      if (!local) return refuse('PLAN_LOCAL_STAGE_INVALID');
      try {
        await proc.reviewPull('plan', displayed, local.commit, local.originalPage);
      } catch {
        return refuse('PLAN_REVIEW_NOT_APPROVED');
      }
    } else {
      if (local?.originalPage) return refuse('PLAN_REVIEW_PULL_REQUIRED');
      if (!proc.readLine && (!proc.stdin?.isTTY || !proc.stdout.isTTY || (local && !proc.stderr.isTTY)))
        return refuse('PLAN_APPROVAL_TERMINAL_REQUIRED');
      proc.stdout.write(displayed);
      proc.stderr.write(
        local
          ? '\nPlan commit: ' + local.commit + '\nEnter the full commit ID to approve this Plan: '
          : '\nType approve to approve this displayed Plan: ',
      );
      let answer: string | null;
      try {
        answer = await (proc.readLine ? proc.readLine() : readApprovalLine(proc.stdin!));
      } catch {
        return refuse('PLAN_APPROVAL_INPUT_UNAVAILABLE');
      }
      if (local ? answer !== local.commit : !isApprovalConfirmation(answer))
        return refuse('PLAN_APPROVAL_DECLINED');
    }
    try {
      local?.accept();
      // The issuer alone writes the host authority directory (journal, §172).
      issuers.approve(planApprovalOf(draft, displayed));
    } catch (error) {
      return refuse(planRefusal(error, 'PLAN_APPROVAL_WRITE_FAILED'), leftBehind(error));
    }
    proc.stderr.write('Approved: decision recorded in the host authority directory.\n');
    return 0;
  }

  const [folder] = extra;
  try {
    if (!verifiedPlanApproval(draft, issuers.approval(draft.approval_sha256), form))
      return refuse('PLAN_APPROVAL_MISMATCH');
  } catch (error) {
    return refuse(planRefusal(error, 'PLAN_NOT_APPROVED'));
  }
  // A reviewed Plan is materialized like any other: the folder starts nothing until `npm run admit` has verified its
  // specimens and issued the receipt Step requires (journal, §125). `plan.md` is the document the operator approved,
  // byte for byte (§282): outside the manifest, whose digest it shows, and bound by the approval's `document_sha256`.
  try {
    publishStepInputs(folder!, draft.manifest.step, {
      ...draft.files,
      [PLAN_DOCUMENT]: renderPlanSummary(draft, form),
    });
  } catch {
    return refuse('PLAN_PUBLISH_REFUSED');
  }
  proc.stdout.write(
    `${JSON.stringify({ status: 'materialized', manifest: draft.manifest, approval_sha256: draft.approval_sha256, folder })}\n`,
  );
  return 0;
}

const ADMIT_USAGE =
  'usage: admit <define> <reviewed-plan> <policy> <specimens> <step-folder> <worktree> <target> | admit auto <define> <reviewed-plan> <policy> <step-folder> <worktree> <target> | admit proof <define> <reviewed-plan> <policy> <step-folder> <worktree> <target> [--out <new-output>] | admit next <previous-receipt> <published-step-folder> <retained-state-folder> <next-folder> <worktree> | admit specimen <specimen> | admit native-specimen <specimen> <model> docker; the first word selects the form: a Define file named auto, proof or next is written ./auto, ./proof or ./next, and a target named --out ./--out';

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

/**
 * Le Plan revu, re-dérivé de ses trois sources et rendu dans la forme du Plan du lanceur (journal, §191), avec l'approbation que l'opérateur doit avoir tapée sur lui. Rien n'est
 * lu de l'autorité ici : l'émetteur y lit l'approbation une fois par vérification, hors du worktree que l'acte juge (journal, §172,
 * décision 12).
 */
function approvedPlan(define: string, proposal: string, policy: string, readForm: () => PlanForm) {
  let form: PlanForm;
  try {
    form = readForm();
  } catch {
    throw new Error('ADMIT_PLAN_FORM_INVALID');
  }
  let draft: ReturnType<typeof preparePlan>;
  try {
    const sources = { define: readText(define), proposal: readText(proposal), policy: readText(policy) };
    draft = executionPlan(policy, sources, form);
    if (draft.approvalView.policy.build.provider === 'openai')
      localPlan(
        { define, proposal, policy },
        sources,
        draft,
        renderPlanSummary(draft, form),
      ).requireAccepted();
  } catch {
    throw new Error('ADMIT_INPUT_INVALID');
  }
  return approvedReviewedPlan(draft, form);
}

function savedProof(path: string): unknown {
  try {
    return JSON.parse(readText(path));
  } catch {
    throw new Error('ADMIT_SPECIMENS_REQUIRED');
  }
}

/**
 * Un seul Plan et une seule demande pour les trois formes. La forme manuelle lit le fichier avant de juger
 * le dossier, comme au §172. La forme proof s'arrête à la dérivation. La forme auto garde cette même preuve
 * en mémoire : à l'émission, l'émetteur la redérive et la compare comme celle du fichier (§242).
 */
function stepRequest(args: readonly string[], issuers: AdmissionIssuers, readForm: () => PlanForm) {
  const manual = args[0] !== 'proof' && args[0] !== 'auto';
  const [define, proposal, policy] = manual ? args : args.slice(1);
  const plan = approvedPlan(define!, proposal!, policy!, readForm);
  const saved = manual ? savedProof(args[3]!) : undefined;
  const [folder, worktree, target] = args.slice(4) as [string, string, string, ...string[]];
  const request = { plan, folder: admissionFolder(folder, plan.manifest.step), worktree, target };
  const specimens = manual ? saved : issuers.proof(request);
  return { ...request, specimens };
}

function admitStep(args: readonly string[], issuers: AdmissionIssuers, readForm: () => PlanForm): unknown {
  const request = stepRequest(args, issuers, readForm);
  if (args[0] === 'proof') return request.specimens;
  const { plan } = request;
  return { status: 'issued', step: plan.manifest.step, ...issuers.step(request) };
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
 * `proof` ou `auto` s'écrit `./proof` ou `./auto`. L'approbation du Plan est lue dans le répertoire d'autorité, jamais
 * prise d'un argument : la forme d'avant le §172, qui nommait le fichier de la décision, est refusée par son nom
 * (`ADMIT_DECISION_ARGUMENT_REFUSED`), comme celle du §200 qui gardait la preuve en neuvième argument : la sortie de
 * la preuve se nomme après `--out`, jamais par son rang seul. Une entrée distincte de `npm run step`, qui ne l'appelle jamais. Code de sortie :
 * 0 (émis, ou preuve imprimée), 2 (refus nommé, rien sur la sortie standard), 3 (erreur inattendue, rien n'est attesté).
 */
export function runAdmit(
  proc: PlanProcess,
  issuers: AdmissionIssuers = productionIssuers,
  readForm: () => PlanForm = loadPlanForm,
): number {
  const args = proc.argv.slice(2);
  const fail = (message: string) => failAdmit(proc, message);
  // The forms of before §172 named the file of the decision: the Step and proof forms, eight arguments, and the proof
  // form that kept its output, nine with `proof` first and no `--out` before the output. Refused by name, never read,
  // before any path is looked at. The output of the proof form is told by its marker, never by its rank alone: without
  // it, eight values after `proof` would read the same with a decision as with an output (journal, §172, arities).
  const proofOut = args.length === 9 && args[0] === 'proof' && args[7] === '--out';
  if (args.length === 8 || (args.length === 9 && args[0] === 'proof' && !proofOut))
    return fail('ADMIT_DECISION_ARGUMENT_REFUSED');
  const specimen = args.length === 2 && args[0] === 'specimen';
  const nativeSpecimen = args.length === 4 && args[0] === 'native-specimen';
  const next = args.length === 6 && args[0] === 'next';
  // Seven arguments select the manual Step, proof or auto form, never the next pass.
  const step = args.length === 7 && args[0] !== 'next';
  if (!(specimen || nativeSpecimen || next || step || proofOut) || args.some((arg) => arg === ''))
    return fail(ADMIT_USAGE);
  const nativeRoute = nativeSpecimen
    ? nativeSpecimenRouteSchema.safeParse({ provider: 'openai', model: args[2], backend: args[3] })
    : undefined;
  if (nativeRoute && !nativeRoute.success) return fail('ADMIT_NATIVE_SPECIMEN_ROUTE_INVALID');
  // The output of the proof form: a new file the host writes where no session writes (`requirePrivateOutputs`).
  const output = proofOut ? args[8]! : undefined;
  try {
    // A refusal of where the proof would be kept comes before the derivation, and nothing is printed.
    if (output !== undefined) checkSpecimensOutput(output);
    const printed =
      specimen || nativeSpecimen
        ? {
            status: 'issued',
            specimen: args[1],
            ...issuers.specimen(args[1]!, nativeRoute?.data),
          }
        : next
          ? admitNext(args.slice(1), issuers.next)
          : admitStep(args, issuers, readForm);
    const line = `${JSON.stringify(printed)}\n`;
    if (output !== undefined) keepSpecimensOutput(output, line);
    proc.stdout.write(line);
    return 0;
  } catch (error) {
    return failedAdmission(proc, error);
  }
}

function failAdmit(proc: PlanProcess, message: string, code = 2, left: readonly string[] = []): number {
  proc.stderr.write(`architect-os admit: ${message}\n`);
  for (const path of left) proc.stderr.write(`architect-os admit: left behind: ${path}\n`);
  return code;
}

function failedAdmission(proc: PlanProcess, error: unknown) {
  // Retain every original named refusal and any incomplete output, but not raw exception text.
  if (error instanceof Error && /^ADMIT_[A-Z_]+$/.test(error.message))
    return failAdmit(proc, error.message, 2, leftBehind(error));
  return failAdmit(proc, 'ADMIT_UNEXPECTED_ERROR', 3);
}
