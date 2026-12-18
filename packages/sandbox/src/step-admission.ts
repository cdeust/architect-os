import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  PLAN_DOCUMENT,
  planApprovalReceiptSchema,
  policyProof,
  type PlanApprovalReceipt,
} from '@architect-os/contracts';
import { tmpdir } from 'node:os';
import { apartByIdentity } from './place-identity.js';
import { authorityFloor } from './authority-floor.js';
import { hostAuthority } from './account-home.js';
import { readPrivateText } from './private-text.js';
import { byDocument, readExtracts } from './publication.js';
import { parseTool } from './tool.js';
import { rubricDimension, rubricFile } from './review-rubric.js';
import { sha256 as admissionDigest } from './step-record.js';
import type { StepFile } from './step-file.js';
import type { TreeFingerprint } from './tree-fingerprint.js';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const actor = z.strictObject({
  provider: z.enum(['anthropic', 'openai', 'google']),
  model: z.string().min(1),
});
const independence = z
  .strictObject({
    drafter: actor,
    reviewer: actor,
    status: z.literal('clear'),
  })
  // Another model than the draft, the provider free: the rule of Spec and of the planning request (journal, §144).
  .refine(({ drafter, reviewer }) => drafter.model !== reviewer.model);

// `criteria` : le statut attendu, puis observé, de chaque critère d'acceptation du spécimen (R2). Facultatif pour les
// rôles qui ne rendent pas de critères ; une preuve de prompt de revue en exige au moins un cas (`attestsCriteria`).
const outcome = z.strictObject({
  verdict: z.enum(['pass', 'refuse']),
  findings: z.array(z.string()),
  criteria: z
    .array(
      z.strictObject({
        id: z.string().regex(/^AC-\d{1,9}$/),
        status: z.enum(['met', 'unmet', 'not_established']),
      }),
    )
    .min(1)
    .optional(),
});
const specimen = z.strictObject({
  id: z.string().min(1),
  input_sha256: sha,
  expected: outcome,
  observed: outcome,
});
const promptProof = z.strictObject({
  role: z.string().min(1),
  model: actor,
  prompt_sha256: sha,
  // La grille que la revue de ce rôle reçoit (O.3d) : une preuve du prompt d'une revue par dimension l'atteste, et
  // n'en porte aucune pour une revue sans grille.
  rubric_sha256: sha.optional(),
  oracle_sha256: sha,
  cases_sha256: sha,
  results: z.array(specimen).min(1),
});
const specimenProofs = z.array(promptProof).min(1);
const manifest = z.strictObject({
  version: z.literal(1),
  run_id: z.string(),
  step: z.string(),
  source_sha256: z.strictObject({ define: sha, proposal: sha, reviewed_plan: sha, policy: sha }),
  policy_skills: policyProof.optional(),
  files_sha256: z.record(z.string(), sha),
});
const admittedTarget = z.strictObject({
  path: z.string().min(1),
  sha256: sha,
  repository: z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/),
  destination: z.string().min(1),
});
const relaunch = z.strictObject({
  pass: z.number().int().min(2).max(3),
  after: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  previous_admission_sha256: sha,
  record_sha256: sha,
});
const payload = z.strictObject({
  step: z.string(),
  worktree: z.strictObject({ root: z.string(), commit: z.string(), tree: z.string(), clean: z.boolean() }),
  manifest,
  approval: planApprovalReceiptSchema(),
  inputs_sha256: z.record(z.string(), sha),
  launcher_sha256: sha,
  define: z.strictObject({ sha256: sha, review: independence }),
  plan: z.strictObject({ sha256: sha, define_sha256: sha, raw_receipt_sha256: sha, review: independence }),
  specimens: specimenProofs,
  target: admittedTarget,
  relaunch: relaunch.optional(),
  publication: z.lazy(consentSchema).optional(),
});
const authority = z.strictObject({
  version: z.literal(1),
  approved_sha256: sha,
  payload,
});

