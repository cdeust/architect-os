// L'émetteur de production du reçu d'admission de Step (docs/design/orchestration-fable-5-2.md, §15, décision 7 ;
// journal, §125). Il atteste ce que `requireStepAdmission` revalidera : le Plan approuvé, les octets du dossier de
// l'étape, l'arbre propre du worktree, les octets du lanceur, les deux revues indépendantes et les spécimens de chaque
// rôle, dérivés des rejeux commités du lanceur (journal, §140). Il est distinct de ses consommateurs : seul l'adaptateur
// d'émission de Plan l'importe (règle `step-admission-issuer-only-from-the-issuing-host` de `.dependency-cruiser.cjs`) ;
// `npm run step` ne l'appelle jamais. Il est le seul écrivain du répertoire d'autorité, pour deux actes : enregistrer
// l'approbation d'un Plan tapée au terminal (`writePlanApproval`, journal §172) et sceller un reçu ; chaque fois un
// fichier nouveau, jamais un autre. Il émet aussi le reçu étroit du spécimen de la construction (`kind: "specimen"`),
// que seul le rejeu de ce spécimen accepte. Il ne scelle que sur une approbation version 2 lue dans l'autorité
// (`readPlanApproval`, la seule lecture d'une approbation : celle de `plan materialize`, qui ne juge aucun worktree, et
// celle de l'émetteur lui-même pour `admit` et `admit -- proof`, une fois, hors du worktree que l'acte juge). Le
// répertoire d'autorité est jugé par un seul plancher, celui de `authority-floor.ts`, que le lecteur d'un reçu lit aussi.
// Il donne enfin à lire, sans rien sceller ni rien créer, la preuve de spécimens qu'il dérive pour une étape
// (`proveStepSpecimens`, journal §151) : celle à laquelle il compare le fichier de l'opérateur.
import {
  closeSync,
  constants,
  fsyncSync,
  linkSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import {
  planApprovalDecisionSchema,
  planApprovalReceiptSchema,
  type PlanApprovalDecision,
  type PlanApprovalReceipt,
  type PolicyProof,
} from '@architect-os/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { readApprovalLine } from './decision-line.js';
import type { Readable } from 'node:stream';
import { readExtracts, documentNames } from './publication.js';
import { accountHome } from './account-home.js';
import { authorityFloor as floorOfAuthority, judgeable } from './authority-floor.js';
import { basename, dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { PKG } from './code-tool.js';
import {
  committedLauncherTarget,
  insideOrUnreadable,
  launcherCheckout,
  targetDescription,
} from './planning-target.js';
import { boundTargetSkills } from './git-destination-tree.js';
import { readBoundedFile, readPrivateText } from './private-text.js';
import { nextPass, NextPassRefusal } from './refusal-brief.js';
import { provenSpecimens } from './specimen-provenance.js';
import {
  launcherFilesOf,
  committedSpecimenSources,
  specimensCommitted,
  specimensFileSchema,
  type Specimen,
  type SpecimenSources,
} from './specimen-tool.js';
import {
  digestFiles,
  manifestFileDigests,
  planDocumentApproved,
  selectedDocuments,
  admittedExtracts,
  publicationDigest,
  parseSealedStepAdmission,
  parseSpecimens,
  promptRoutes,
  readStepAdmission,
  requireStepAdmission,
  parseStepAdmissionPayload,
  sameFileDigests,
  specimensAttest,
  stepAdmissionAuthority,
  type AdmittedTarget,
  type ReviewIndependence,
  type StepAdmissionAuthority,
  type Specimens,
  type StepAdmissionSubject,
} from './step-admission.js';
import type { StepFile } from './step-file.js';
import { readPublished, readRetainedText, retainedOf } from './step-next-tool.js';
import { isStepName, sha256, stepRecordSchema, type StepRecord } from './step-record.js';
import { artifactFile, passCommitArtifactSchema } from './step-store.js';
import { launcherFiles, readStepFolder, readStepFolderFile, requireStepReviewProvider } from './step-tool.js';
import { fingerprintTree, type TreeFingerprint } from './tree-fingerprint.js';
import { resolveWorktree } from './worktree.js';

/** Ce que Plan a re-dérivé de ses trois sources et que la décision de l'opérateur approuve. */
export interface ApprovedPlan {
  readonly manifest: {
    readonly version: 1;
    readonly run_id: string;
    readonly step: string;
    readonly source_sha256: {
      readonly define: string;
      readonly proposal: string;
      readonly reviewed_plan: string;
      readonly policy: string;
    };
    readonly policy_skills?: PolicyProof | undefined;
    readonly files_sha256: Readonly<Record<string, string>>;
  };
  readonly approval: PlanApprovalReceipt;
  readonly define: { readonly sha256: string; readonly review: ReviewIndependence };
  readonly plan: {
    readonly sha256: string;
    readonly define_sha256: string;
    readonly raw_receipt_sha256: string;
    readonly review: ReviewIndependence;
  };
}

/** L'étape qu'une demande désigne : ce dont sa preuve de spécimens se dérive, sans le fichier de l'opérateur. */
export interface ProofRequest {
  readonly plan: ApprovedPlan;
  /** Le dossier de l'étape, chemin absolu, tel que l'opérateur le passera à `npm run step`. */
  readonly folder: string;
  /** La racine du worktree lié où l'étape tournera, chemin canonique. */
  readonly worktree: string;
  /** Le chemin absolu de la description de la cible de livraison, hors du worktree. */
  readonly target: string;
}

export interface AdmissionRequest extends ProofRequest {
  /**
   * La preuve de spécimens que l'opérateur déclare, telle que lue de son fichier ; sa forme est celle du reçu. Elle doit
   * être celle que l'émetteur dérive des rejeux commités, au rôle et à l'ordre des clés près ; le reçu porte la preuve
   * dérivée. `proveStepSpecimens` la donne à lire et à garder.
   */
  readonly specimens: unknown;
}

/** La demande d'admission d'une passe suivante écrite par `npm run step:next` après un refus. */
export interface NextAdmissionRequest {
  /** Le chemin absolu du reçu d'admission de la passe refusée, dans le répertoire d'autorité de l'hôte. */
  readonly previousReceipt: string;
  /** Le chemin absolu du dossier publié de la passe refusée (`steps/<nom>`). */
  readonly published: string;
  /** Le chemin absolu du dossier gardé par l'hôte (`<racine admise>/state/steps/<run>/<nom>`). */
  readonly retained: string;
  /** Le chemin absolu du dossier d'entrée de la passe suivante, hors de tout checkout. */
  readonly folder: string;
  /** La racine canonique du worktree lié où la passe suivante tournera. */
  readonly worktree: string;
}

/** A selection, never an approval from the caller. */
export interface PublicRequest extends AdmissionRequest {
  readonly sharing: {
    readonly condition: string;
    readonly directory: string;
    readonly stdin: Readable & { readonly isTTY?: boolean };
    readonly stderr: { readonly isTTY?: boolean; write(text: string): unknown };
  };
}

/** Ce que l'émetteur lit de l'hôte. */
export interface AdmissionHost {
  /** Le texte d'un fichier du lanceur, chemin relatif à `packages/sandbox` : celui que Step lira. */
  readonly readLauncher: (file: string) => string;
  readonly fingerprint: (worktree: string) => TreeFingerprint;
  /** La racine du lanceur, celle dont `readLauncher` lit : jamais sous le worktree que le reçu admet. */
  readonly launcherRoot: string;
  /**
   * Les fichiers de `specimens/` du lanceur, lus une fois du commit de son checkout, et l'épinglage de Claude Code : ce
   * dont la preuve de spécimens se dérive. Lève si le commit ne les donne pas en fichiers ordinaires et bornés.
   */
  readonly specimens: () => Omit<SpecimenSources, 'readLauncher'>;
  /** Les fichiers de `specimens/` sur le disque sont ceux du commit du checkout du lanceur (`specimensCommitted`). */
  readonly specimensCommitted: () => boolean;
  /** Le répertoire d'autorité, celui où `readStepAdmission` cherche le reçu. */
  readonly authority: () => string;
  readonly uid: () => number | undefined;
  /** La description de cible commitée du lanceur, si présente et inchangée sur disque. */
  readonly launcherTarget?: () => { readonly path: string; readonly bytes: Buffer } | undefined;
  /** L'environnement du processus hôte pour la vérification du dossier gardé d'une passe suivante. */
  readonly env?: NodeJS.ProcessEnv;
}

/** L'hôte de production, sur le lanceur de `root` (`packages/sandbox` de ce checkout par défaut). */
export function productionAdmissionHost(root = PKG): AdmissionHost {
  return {
    readLauncher: (file) => readFileSync(join(root, file), 'utf8'),
    launcherRoot: root,
    specimens: () => committedSpecimenSources(root),
    specimensCommitted: () => specimensCommitted(root),
    fingerprint: (worktree) => fingerprintTree(worktree),
    authority: stepAdmissionAuthority,
    uid: () => process.getuid?.(),
    launcherTarget: () => committedLauncherTarget(root),
    env: process.env,
  };
}

/**
 * Un refus nommé de l'émetteur : son message est le code. `left` nomme ce qu'un écrivain refusé a créé du répertoire
 * d'autorité et n'a pas retiré (`removeCreated`), du plus profond au moins profond ; vide pour tout autre refus.
 */
export class AdmissionRefusal extends Error {
  constructor(
    code: string,
    readonly left: readonly string[] = [],
  ) {
    super(code);
  }
}

const refuse = (code: string): never => {
  throw new AdmissionRefusal(code);
};

/** Ce que l'émetteur a écrit. */
export interface IssuedAdmission {
  readonly path: string;
  readonly approved_sha256: string;
}

/**
 * Les entrées de l'étape, lues par la fonction même de Step avant ses sessions (`readStepFolder`, avec son lecteur de
 * fichiers), celles que `runStep` hache. Un dossier que Step refuserait (brief ou question vide,
 * `STEP_CORRECTNESS_PROVIDER`, `step.json` absent ou refusé, UTF-8 mal formé) n'est pas attesté.
 */
function folderInputs(folder: string): { step: StepFile; inputs: Record<string, string> } {
  let read: ReturnType<typeof readStepFolder> | undefined;
  try {
    read = readStepFolder(readStepFolderFile, folder);
  } catch {
    // Le refus de Step lui-même : son message reste à Step.
  }
  if (!read) return refuse('ADMIT_STEP_REFUSED');
  return { step: read.step, inputs: read.inputs };
}

/**
 * `plan.md` est le document que l'opérateur a approuvé, octet pour octet (journal, §282) : rendu de nouveau du même
 * contrat, il a l'empreinte que l'approbation lue de l'autorité lie. Un document modifié, sans son empreinte, ou rendu
 * d'un autre contrat n'a pas cette empreinte, et un dossier qui n'en porte pas n'a pas le document approuvé.
 */
function requireApprovedDocument(
  approval: PlanApprovalReceipt,
  inputs: Readonly<Record<string, string>>,
): void {
  if (!planDocumentApproved(approval, digestFiles(inputs))) refuse('ADMIT_PLAN_DOCUMENT_MISMATCH');
}

/** La racine canonique du worktree lié et son empreinte, propre. */
function cleanWorktree(worktree: string, host: AdmissionHost): { root: string; tree: TreeFingerprint } {
  let tree: TreeFingerprint | undefined;
  try {
    // `resolveWorktree` rend un chemin réel absolu : un chemin relatif ou non canonique n'est jamais égal.
    if (resolveWorktree(worktree).worktree === worktree) tree = host.fingerprint(worktree);
  } catch {
    // Pas la racine d'un worktree lié, ou git a échoué : rien n'est attesté.
  }
  if (!tree) return refuse('ADMIT_WORKTREE_INVALID');
  if (!tree.clean) refuse('ADMIT_TREE_DIRTY');
  return { root: worktree, tree };
}

/**
 * Le plancher du répertoire d'autorité pour l'émetteur : celui de tous (`authorityFloor` de `authority-floor.ts`, que le
 * lecteur d'un reçu de Step et de Deliver lit aussi), sur ce que l'hôte de l'émission dit de l'autorité, du checkout de
 * son lanceur et de son identité, et sur le `worktree` que l'acte juge, quand il y en a un. Son refus est rendu sous le
 * code de l'émetteur, avec ce qu'un écrivain refusé a laissé (`left`).
 */
function authorityFloor(
  host: AdmissionHost,
  worktree: string | undefined,
  create: boolean,
): { readonly root: string; readonly uid: number } | undefined {
  const judged = floorOfAuthority(
    {
      authority: host.authority,
      launcherCheckout: () => launcherCheckout(host.launcherRoot),
      worktree,
      uid: host.uid,
    },
    create,
  );
  if (judged?.status === 'unsafe') throw new AdmissionRefusal('ADMIT_AUTHORITY_UNSAFE', judged.left);
  return judged;
}

/** Le répertoire d'autorité où un écrivain écrit, son lieu réel, créé 0700 s'il manque (`authorityFloor`). */
const privateAuthority = (host: AdmissionHost, worktree?: string): string =>
  authorityFloor(host, worktree, true)!.root;

/**
 * Crée le reçu, 0600, sans suivre de lien et sans jamais remplacer un fichier. Les octets sont écrits sous un nom
 * temporaire du même répertoire, puis liés au nom final, qui n'apparaît qu'entier (`link` refuse un nom pris) ; le nom
 * temporaire est ensuite retiré. Un échec ne laisse jamais le nom final : au pis, un fichier temporaire que Step ne lit
 * pas.
 */
function writeNew(path: string, text: string): void {
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  let descriptor: number;
  try {
    descriptor = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
  } catch {
    return refuse('ADMIT_AUTHORITY_UNSAFE');
  }
  let failure: string | undefined;
  try {
    const bytes = Buffer.from(text);
    for (let offset = 0; offset < bytes.length;)
      offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
    // Stryker disable next-line CallExpression: équivalent: fsync ne change que la durabilité du reçu après une coupure de l'hôte, qu'aucun processus vivant ne peut observer
    fsyncSync(descriptor);
  } catch {
    failure = 'ADMIT_RECEIPT_WRITE_FAILED';
  } finally {
    closeSync(descriptor);
  }
  if (!failure) {
    try {
      linkSync(temporary, path);
    } catch (error) {
      failure =
        (error as NodeJS.ErrnoException).code === 'EEXIST'
          ? 'ADMIT_RECEIPT_EXISTS'
          : 'ADMIT_RECEIPT_WRITE_FAILED';
    }
  }
  try {
    unlinkSync(temporary);
  } catch {
    // Le nom temporaire reste : Step ne le lit pas. Lié, le nom final aurait deux liens, que Step refuse ; il est retiré.
    if (!failure) {
      unlinkSync(path);
      failure = 'ADMIT_RECEIPT_WRITE_FAILED';
    }
  }
  if (failure) refuse(failure);
}

/** Le nom de l'approbation d'un Plan dans l'autorité : un point, qu'aucun nom d'étape ne porte, la tient hors des reçus. */
const approvalPath = (authority: string, approval_sha256: string) =>
  join(authority, `approval.${approval_sha256}.json`);

/** Ce que l'écriture d'une approbation refuse, sous le nom de l'approbation plutôt que de celui du reçu. */
const APPROVAL_WRITE_REFUSALS: Readonly<Record<string, string>> = {
  ADMIT_RECEIPT_EXISTS: 'ADMIT_APPROVAL_EXISTS',
  ADMIT_RECEIPT_WRITE_FAILED: 'ADMIT_APPROVAL_WRITE_FAILED',
};

/**
 * Enregistre dans le répertoire d'autorité l'approbation d'un Plan que l'opérateur a tapée au terminal (journal, §172) :
 * version 2 seule, sous le nom de son `approval_sha256`, 0600, jamais par-dessus une autre (`ADMIT_APPROVAL_EXISTS` :
 * une seconde approbation du même Plan laisse la première intacte). L'autorité est tenue au plancher de son lecteur
 * (`authorityFloor`), hors du checkout du lanceur. `plan approve` l'appelle, par l'adaptateur d'émission seul.
 */
export function writePlanApproval(
  decision: PlanApprovalDecision,
  host: AdmissionHost = productionAdmissionHost(),
): { readonly path: string } {
  let recorded: PlanApprovalDecision | undefined;
  try {
    recorded = planApprovalDecisionSchema().parse(decision);
  } catch {
    // Pas une décision version 2 : rien n'est écrit.
  }
  if (!recorded) return refuse('ADMIT_APPROVAL_INVALID');
  const path = approvalPath(privateAuthority(host), recorded.approval_sha256);
  try {
    writeNew(path, `${JSON.stringify(recorded)}\n`);
  } catch (error) {
    return refuse(APPROVAL_WRITE_REFUSALS[(error as Error).message] ?? (error as Error).message);
  }
  return { path };
}

/**
 * L'approbation du Plan dont `approval_sha256` est l'empreinte re-dérivée des trois sources, lue dans le répertoire
 * d'autorité : la seule lecture d'une approbation. `plan materialize` l'appelle sans worktree (il n'en juge aucun) ;
 * pour `admit`, `admit -- proof` et les deux scellements, l'émetteur l'appelle lui-même, une fois, avec le worktree
 * que l'acte juge (`requireRecordedApproval`) : l'entrée de Plan ne lit plus rien de l'autorité pour eux (journal,
 * §172, décision 12). Elle ne crée rien. L'autorité est jugée par le plancher même de ses écrivains (`authorityFloor`) :
 * un chemin relatif ou dans une autre orthographe que son lieu réel (lien, casse, `.`, `..`, `//`, `/` final), un lieu
 * dans le checkout du lanceur ou dans `worktree` ou l'un de leurs ancêtres, un ancêtre que le compte ne tient pas, un
 * répertoire qui n'est pas privé ou au propriétaire effectif : `ADMIT_AUTHORITY_UNSAFE`. Il lit au lieu réel que le
 * plancher rend, jamais au chemin de l'hôte.
 * Répertoire bien placé mais absent, ou fichier absent : `ADMIT_NOT_APPROVED`. Un fichier qui n'est pas ordinaire,
 * privé, à un seul lien, en JSON d'une approbation : `ADMIT_APPROVAL_INVALID` ; en version 1 :
 * `ADMIT_APPROVAL_VERSION_REFUSED` ; dont le contenu ne dit pas son nom : `ADMIT_APPROVAL_MISMATCH`.
 */
export function readPlanApproval(
  approval_sha256: string,
  host: AdmissionHost = productionAdmissionHost(),
  worktree?: string,
): PlanApprovalDecision {
  if (!/^[a-f0-9]{64}$/.test(approval_sha256)) refuse('ADMIT_NOT_APPROVED');
  const authority = authorityFloor(host, worktree, false);
  // Pas de répertoire d'autorité : aucune approbation, et rien n'est créé.
  if (authority === undefined) return refuse('ADMIT_NOT_APPROVED');
  const { root, uid } = authority;
  let text: string;
  try {
    // Stryker disable next-line StringLiteral: équivalent: le message de ce refus n'est jamais lu, le catch nomme le refus par le code de l'erreur
    text = readPrivateText(approvalPath(root, approval_sha256), uid, 'ADMIT_APPROVAL_INVALID');
  } catch (error) {
    return refuse(
      (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'ADMIT_NOT_APPROVED' : 'ADMIT_APPROVAL_INVALID',
    );
  }
  let approval: PlanApprovalReceipt | undefined;
  try {
    approval = planApprovalReceiptSchema().parse(JSON.parse(text));
  } catch {
    // Pas du JSON, ou pas une approbation.
  }
  if (!approval) return refuse('ADMIT_APPROVAL_INVALID');
  if (approval.version !== 2) return refuse('ADMIT_APPROVAL_VERSION_REFUSED');
  if (approval.approval_sha256 !== approval_sha256) refuse('ADMIT_APPROVAL_MISMATCH');
  return approval;
}

/**
 * L'approbation qu'un reçu nouveau scellera : version 2, et celle que l'autorité tient pour ce Plan, octet pour octet.
 * `approval` est ce que l'appelant attend d'elle sans l'avoir lue : pour une étape, l'approbation que l'opérateur doit
 * avoir tapée, calculée des sources par l'entrée de Plan ; pour une passe suivante, celle du reçu précédent. Une
 * approbation version 1, même portée par un reçu déjà scellé, n'entre dans aucun reçu nouveau. L'autorité est lue ici,
 * une seule fois par acte, hors du `worktree` que le reçu admettra, au plancher même où il sera écrit.
 */
function requireRecordedApproval(
  approval: PlanApprovalReceipt,
  host: AdmissionHost,
  worktree: string,
): PlanApprovalDecision {
  if (approval.version !== 2) refuse('ADMIT_APPROVAL_VERSION_REFUSED');
  const recorded = readPlanApproval(approval.approval_sha256, host, worktree);
  if (JSON.stringify(recorded) !== JSON.stringify(approval)) refuse('ADMIT_APPROVAL_MISMATCH');
  return recorded;
}

/**
 * La preuve déclarée est la preuve dérivée, rôle par rôle, à l'ordre des rôles près. La déclarée est lue par le schéma
 * du reçu (`parseSpecimens`), qui écrit ses clés dans son ordre : l'ordre des clés du fichier ne compte pas. La dérivée
 * est écrite par `provenSpecimens` dans ce même ordre, que chaque émission acceptée tient : un ordre qui s'en écarterait
 * ferait refuser le fichier même que l'émetteur a donné à lire.
 */
function agrees(declared: Specimens, derived: Specimens): boolean {
  const byRole = new Map(declared.map((proof) => [proof.role, JSON.stringify(proof)]));
  return (
    declared.length === derived.length &&
    derived.every((proof) => byRole.get(proof.role) === JSON.stringify(proof))
  );
}

/**
 * Les fichiers de `specimens/` du commit du lanceur, lus une fois : refusés (`ADMIT_SPECIMENS_UNCOMMITTED`) quand le
 * disque en diffère, pour que l'opérateur sache qu'il croyait admettre autre chose, puis pris du seul magasin d'objets
 * (`ADMIT_SPECIMENS_REFUSED` s'il ne les donne pas en fichiers ordinaires et bornés).
 */
function committedSpecimens(host: AdmissionHost): Omit<SpecimenSources, 'readLauncher'> {
  if (!host.specimensCommitted()) refuse('ADMIT_SPECIMENS_UNCOMMITTED');
  try {
    return host.specimens();
  } catch {
    return refuse('ADMIT_SPECIMENS_REFUSED');
  }
}

/**
 * La preuve de spécimens de l'étape, dérivée des rejeux du commit du lanceur que la vérification dit tenus
 * (`provenSpecimens`), puis jugée comme Step la jugera : celle que le reçu porte, que l'opérateur lit et garde, et à
 * laquelle son fichier est comparé. Rien n'est relu du disque entre la lecture et la dérivation : ce qui change pendant
 * l'admission n'y entre pas.
 */
function derivedSpecimens(
  subject: Pick<StepAdmissionSubject, 'step' | 'launcher'>,
  host: AdmissionHost,
): Specimens {
  const committed = committedSpecimens(host);
  let derived: Specimens;
  try {
    derived = provenSpecimens({ ...committed, readLauncher: host.readLauncher }, promptRoutes(subject));
  } catch (error) {
    return refuse((error as Error).message);
  }
  if (!specimensAttest(derived, subject)) refuse('ADMIT_SPECIMENS_REQUIRED');
  return derived;
}

/** Vérifie seulement les routes de la politique avant de demander un Plan. Ne scelle ni ne publie rien ;
 * l'admission finale conserve tous ses contrôles et redérive ses preuves sous le sujet approuvé. */
export function preflightStepPolicy(step: StepFile, host: AdmissionHost = productionAdmissionHost()): void {
  try {
    requireStepReviewProvider(step);
  } catch {
    return refuse('ADMIT_STEP_REFUSED');
  }
  derivedSpecimens({ step, launcher: readableLauncher(host, step) }, host);
}

/** Les fichiers du lanceur que Step lira pour cette étape, ou le refus nommé quand l'un d'eux ne se lit pas. */
function readableLauncher(host: AdmissionHost, step: StepFile): Record<string, string> {
  try {
    return launcherFiles(host.readLauncher, step);
  } catch {
    // Un fichier du lanceur manque ou ne se lit pas : Step refuserait aussi.
    return refuse('ADMIT_LAUNCHER_UNREADABLE');
  }
}

/**
 * Scelle un reçu : la charge est lue par le schéma même que Step applique, et l'empreinte approuvée est prise sur ce que
 * Step relira. Le reçu n'est pas signé : seul ce module le scelle, et les profils srt refusent aux sessions le
 * répertoire d'autorité (journal, §125).
 */
function seal(value: unknown): StepAdmissionAuthority {
  const sealed = parseStepAdmissionPayload(value);
  return { version: 1, approved_sha256: sha256(JSON.stringify(sealed)), payload: sealed };
}

function verifyPlannedSkills(root: string, target: AdmittedTarget, expected: PolicyProof | undefined) {
  try {
    boundTargetSkills(() => root, target, expected);
  } catch {
    refuse('ADMIT_POLICY_CHANGED');
  }
}

/**
 * Valide la description de cible de livraison : chemin absolu, fichier ordinaire hors du worktree, UTF-8 et JSON
 * valides, accepté par le schéma (seul le fichier commité du lanceur peut déclarer une porte), et chaque contrôle
 * d'étape exigé par la cible existe dans le fichier de l'étape.
 */
function verifiedTarget(targetPath: string, worktreeRoot: string, step: StepFile, host: AdmissionHost) {
  const { target, checks, targetBytes } = targetDescription(
    targetPath,
    worktreeRoot,
    host.launcherTarget,
    refuse,
  );
  if (checks !== 'none') {
    const available = new Set(step.checks.map((check) => check.name));
    if (!checks.every((name) => available.has(name))) return refuse('ADMIT_TARGET_CHECKS_MISSING');
  }
  return { target, targetBytes };
}

/**
 * Ce que l'émetteur vérifie d'une étape avant de comparer, de sceller ou d'écrire : le sujet que Step jugera, la cible
 * de livraison liée et la preuve de spécimens dérivée pour ses rôles. Une seule fonction pour l'émission et pour la
 * lecture de la preuve (`proveStepSpecimens`) : ce que l'opérateur lit est ce à quoi son fichier sera comparé. Lève un
 * `AdmissionRefusal` nommé au premier écart ; lit l'approbation dans le répertoire d'autorité et n'y crée rien.
 */
function verifiedStep(
  request: ProofRequest,
  host: AdmissionHost,
): {
  subject: StepAdmissionSubject;
  specimens: Specimens;
  target: AdmittedTarget;
  targetBytes: number;
  approval: PlanApprovalDecision;
} {
  const { plan } = request;
  // Le lieu du worktree se juge avant celui de l'autorité : un chemin relatif ou non normalisé n'en a pas.
  if (!judgeable(request.worktree)) refuse('ADMIT_WORKTREE_INVALID');
  // Rien n'est attesté ni dérivé sans l'approbation que l'opérateur a tapée, lue dans l'autorité (journal, §172), hors
  // du worktree demandé ; un worktree qui n'est pas la racine canonique d'un worktree lié est refusé plus bas.
  const approval = requireRecordedApproval(plan.approval, host, request.worktree);
  const name = plan.manifest.step;
  // Le nom entre dans le nom du reçu : seul un nom que Step accepte, celui du dossier, y entre.
  if (!isStepName(name) || !isAbsolute(request.folder) || basename(request.folder) !== name)
    refuse('ADMIT_FOLDER_INVALID');
  const { step, inputs } = folderInputs(request.folder);
  if (!sameFileDigests(plan.manifest.files_sha256, manifestFileDigests(digestFiles(inputs))))
    refuse('ADMIT_INPUTS_MISMATCH');
  requireApprovedDocument(approval, inputs);
  const { root, tree } = cleanWorktree(request.worktree, host);
  // Un lanceur sous le worktree serait écrit par la session même qu'il lance : son empreinte n'atteste rien.
  if (insideOrUnreadable(host.launcherRoot, root)) refuse('ADMIT_LAUNCHER_INSIDE_WORKTREE');
  const { target, targetBytes } = verifiedTarget(request.target, root, step, host);
  verifyPlannedSkills(root, target, plan.manifest.policy_skills);
  const launcher = readableLauncher(host, step);
  const subject: StepAdmissionSubject = {
    name,
    worktree: root,
    approval_sha256: approval.approval_sha256,
    tree,
    inputs,
    step,
    launcher,
    define_sha256: plan.define.sha256,
    proposal_sha256: plan.plan.sha256,
    reviewed_plan_sha256: plan.plan.raw_receipt_sha256,
    define_review: plan.define.review,
    plan_review: plan.plan.review,
  };
  return { subject, specimens: derivedSpecimens(subject, host), target, targetBytes, approval };
}

/**
 * La preuve de spécimens que l'émetteur dérive pour cette étape : celle à laquelle `issueStepAdmission` compare le
 * fichier de l'opérateur, par la même fonction (`verifiedStep`), et que le reçu portera. Pour que l'opérateur la lise et
 * la garde : rien n'est scellé, aucun reçu n'est écrit, l'approbation est lue dans le répertoire d'autorité et rien n'y
 * est créé, et l'empreinte de l'arbre travaille dans un dossier d'objets jetable sans rien écrire dans le dépôt cible,
 * même sur un arbre sale. Lève un `AdmissionRefusal` nommé au premier écart, sans preuve partielle.
 */
export function proveStepSpecimens(
  request: ProofRequest,
  host: AdmissionHost = productionAdmissionHost(),
): Specimens {
  return verifiedStep(request, host).specimens;
}

/**
 * Émet le reçu d'admission d'une étape dans le répertoire d'autorité, après avoir vérifié tout ce qu'il atteste.
 * Lève un `AdmissionRefusal` nommé, et n'écrit aucun reçu, au premier écart.
 */
export function issueStepAdmission(request: PublicRequest, host?: AdmissionHost): Promise<IssuedAdmission>;
export function issueStepAdmission(request: AdmissionRequest, host?: AdmissionHost): IssuedAdmission;
export function issueStepAdmission(
  request: AdmissionRequest | PublicRequest,
  host?: AdmissionHost,
): IssuedAdmission | Promise<IssuedAdmission>;
export function issueStepAdmission(
  request: AdmissionRequest | PublicRequest,
  host: AdmissionHost = productionAdmissionHost(),
): IssuedAdmission | Promise<IssuedAdmission> {
  // All forms go through the same derivation and the same single write. Only a separate
  // terminal confirmation can add a publication to a new receipt.
  const prepare = () => {
    let declared: Specimens | undefined;
    try {
      declared = parseSpecimens(request.specimens);
    } catch {
      // Absente ou sans la forme du reçu : aucune preuve de spécimens.
    }
    if (!declared) return refuse('ADMIT_SPECIMENS_REQUIRED');
    const { plan } = request;
    const { subject, specimens, target, targetBytes, approval } = verifiedStep(request, host);
    if (!agrees(declared, specimens)) refuse('ADMIT_SPECIMENS_DISAGREE');
    const { name, worktree: root, tree, inputs, launcher } = subject;
    let payload: ReturnType<typeof parseStepAdmissionPayload>;
    try {
      payload = parseStepAdmissionPayload({
        step: name,
        worktree: { root, commit: tree.commit, tree: tree.tree, clean: tree.clean },
        manifest: plan.manifest,
        approval,
        inputs_sha256: digestFiles(inputs),
        launcher_sha256: sha256(JSON.stringify(digestFiles(launcher))),
        define: plan.define,
        plan: plan.plan,
        specimens,
        target,
      });
    } catch {
      return refuse('ADMIT_EVIDENCE_MISMATCH');
    }
    return { subject, payload, targetBytes, approval };
  };
  const attest = ({ subject, payload }: ReturnType<typeof prepare>) => {
    let receipt: StepAdmissionAuthority | undefined;
    try {
      receipt = seal(payload);
      // Le jugement même de Step, avant toute écriture : un reçu qu'il refuserait n'est pas émis.
      requireStepAdmission(receipt, subject);
    } catch {
      receipt = undefined;
    }
    if (!receipt) return refuse('ADMIT_EVIDENCE_MISMATCH');
    return receipt;
  };
  const issue = (candidate: ReturnType<typeof prepare>) => {
    const { name, worktree: root } = candidate.subject;
    const receipt = attest(candidate);
    const path = join(privateAuthority(host, root), `${name}-${receipt.approved_sha256}.json`);
    writeNew(path, `${JSON.stringify(receipt)}\n`);
    return { path, approved_sha256: receipt.approved_sha256 };
  };
  if (!('sharing' in request)) return issue(prepare());
  const { sharing } = request;
  // The operator names conditions, not claims about the forge. Only Deliver resolves branches,
  // compares repository metadata, and checks the identity selected by the target.
  const [id, visibility, work, trial, ...extra] = sharing.condition.split(':');
  if (extra.length || !id || !/^[1-9][0-9]*$/.test(id)) return refuse('ADMIT_PUBLICATION_ARGUMENT');
  const observe = (candidate: ReturnType<typeof prepare>) => {
    const { payload, approval } = candidate;
    if (insideOrUnreadable(sharing.directory, payload.worktree.root))
      return refuse('ADMIT_PUBLICATION_REFUSED');
    const files = readExtracts(sharing.directory, host.uid());
    const selected = selectedDocuments().parse({
      version: 1,
      directory: sharing.directory,
      audience: {
        repository: payload.target.repository,
        base: payload.target.destination,
        target_sha256: payload.target.sha256,
        id: Number(id),
        visibility,
        work,
        trial: trial === '-' ? null : trial,
      },
      digests: digestFiles(files),
    });
    const { audience, digests } = selected;
    const privateHashes = [
      approval.document_sha256,
      ...Object.values(payload.manifest.source_sha256),
      ...Object.values(payload.inputs_sha256),
    ];
    if (Object.values(digests).some((d) => privateHashes.includes(d)))
      return refuse('ADMIT_PUBLICATION_REFUSED');
    const digest = publicationDigest(payload, selected);
    payload.publication = { ...selected, consent_sha256: digest };
    // Do not solicit a public decision on evidence that Step would refuse. Reuse its
    // complete judgment, including the consent binding, without issuing a receipt.
    attest(candidate);
    const preview = [
      '# Share three operator-selected summaries?',
      'These are public summaries selected by you, not the original intent, private specification or approved Markdown Plan.',
      'Condition: GitHub must report the repository ID and visibility below. Admission is offline and has not verified them.',
      'Audience: all present and future readers. Copies may outlive this repository and its current visibility.',
      'Repository: ' +
        audience.repository +
        ' (expected ID ' +
        audience.id +
        ', ' +
        audience.visibility +
        ')',
      'Target SHA-256: ' + audience.target_sha256,
      'Required branches (checked at delivery): ' +
        audience.work +
        ' -> ' +
        audience.base +
        '; trial: ' +
        (audience.trial ?? 'none'),
      'Step parent: ' + payload.worktree.commit + ' / plan: ' + approval.approval_sha256,
      ...documentNames().map(
        (name) =>
          'steps/' +
          payload.step +
          '/' +
          name +
          ' (' +
          Buffer.byteLength(files[name]) +
          ' bytes, SHA-256 ' +
          digests[name] +
          ')\n' +
          files[name],
      ),
      'Consent SHA-256: ' + digest,
      'Type share ' + digest.slice(0, 16) + ' to consent for this pass only: ',
    ].join('\n');
    return { candidate, digest, preview };
  };
  return (async () => {
    if (!sharing.stdin.isTTY || !sharing.stderr.isTTY) return refuse('ADMIT_PUBLICATION_TERMINAL');
    try {
      const first = observe(prepare());
      sharing.stderr.write(first.preview);
      if ((await readApprovalLine(sharing.stdin)) !== 'share ' + first.digest.slice(0, 16))
        return refuse('ADMIT_PUBLICATION_DECLINED');
      // Keep the approved subject. Do not reread the Plan decision: §172, rule 12.
      const candidate = first.candidate;
      const selection = candidate.payload.publication!;
      // A local stability check only. Do not query Git a third time or claim a fresh
      // launcher HEAD. Deliver verifies the committed launcher target again before effects.
      const { target } = candidate.payload;
      const changed = 'ADMIT_PUBLICATION_CHANGED';
      let current: Buffer;
      try {
        if (realpathSync.native(request.target) !== target.path) return refuse(changed);
        current = readBoundedFile(
          target.path,
          candidate.targetBytes,
          changed,
          (stat) => stat.size === candidate.targetBytes,
        );
      } catch {
        return refuse(changed);
      }
      if (createHash('sha256').update(current).digest('hex') !== target.sha256) return refuse(changed);
      try {
        admittedExtracts(selection, host.uid());
      } catch {
        return refuse(changed);
      }
      return issue(candidate);
    } catch (error) {
      if (error instanceof AdmissionRefusal) throw error;
      return refuse('ADMIT_PUBLICATION_REFUSED');
    }
  })();
}

/**
 * Émet le reçu étroit du spécimen de construction `id` (`kind: "specimen"`, journal §133 et §140) : il lie le spécimen,
 * sa base, l'empreinte de son brief et de son changement, et celle des octets du lanceur que son rejeu lira
 * (`launcherFilesOf`) ; le spécimen, son brief et son changement sont lus du commit du checkout du lanceur. `requireSpecimenAdmission` du rejeu le
 * revalide ; une étape le refuse par sa sorte (`STEP_ADMISSION_SPECIMEN_KIND`). Écrit 0600 dans le répertoire
 * d'autorité, hors du checkout, sous un nom qu'aucune étape ne peut porter (`specimen.<id>-<empreinte>.json`), jamais
 * par-dessus un autre.
 */
export function issueSpecimenAdmission(
  id: string,
  host: AdmissionHost = productionAdmissionHost(),
): IssuedAdmission {
  const committed = committedSpecimens(host);
  let specimen: Specimen | undefined;
  try {
    const file = specimensFileSchema().parse(JSON.parse(committed.readSpecimens()));
    specimen = file.specimens.find((candidate) => candidate.id === id);
  } catch {
    // Un fichier des spécimens illisible ou refusé ne nomme aucun spécimen.
  }
  if (!specimen) return refuse('ADMIT_SPECIMEN_UNKNOWN');
  // Seule la construction tourne sous un reçu : la revue et l'éclaireur se rejouent en lecture seule, sans reçu.
  if (specimen.tool !== 'code.json') refuse('ADMIT_SPECIMEN_NOT_BUILD');
  let read: { brief: string; patch: string | undefined; launcher: Record<string, string> } | undefined;
  try {
    read = {
      brief: committed.readInput(specimen.brief),
      patch: specimen.patch === undefined ? undefined : committed.readInput(specimen.patch),
      launcher: launcherFilesOf(specimen, host.readLauncher),
    };
  } catch {
    // Une entrée ou un fichier du lanceur manque : le rejeu ne pourrait pas le lire non plus.
  }
  if (!read) return refuse('ADMIT_LAUNCHER_UNREADABLE');
  const payload = {
    specimen: id,
    base: specimen.base,
    brief_sha256: sha256(read.brief),
    patch_sha256: read.patch === undefined ? null : sha256(read.patch),
    launcher_sha256: sha256(JSON.stringify(digestFiles(read.launcher))),
  };
  const approved_sha256 = sha256(JSON.stringify(payload));
  // Le rejeu lit le reçu hors du checkout de son lanceur (`readStepAdmission`) : le plancher l'y exige (`authorityFloor`).
  const path = join(privateAuthority(host), `specimen.${id}-${approved_sha256}.json`);
  writeNew(path, `${JSON.stringify({ version: 1, kind: 'specimen', approved_sha256, payload })}\n`);
  return { path, approved_sha256 };
}

function readPreviousReceipt(
  receiptPath: string,
  worktree: string,
  host: AdmissionHost,
): StepAdmissionAuthority {
  // Le reçu précédent se lit au lieu réel que le plancher rend, jamais au chemin que l'hôte a donné. Absente, l'autorité
  // ne tient aucun reçu : `authority` est `undefined`, sa lecture lève dans le `try` et le reçu est refusé.
  const authority = authorityFloor(host, worktree, false);
  let raw: unknown;
  try {
    raw = readStepAdmission(receiptPath, worktree, authority!.root, launcherCheckout(host.launcherRoot));
  } catch {
    // Absent, unreadable, or outside the private authority directory.
  }
  const sealed = parseSealedStepAdmission(raw);
  if (sealed === undefined) return refuse('ADMIT_PREVIOUS_RECEIPT_INVALID');
  return sealed;
}

function readPublishedRecord(published: string): { text: string; record: StepRecord } {
  try {
    if (realpathSync.native(published) !== published) throw new Error();
    const text = readPublished(published, 'record.json')!;
    const record = stepRecordSchema().parse(JSON.parse(text));
    return { text, record };
  } catch {
    return refuse('ADMIT_NEXT_RECORD_INVALID');
  }
}

function deriveNextPassFiles(
  previousName: string,
  nextName: string,
  published: string,
  recordText: string,
  record: StepRecord,
  retainedPath: string,
  head: string,
  env: NodeJS.ProcessEnv,
): Record<string, string> {
  const guarded = <Value>(code: string, read: () => Value): Value => {
    try {
      return read();
    } catch {
      return refuse(code);
    }
  };
  const retained = guarded('ADMIT_NEXT_RETAINED_REFUSED', () => retainedOf(env)(retainedPath, previousName));
  const kept = record.kept;
  if (kept === undefined || basename(dirname(retained)) !== kept.run)
    return refuse('ADMIT_NEXT_RETAINED_REFUSED');
  const proof = guarded('ADMIT_NEXT_COMMIT_MISMATCH', () =>
    passCommitArtifactSchema().parse(
      JSON.parse(readRetainedText(retained, artifactFile('pass.commit', undefined))!),
    ),
  );
  if (proof.commit !== head || proof.record_sha256 !== sha256(recordText))
    refuse('ADMIT_NEXT_COMMIT_MISMATCH');
  const read = (file: string): unknown =>
    guarded('ADMIT_NEXT_RETAINED_REFUSED', () => {
      // Un fichier absent n'est pas un texte : sha256 lève, comme pour toute lecture refusée.
      const text = readRetainedText(retained, file)!;
      if (sha256(text) !== kept.files[file]) throw new Error();
      return JSON.parse(text);
    });
  try {
    return nextPass({
      name: previousName,
      next: nextName,
      places: { root: env.ARCHITECT_OS_RUNTIME_ROOT!, home: accountHome() },
      recordText,
      read: (file) => guarded('ADMIT_NEXT_INPUTS_MISMATCH', () => readPublished(published, file)),
      verdict: (review) => read(`review.${review}.verdict.json`),
      check: (check) => read(`check.${check}.json`),
    });
  } catch (error) {
    if (error instanceof NextPassRefusal) return refuse('ADMIT_' + error.code.slice(5));
    throw error;
  }
}

/**
 * Émet le reçu d'admission d'une passe suivante écrite par `npm run step:next` après un refus : vérifie le reçu scellé
 * de la passe refusée dans le répertoire d'autorité, confirme qu'il correspond à `steps/<nom>/record.json`, re-dérive
 * `nextPass` depuis le dossier publié et l'état gardé par l'hôte, vérifie que `<next-folder>` correspond octet pour
 * octet, re-dérive les spécimens pour le lanceur courant, reconduit `define`, `plan`, `approval`, `manifest`, `specimens` et `target`, lie l'arbre propre courant,
 * le lanceur, les entrées et `relaunch`, puis scelle et écrit le nouveau reçu privé.
 */
export function issueNextStepAdmission(
  request: NextAdmissionRequest,
  host: AdmissionHost = productionAdmissionHost(),
): IssuedAdmission {
  const nextName = basename(request.folder);
  if (!isAbsolute(request.folder) || normalize(request.folder) !== request.folder || !isStepName(nextName)) {
    refuse('ADMIT_FOLDER_INVALID');
  }
  const previousName = basename(resolve(request.published));
  if (nextName === previousName) refuse('ADMIT_FOLDER_INVALID');

  const { root, tree } = cleanWorktree(request.worktree, host);
  if (insideOrUnreadable(host.launcherRoot, root)) refuse('ADMIT_LAUNCHER_INSIDE_WORKTREE');

  const previous = readPreviousReceipt(request.previousReceipt, root, host);
  // Le reçu précédent a pu être scellé avant le §172 : son approbation n'est reconduite que si l'autorité la tient.
  requireRecordedApproval(previous.payload.approval, host, root);
  if (insideOrUnreadable(previous.payload.target.path, root)) refuse('ADMIT_TARGET_INSIDE_WORKTREE');
  verifyPlannedSkills(root, previous.payload.target, previous.payload.manifest.policy_skills);

  if (request.published !== join(root, 'steps', previousName)) refuse('ADMIT_NEXT_RECORD_INVALID');
  const { text: recordText, record } = readPublishedRecord(request.published);
  if (record.step !== previousName) refuse('ADMIT_NEXT_RECORD_INVALID');
  if (record.outcome !== 'refused') refuse('ADMIT_NEXT_NOT_REFUSED');
  if (
    previous.payload.worktree.root !== root ||
    previous.payload.worktree.commit !== record.tree.commit ||
    previous.payload.worktree.tree !== record.tree.tree ||
    previous.payload.step !== previousName ||
    record.admission_sha256 !== previous.approved_sha256 ||
    !sameFileDigests(previous.payload.inputs_sha256, record.inputs)
  ) {
    refuse('ADMIT_PREVIOUS_RECEIPT_MISMATCH');
  }

  const derivedFiles = deriveNextPassFiles(
    previousName,
    nextName,
    request.published,
    recordText,
    record,
    request.retained,
    tree.commit,
    host.env ?? process.env,
  );
  const { step, inputs } = folderInputs(request.folder);
  if (!sameFileDigests(digestFiles(derivedFiles), digestFiles(inputs))) refuse('ADMIT_INPUTS_MISMATCH');
  // Une série admise avant le §282 n'a pas `plan.md` : refusée ici par son nom, et non plus tard par Step.
  requireApprovedDocument(previous.payload.approval, inputs);

  const launcher = readableLauncher(host, step);

  const subject: StepAdmissionSubject = {
    name: nextName,
    worktree: root,
    approval_sha256: previous.payload.approval.approval_sha256,
    tree,
    inputs,
    step,
    launcher,
    define_sha256: previous.payload.define.sha256,
    proposal_sha256: previous.payload.plan.sha256,
    reviewed_plan_sha256: previous.payload.plan.raw_receipt_sha256,
    define_review: previous.payload.define.review,
    plan_review: previous.payload.plan.review,
  };
  const specimens = derivedSpecimens(subject, host);
  if (!agrees(previous.payload.specimens, specimens)) refuse('ADMIT_SPECIMENS_DISAGREE');

  let receipt: StepAdmissionAuthority;
  try {
    receipt = seal({
      step: nextName,
      worktree: { root, commit: tree.commit, tree: tree.tree, clean: tree.clean },
      manifest: previous.payload.manifest,
      approval: previous.payload.approval,
      inputs_sha256: digestFiles(inputs),
      launcher_sha256: sha256(JSON.stringify(digestFiles(launcher))),
      define: previous.payload.define,
      plan: previous.payload.plan,
      specimens,
      target: previous.payload.target,
      relaunch: {
        pass: step.pass!.number,
        after: previousName,
        previous_admission_sha256: previous.approved_sha256,
        record_sha256: sha256(recordText),
      },
    });
    requireStepAdmission(receipt, subject);
  } catch {
    return refuse('ADMIT_EVIDENCE_MISMATCH');
  }

  const path = join(privateAuthority(host, root), `${nextName}-${receipt.approved_sha256}.json`);
  writeNew(path, `${JSON.stringify(receipt)}\n`);
  return { path, approved_sha256: receipt.approved_sha256 };
}