// Le reçu d'un spécimen (docs/design/journal.md, §122) : une sorte étroite, distincte du reçu d'une étape. Il lie un
// spécimen, sa base, son brief, son changement et les octets du lanceur ; seul le rejeu d'un spécimen l'accepte, dans
// le worktree jetable du spécimen ; une étape le refuse par son nom, et il n'exige lui-même aucune preuve de spécimen.
const specimenAuthority = z.strictObject({
  version: z.literal(1),
  kind: z.literal('specimen'),
  approved_sha256: sha,
  payload: z.strictObject({
    specimen: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
    base: z.string().regex(/^[a-f0-9]{40}$/),
    brief_sha256: sha,
    patch_sha256: sha.nullable(),
    launcher_sha256: sha,
  }),
});

export interface SpecimenAdmissionSubject {
  readonly specimen: string;
  readonly base: string;
  readonly brief: string;
  readonly patch: string | undefined;
  readonly launcher: Readonly<Record<string, string>>;
}

/** Le reçu d'un spécimen, revalidé avant la session de construction de son rejeu ; rend son empreinte approuvée. */
export function requireSpecimenAdmission(value: unknown, subject: SpecimenAdmissionSubject): string {
  const parsed = specimenAuthority.safeParse(value);
  if (!parsed.success) throw new Error('SPECIMEN_ADMISSION_REQUIRED');
  const { approved_sha256, payload } = parsed.data;
  if (
    approved_sha256 !== admissionDigest(JSON.stringify(payload)) ||
    payload.specimen !== subject.specimen ||
    payload.base !== subject.base ||
    payload.brief_sha256 !== admissionDigest(subject.brief) ||
    payload.patch_sha256 !== (subject.patch === undefined ? null : admissionDigest(subject.patch)) ||
    payload.launcher_sha256 !== admissionDigest(JSON.stringify(digestFiles(subject.launcher)))
  )
    throw new Error('SPECIMEN_ADMISSION_MISMATCH');
  return approved_sha256;
}

/** Un reçu qui se dit d'un spécimen : une étape le refuse par ce nom, avant toute autre lecture. */
const specimenKind = (value: unknown) =>
  (value as { kind?: unknown } | null | undefined)?.kind === 'specimen';

export function digestFiles(files: Readonly<Record<string, string>>) {
  return Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((name) => [name, admissionDigest(files[name]!)]),
  );
}

export interface StepAdmissionSubject {
  readonly name: string;
  readonly worktree: string;
  readonly approval_sha256?: string;
  readonly tree: TreeFingerprint;
  readonly inputs: Readonly<Record<string, string>>;
  readonly step: StepFile;
  readonly launcher: Readonly<Record<string, string>>;
  readonly define_sha256?: string;
  readonly proposal_sha256?: string;
  readonly reviewed_plan_sha256?: string;
  readonly define_review?: z.infer<typeof independence>;
  readonly plan_review?: z.infer<typeof independence>;
}

/**
 * Ce qu'une preuve de prompt doit attester pour un rôle que l'étape lance : l'outil du lanceur qui le joue, son
 * fournisseur et son modèle, l'empreinte du prompt que le lanceur lui donnera et, pour une revue par dimension, celle de
 * sa grille.
 */
export interface PromptRoute {
  readonly role: string;
  readonly tool: string;
  readonly provider: string;
  readonly model: string;
  readonly prompt_sha256: string;
  readonly rubric_sha256?: string;
}

/** Les rôles que l'étape lance, dans l'ordre : la construction, les éclaireurs, les revues, la session des entrées. */
export function promptRoutes(subject: Pick<StepAdmissionSubject, 'step' | 'launcher'>): PromptRoute[] {
  const route = (role: string, tool: string, model: string, provider = 'anthropic') => {
    const definition = parseTool(JSON.parse(subject.launcher[tool]!));
    return {
      role,
      tool,
      provider,
      model,
      prompt_sha256: admissionDigest(subject.launcher[definition.launcherPromptFile]!),
    };
  };
  const required: PromptRoute[] = [
    route('build', 'code.json', subject.step.build.model, subject.step.build.provider),
  ];
  for (const { name, model } of subject.step.scouts)
    required.push(route('scout:' + name, 'scout.json', model));
  for (const { name, model, dimension } of subject.step.reviews) {
    const rubric = rubricDimension(dimension);
    required.push({
      ...route('review:' + name, 'review.json', model),
      ...(rubric === undefined
        ? {}
        : { rubric_sha256: admissionDigest(subject.launcher[rubricFile(rubric)]!) }),
    });
  }
  // La session qui invente les entrées a son prompt prouvé comme les autres, quand l'étape l'allume.
  const fresh = subject.step.freshInputs;
  if (fresh?.enabled) required.push(route('fresh', 'fresh.json', fresh.model));
  return required;
}

function successfulReplays(proof: z.infer<typeof promptProof>) {
  const cases = proof.results.map(({ id, input_sha256, expected }) => ({ id, input_sha256, expected }));
  return (
    new Set(cases.map(({ id }) => id)).size === cases.length &&
    admissionDigest(JSON.stringify(cases)) === proof.cases_sha256 &&
    proof.results.every(
      ({ expected, observed }) =>
        expected.verdict === observed.verdict &&
        JSON.stringify(expected.findings) === JSON.stringify(observed.findings) &&
        JSON.stringify(expected.criteria) === JSON.stringify(observed.criteria),
    )
  );
}

/** Une preuve du prompt de revue a au moins un cas qui attend un statut par critère : sans lui, rien ne montre que le prompt rend ces statuts. */
function attestsCriteria(role: string, proof: z.infer<typeof promptProof>) {
  return !role.startsWith('review:') || proof.results.some(({ expected }) => expected.criteria !== undefined);
}

type AdmissionPayload = z.infer<typeof payload>;
/** Le reçu d'admission entier, tel que Step le lit. */
export type StepAdmissionAuthority = z.infer<typeof authority>;
export type AdmittedTarget = z.infer<typeof admittedTarget>;
export type Specimens = z.infer<typeof promptProof>[];
export type ReviewIndependence = z.infer<typeof independence>;

// Do not instantiate publication schemas on the default, non-sharing path.
export function selectedDocuments() {
  const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/);
  const audienceSchema = z.strictObject({
    target_sha256: sha,
    repository: admittedTarget.shape.repository,
    id: z.number().int().positive(),
    visibility: z.enum(['private', 'public', 'internal']),
    base: ref,
    work: ref,
    trial: ref.nullable(),
  });
  return z.strictObject({
    version: z.literal(1),
    directory: z.string().min(1),
    audience: audienceSchema,
    digests: z.strictObject(byDocument(() => sha)),
  });
}
export type SelectedDocuments = z.infer<ReturnType<typeof selectedDocuments>>;
export function consentSchema() {
  return selectedDocuments().extend({ consent_sha256: sha });
}
export type Consent = z.infer<ReturnType<typeof consentSchema>>;

// Admission and Step compare the same extracts, at distinct instants.
// The owner of all file-table equality is sameFileDigests, including for public summaries.
export function admittedExtracts(consent: Consent, uid: number | undefined) {
  const files = readExtracts(consent.directory, uid);
  if (!sameFileDigests(digestFiles(files), consent.digests)) throw Error('DOCUMENT_CHANGED');
  return files;
}

/** Commit to the verified pre-consent admission, then to the selected bytes and audience. */
export function publicationDigest(subject: AdmissionPayload, documents: SelectedDocuments): string {
  const { publication: _excluded, ...privateSubject } = subject;
  return admissionDigest(JSON.stringify({ subject: privateSubject, documents }));
}

export function publicationMatches(proof: AdmissionPayload): boolean {
  if (!proof.publication) return true;
  const { consent_sha256, ...selected } = proof.publication;
  const { audience } = selected;
  return (
    proof.approval.version === 2 &&
    !proof.relaunch &&
    audience.target_sha256 === proof.target.sha256 &&
    audience.repository === proof.target.repository &&
    audience.base === proof.target.destination &&
    consent_sha256 === publicationDigest(proof, selected)
  );
}

// The issuer, Step and Deliver share the same receipt seal. Their refusal contracts differ.
function sealMatches({ approved_sha256, payload }: StepAdmissionAuthority): boolean {
  return approved_sha256 === admissionDigest(JSON.stringify(payload)) && publicationMatches(payload);
}

/**
 * Parses and verifies the seal of a Step admission receipt (never a specimen receipt).
 * Returns the parsed receipt if valid and its `approved_sha256` matches its payload, or `undefined` otherwise.
 */
export function parseSealedStepAdmission(value: unknown): StepAdmissionAuthority | undefined {
  const parsed = authority.safeParse(value);
  if (!parsed.success || !sealMatches(parsed.data)) return undefined;
  return parsed.data;
}

/**
 * Deux tables d'empreintes nomment-elles les mêmes fichiers, chacun avec la même empreinte ? L'égalité porte sur
 * l'ensemble des noms et leurs empreintes, jamais sur l'ordre des clés : chaque côté est mis dans l'ordre des noms
 * ici même, et aucun appelant n'a à trier. Un manifeste, un reçu et un enregistrement sont écrits par des modules
 * différents, chacun dans son ordre (`record.inputs` suit l'ordre de lecture de `runStep` : le brief, le fichier de
 * l'étape, puis les éclaireurs). La seule comparaison de tables d'empreintes de Step et de l'émetteur du reçu.
 */
export function sameFileDigests(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  return JSON.stringify(digestEntryOrder(left)) === JSON.stringify(digestEntryOrder(right));
}

/** Les empreintes des questions des éclaireurs : celles qu'une passe suivante garde du manifeste approuvé. */
function scoutDigests(hashes: Readonly<Record<string, string>>) {
  return Object.fromEntries(
    Object.entries(hashes).filter(([name]) => name !== 'brief.md' && name !== 'step.json'),
  );
}

/**
 * `plan.md` montre l'empreinte du manifeste : il se tient hors de lui (journal, §282), et c'est l'approbation qui le lie,
 * par l'empreinte du document que l'opérateur a lu (`document_sha256`, version 2). Une approbation de version 1, scellée
 * avant le §172, n'a lié aucun document : le dossier n'en porte pas.
 */
export function planDocumentApproved(
  approval: PlanApprovalReceipt,
  inputHashes: Readonly<Record<string, string>>,
): boolean {
  const document = inputHashes[PLAN_DOCUMENT];
  return approval.version === 2 ? document === approval.document_sha256 : document === undefined;
}

/** Les empreintes des fichiers que le manifeste nomme : toutes, sauf celle de `plan.md`. */
export function manifestFileDigests(hashes: Readonly<Record<string, string>>) {
  return Object.fromEntries(Object.entries(hashes).filter(([name]) => name !== PLAN_DOCUMENT));
}

function manifestApprovesStep(
  proof: AdmissionPayload,
  subject: StepAdmissionSubject,
  allHashes: Readonly<Record<string, string>>,
) {
  const { manifest, approval, define, plan, relaunch: passProof } = proof;
  const inputHashes = manifestFileDigests(allHashes);
  const approvedOrigin =
    planDocumentApproved(approval, allHashes) &&
    approval.approval_sha256 === admissionDigest(JSON.stringify(manifest)) &&
    (!subject.approval_sha256 || subject.approval_sha256 === approval.approval_sha256) &&
    manifest.source_sha256.define === define.sha256 &&
    manifest.source_sha256.proposal === plan.sha256 &&
    manifest.source_sha256.reviewed_plan === plan.raw_receipt_sha256;
  if (!approvedOrigin) return false;
  if (passProof === undefined) {
    return (
      subject.step.pass === undefined &&
      manifest.step === subject.name &&
      sameFileDigests(manifest.files_sha256, inputHashes)
    );
  }
  return (
    subject.step.pass !== undefined &&
    subject.step.pass.number === passProof.pass &&
    subject.step.pass.after === passProof.after &&
    subject.step.pass.record_sha256 === passProof.record_sha256 &&
    subject.name !== passProof.after &&
    sameFileDigests(scoutDigests(manifest.files_sha256), scoutDigests(inputHashes))
  );
}

function executionMatchesReceipt(
  proof: AdmissionPayload,
  subject: StepAdmissionSubject,
  inputHashes: Readonly<Record<string, string>>,
) {
  return (
    subject.tree.clean === proof.worktree.clean &&
    subject.tree.commit === proof.worktree.commit &&
    subject.tree.tree === proof.worktree.tree &&
    sameFileDigests(proof.inputs_sha256, inputHashes) &&
    proof.launcher_sha256 === admissionDigest(JSON.stringify(digestFiles(subject.launcher)))
  );
}

function planningMatchesReceipt(proof: AdmissionPayload, subject: StepAdmissionSubject) {
  const { define, plan } = proof;
  return (
    plan.define_sha256 === define.sha256 &&
    (!subject.define_sha256 || subject.define_sha256 === define.sha256) &&
    (!subject.proposal_sha256 || subject.proposal_sha256 === plan.sha256) &&
    (!subject.reviewed_plan_sha256 || subject.reviewed_plan_sha256 === plan.raw_receipt_sha256) &&
    (!subject.define_review || JSON.stringify(subject.define_review) === JSON.stringify(define.review)) &&
    (!subject.plan_review || JSON.stringify(subject.plan_review) === JSON.stringify(plan.review))
  );
}

/** Revalidates exact planning, approval and specimen evidence before an implementation side effect. */
export function requireStepAdmission(value: unknown, subject: StepAdmissionSubject): string {
  if (specimenKind(value)) throw new Error('STEP_ADMISSION_SPECIMEN_KIND');
  const receipt = authority.parse(value);
  const { approved_sha256, payload: proof } = receipt;
  const hashes = digestFiles(subject.inputs);
  if (
    !sealMatches(receipt) ||
    proof.step !== subject.name ||
    proof.worktree.root !== subject.worktree ||
    !manifestApprovesStep(proof, subject, hashes) ||
    !executionMatchesReceipt(proof, subject, hashes) ||
    !planningMatchesReceipt(proof, subject) ||
    proof.specimens.length !== promptRoutes(subject).length
  )
    throw new Error('STEP_ADMISSION_EVIDENCE_MISMATCH');
  if (!specimensAttest(proof.specimens, subject)) throw new Error('STEP_ADMISSION_SPECIMENS_REQUIRED');
  return approved_sha256;
}

/**
 * La charge d'un reçu, lue par le schéma même que Step applique ; lève si elle n'a pas sa forme. Une lecture : sceller
 * (prendre l'empreinte approuvée) n'appartient qu'à l'émetteur, `step-admission-issuer.ts`.
 */
export function parseStepAdmissionPayload(value: unknown): StepAdmissionAuthority['payload'] {
  return payload.parse(value);
}

/** La preuve de spécimens telle que le reçu la porte ; lève si elle n'a pas sa forme. */
export function parseSpecimens(value: unknown): Specimens {
  return specimenProofs.parse(value);
}

/**
 * Chaque rôle que l'étape lance a sa preuve : son fournisseur, son modèle, l'empreinte du prompt que le lanceur lui
 * donnera, chaque rejeu égal à son attendu, un cas à critères pour une revue ; et aucune preuve de plus. Le même
 * jugement pour l'émetteur et pour Step.
 */
export function specimensAttest(
  specimens: Specimens,
  subject: Pick<StepAdmissionSubject, 'step' | 'launcher'>,
): boolean {
  const required = promptRoutes(subject);
  const byRole = new Map(specimens.map((item) => [item.role, item]));
  return (
    specimens.length === required.length &&
    required.every((route) => {
      const evaluated = byRole.get(route.role);
      return (
        evaluated !== undefined &&
        evaluated.model.provider === route.provider &&
        evaluated.model.model === route.model &&
        evaluated.prompt_sha256 === route.prompt_sha256 &&
        evaluated.rubric_sha256 === route.rubric_sha256 &&
        successfulReplays(evaluated) &&
        attestsCriteria(route.role, evaluated)
      );
    })
  );
}

function digestEntryOrder(hashes: Readonly<Record<string, string>>) {
  return Object.fromEntries(
    Object.keys(hashes)
      .sort()
      .map((name) => [name, hashes[name]]),
  );
}

export function stepAdmissionAuthority(): string {
  return join(hostAuthority(), 'step-admission');
}

/** `place` à part de `worktree` par identité (`apartByIdentity`) ; un lieu que le système ne lit pas ne l'est pas. */
function apartOrUnreadable(place: string, worktree: string): boolean {
  let apart = false;
  try {
    apart = apartByIdentity(place, [worktree]);
  } catch {
    // Un des deux lieux ne se lit pas (un worktree absent, un dossier fermé) : rien ne dit qu'ils sont à part.
  }
  return apart;
}

/**
 * Le checkout dont ce module est lu : celui du lanceur de la commande qui lit un reçu (`npm run step`, `npm run deliver`
 * et `npm run specimens` lisent ce paquet du checkout qui les lance).
 */
export const LAUNCHER_CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Only the designated host authority may supply a receipt. The CLI cannot override its root. The authority is judged
 * by the one floor of its writers (`authorityFloor` of `authority-floor.ts`; journal §172, decision 9): its own real
 * place, apart from the checkout of the launcher and from `worktree`, every ancestor held by the account, a private
 * directory of the effective owner. The receipt is read at the place the floor returns.
 */
export function readStepAdmission(
  path: string | undefined,
  worktree: string,
  authorityRoot = stepAdmissionAuthority(),
  launcherCheckout = LAUNCHER_CHECKOUT,
): unknown {
  if (!path || !isAbsolute(path) || dirname(path) !== authorityRoot)
    throw new Error('STEP_ADMISSION_REQUIRED');
  const authority = authorityFloor(
    {
      authority: () => authorityRoot,
      launcherCheckout: () => launcherCheckout,
      worktree,
      // Stryker disable next-line OptionalChaining: équivalent: l'hôte est POSIX (macOS, Linux), où process.getuid existe toujours ; là où il manquerait, le plancher refuse faute d'identité
      uid: () => process.getuid?.(),
    },
    false,
  );
  // Refusée par le plancher, ou absente : aucun reçu n'est lu d'un lieu qui n'est pas une autorité. Tenue, son lieu
  // réel est le chemin même que l'appelant a nommé.
  if (authority?.status !== 'held' || realpathSync.native(path) !== path)
    throw new Error('STEP_ADMISSION_REQUIRED');
  return JSON.parse(readPrivateText(path, authority.uid, 'STEP_ADMISSION_REQUIRED')) as unknown;
}

/** Copies exactly the admitted prompt, profile and tool bytes for use by all native ports. */
export function freezeStepLauncher(files: Readonly<Record<string, string>>, worktree: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-launcher-')));
  const dispose = () => rmSync(dir, { recursive: true, force: true });
  try {
    if (!apartOrUnreadable(dir, worktree)) throw new Error('STEP_ADMISSION_REQUIRED');
    for (const [name, text] of Object.entries(files)) {
      const file = resolve(dir, name);
      if (!file.startsWith(dir + sep) || relative(dir, file) !== name)
        throw new Error('STEP_ADMISSION_REQUIRED');
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, text, { mode: 0o400, flag: 'wx' });
    }
    return { dir, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
