// L'émetteur de production du reçu d'admission de Step (docs/design/orchestration-fable-5-2.md, §15, décision 7 ;
// journal, §125). Il atteste ce que `requireStepAdmission` revalidera : le Plan approuvé, les octets du dossier de
// l'étape, l'arbre propre du worktree, les octets du lanceur, les deux revues indépendantes et les spécimens de chaque
// rôle, dérivés des rejeux commités du lanceur (journal, §140). Il est distinct de ses consommateurs : seul l'adaptateur
// d'émission de Plan l'importe (règle `step-admission-issuer-only-from-the-issuing-host` de `.dependency-cruiser.cjs`) ;
// `npm run step` ne l'appelle jamais. Il est le seul écrivain du répertoire d'autorité, pour deux actes : enregistrer
// l'approbation d'un Plan tapée au terminal (`writePlanApproval`, journal §172) et sceller un reçu ; chaque fois un
// fichier nouveau, jamais un autre. Il émet aussi le reçu étroit du spécimen de la construction (`kind: "specimen"`),
// que seul le rejeu de ce spécimen accepte. Il ne scelle que sur une approbation version 2 lue dans l'autorité
// (`readPlanApproval`, la seule lecture d'une approbation, celle de `plan materialize`, `admit` et `admit -- proof`).
// Il donne enfin à lire, sans rien sceller ni rien créer, la preuve de spécimens qu'il dérive pour une étape
// (`proveStepSpecimens`, journal §151) : celle à laquelle il compare le fichier de l'opérateur.
import {
  closeSync,
  constants,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeSync,
  type Stats,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  planApprovalDecisionSchema,
  planApprovalReceiptSchema,
  type PlanApprovalDecision,
  type PlanApprovalReceipt,
} from '@architect-os/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { PKG } from './code-tool.js';
import { parseDeliveryTarget, parseLauncherTargetForAdmission } from './delivery-target.js';
import { closedGitOptions, machineIndependentGitEnvironment } from './git-closed.js';
import { readPrivateText } from './private-text.js';
import { nextPass, NextPassRefusal } from './refusal-brief.js';
import { apartByIdentity, identityIn, identityOf, realPlace, within } from './place-identity.js';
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

const LAUNCHER_TARGET_RELATIVE = 'tools/deliver/targets/architect-os.json';

/**
 * Le checkout du lanceur dont `launcherRoot` est le `packages/sandbox`, son chemin réel rendu par le système (la casse
 * du disque comprise) : lève s'il n'existe pas.
 */
const launcherCheckout = (launcherRoot: string) => realpathSync.native(resolve(launcherRoot, '..', '..'));

function committedLauncherTarget(launcherRoot: string): { path: string; bytes: Buffer } | undefined {
  try {
    const checkout = launcherCheckout(launcherRoot);
    const path = join(checkout, LAUNCHER_TARGET_RELATIVE);
    if (realpathSync.native(path) !== path) return undefined;
    const disk = readFileSync(path);
    const result = spawnSync(
      'git',
      [...closedGitOptions(), 'cat-file', 'blob', `HEAD:${LAUNCHER_TARGET_RELATIVE}`],
      { cwd: checkout, env: machineIndependentGitEnvironment() },
    );
    return disk.equals(result.stdout) ? { path, bytes: result.stdout } : undefined;
  } catch {
    // Missing checkout or target file on disk: no committed launcher target.
  }
  return undefined;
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
 * fichiers) et composées comme `runStep` les compose. Un dossier que Step refuserait (brief ou question vide,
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
  const { step, raw, brief, questions } = read;
  return {
    step,
    inputs: {
      'brief.md': brief,
      'step.json': raw,
      ...Object.fromEntries(step.scouts.map(({ name }, index) => [`scout.${name}.md`, questions[index]!])),
    },
  };
}

const digests = (files: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((name) => [name, sha256(files[name]!)]),
  );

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
 * La forme qu'un lieu doit avoir pour être jugé : absolu, normalisé (ni composant vide, ni `.`, ni `..`), sans `/`
 * final, et autre que la racine. Une seule orthographe par lieu : un `/` final ne nomme pas un autre répertoire, mais le
 * nom d'un reçu est `join(racine, nom)` et Step compare `dirname` du reçu à la racine de l'autorité, octet pour octet
 * (`readStepAdmission`) ; un `.` ou un `..` se résolvent dans le noyau après les liens qui les précèdent, quand
 * `normalize` les efface avant (journal, §172, décision 5).
 */
const judgeable = (path: string) => isAbsolute(path) && normalize(path) === path && !path.endsWith(sep);

/**
 * Le plancher du répertoire d'autorité, un seul pour ses écrivains et pour son lecteur (journal, §172, décision 5). Le
 * candidat de l'hôte doit être `judgeable` et être son propre lieu réel (`realPlace`) : un lien, une variante de casse,
 * un `.`, un `..` ou un `//` sont refusés avant tout regard sur le répertoire. Ce lieu doit être à part du checkout du
 * lanceur et du worktree que l'acte juge, quand il y en a un, jugé par identité (`apartByIdentity`) : ni dedans, ni le
 * même, ni l'un de leurs ancêtres, sous quelque orthographe que le système rende l'un ou l'autre (un lien de firmware de
 * macOS en donne deux à un même répertoire). Rien n'est créé avant ce jugement. `create` (les écrivains) crée ensuite
 * les noms qui manquent, un par un, 0700, depuis l'ancêtre résolu, sans en adopter un qui existerait déjà ; chaque nom
 * créé doit être un répertoire, pas un lien, et garder jusqu'au bout l'identité lue juste après sa création ; le lieu
 * créé est alors jugé de nouveau, entier, par le même juge ; refusé après la création, l'écrivain retire ce qu'il a
 * créé et nomme ce qu'il laisse (`removeCreated`). Sans `create` (le lecteur, qui ne crée rien), un répertoire
 * absent rend `undefined`. Le lieu doit enfin être un répertoire du propriétaire effectif, privé. Tout autre écart :
 * `ADMIT_AUTHORITY_UNSAFE`. Rend le lieu réel, seul chemin que les écrivains et le lecteur passent ensuite au système,
 * et l'identité effective à laquelle il a été comparé, lue une fois.
 *
 * Limite acceptée : entre le jugement et le dernier `mkdir`, un ancêtre déjà jugé pourrait être remplacé. Seul
 * l'utilisateur de l'hôte peut écrire ces ancêtres (une session srt n'écrit pas hors de son worktree et de ses dossiers
 * temporaires, et ni l'un ni l'autre n'est un ancêtre de l'autorité) ; celui qui le ferait est celui que l'autorité
 * sert. Le second jugement, après la création, ferme la fenêtre pour tout ce qui est créé.
 */
function authorityFloor(
  host: AdmissionHost,
  worktree: string | undefined,
  create: boolean,
): { readonly root: string; readonly uid: number | undefined } | undefined {
  let judged: ReturnType<typeof realPlace> | undefined;
  let others: string[] = [];
  try {
    const candidate = host.authority();
    if (judgeable(candidate) && (worktree === undefined || judgeable(worktree))) {
      const place = realPlace(candidate);
      others = [launcherCheckout(host.launcherRoot), ...(worktree === undefined ? [] : [worktree])];
      if (join(place.present, ...place.missing) === candidate && apartByIdentity(candidate, others))
        judged = place;
    }
  } catch {
    // Pas de lieu réel (autorité illisible, checkout ou worktree introuvable, lien qui ne mène nulle part) : il n'est pas une autorité.
  }
  if (judged === undefined) return refuse('ADMIT_AUTHORITY_UNSAFE');
  const root = join(judged.present, ...judged.missing);
  if (judged.missing.length > 0 && !create) return undefined;
  const uid = host.uid();
  let found: Stats | undefined;
  // Chaque nom créé, avec l'identité de ce qui s'y trouve juste après sa création, répertoire ou non.
  const created: (readonly [string, string])[] = [];
  try {
    let made = judged.present;
    for (const name of judged.missing) {
      made = join(made, name);
      mkdirSync(made, { mode: 0o700 });
      const seen = lstatSync(made, { bigint: true });
      created.push([made, identityIn(seen)]);
      // Rien n'est créé au travers d'un nom qui n'est plus un répertoire.
      if (!seen.isDirectory()) throw new Error('ADMIT_AUTHORITY_UNSAFE');
    }
    if (
      created.every(([path, identity]) => identityOf(path) === identity) &&
      realpathSync.native(root) === root &&
      apartByIdentity(root, others)
    )
      found = lstatSync(root);
  } catch {
    // Un nom qui ne peut pas être créé, ou qu'un autre a pris ou remplacé entre-temps : il n'est pas une autorité.
  }
  // Sans identité effective, aucun propriétaire ne peut être comparé : `found.uid === uid` refuse.
  if (found?.isDirectory() && found.uid === uid && (found.mode & 0o077) === 0) return { root, uid };
  throw new AdmissionRefusal('ADMIT_AUTHORITY_UNSAFE', removeCreated(created));
}

/**
 * Ce qu'un écrivain refusé laisse du répertoire d'autorité : rien qu'il ait créé, sauf ce qui n'est plus à lui. Du plus
 * profond au moins profond, chaque nom créé est retiré (`rmdirSync`, jamais récursif : un répertoire qui n'est pas vide
 * reste) s'il garde l'identité (`dev`, `ino`) lue juste après sa création ; un nom absent n'est rien à retirer. Rend les
 * noms laissés : celui dont l'identité a changé, celui que `rmdir` n'a pas pu retirer (un lien, ou un fichier, qui
 * avait pris le nom dès sa création ; un répertoire qui n'est pas vide), et par là chacun de ses ancêtres créés. Ne lève jamais : le refus reste celui de
 * l'appelant. Limite acceptée : entre `lstat` et `rmdir`, le nom pourrait être remplacé par un répertoire vide ; seul
 * l'utilisateur de l'hôte écrit ces ancêtres (`authorityFloor`), et `rmdir` n'emporte rien qu'un répertoire vide.
 */
function removeCreated(created: readonly (readonly [string, string])[]): string[] {
  const left: string[] = [];
  for (const [path, identity] of [...created].reverse()) {
    try {
      if (identityIn(lstatSync(path, { bigint: true })) === identity) {
        rmdirSync(path);
        continue;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
    }
    left.push(path);
  }
  return left;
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
 * d'autorité : la seule lecture d'une approbation (`plan materialize`, `admit`, `admit -- proof` et les deux
 * scellements). Elle ne crée rien. L'autorité est jugée par le plancher même de ses écrivains (`authorityFloor`) : un
 * chemin relatif ou dans une autre orthographe que son lieu réel (lien, casse, `.`, `..`, `//`, `/` final), un lieu
 * dans le checkout du lanceur ou dans `worktree` (le worktree que l'émission juge, quand il y en a un) ou l'un de leurs
 * ancêtres, un répertoire qui n'est pas privé ou au propriétaire effectif : `ADMIT_AUTHORITY_UNSAFE`. Il lit au lieu
 * réel que le plancher rend, jamais au chemin de l'hôte.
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
    text = readPrivateText(approvalPath(root, approval_sha256), uid!, 'ADMIT_APPROVAL_INVALID');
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
 * Une approbation version 1, même portée par un reçu déjà scellé, n'entre dans aucun reçu nouveau. L'autorité est lue
 * hors du `worktree` que le reçu admettra, au plancher même où il sera écrit.
 */
function requireRecordedApproval(approval: PlanApprovalReceipt, host: AdmissionHost, worktree: string): void {
  if (approval.version !== 2) refuse('ADMIT_APPROVAL_VERSION_REFUSED');
  const recorded = readPlanApproval(approval.approval_sha256, host, worktree);
  if (JSON.stringify(recorded) !== JSON.stringify(approval)) refuse('ADMIT_APPROVAL_MISMATCH');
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
  derivedSpecimens({ step, launcher: launcherFiles(host.readLauncher, step) }, host);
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

/**
 * `place` est dans le worktree `root`, jugé par identité (`within`) ; un lieu que le système ne lit pas y est tenu :
 * l'appelant refuse. Une chaîne ne dit pas où est un lieu (un lien de firmware de macOS donne deux chemins réels au même
 * répertoire, journal §172, décision 5).
 */
function insideOrUnreadable(place: string, root: string): boolean {
  try {
    return within(place, root);
  } catch {
    return true;
  }
}

/**
 * Valide la description de cible de livraison : chemin absolu, fichier ordinaire hors du worktree, UTF-8 et JSON
 * valides, accepté par le schéma (seul le fichier commité du lanceur peut déclarer une porte), et chaque contrôle
 * d'étape exigé par la cible existe dans le fichier de l'étape.
 */
function verifiedTarget(
  targetPath: string,
  worktreeRoot: string,
  step: StepFile,
  host: AdmissionHost,
): AdmittedTarget {
  if (!isAbsolute(targetPath)) return refuse('ADMIT_TARGET_INVALID');
  let realTarget: string;
  try {
    realTarget = realpathSync.native(targetPath);
  } catch {
    return refuse('ADMIT_TARGET_INVALID');
  }
  if (insideOrUnreadable(realTarget, worktreeRoot)) {
    return refuse('ADMIT_TARGET_INSIDE_WORKTREE');
  }
  let read: { bytes: Buffer; raw: unknown } | undefined;
  try {
    const bytes = readFileSync(realTarget);
    read = { bytes, raw: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    // Unreadable, non-UTF-8, or non-JSON target file.
  }
  if (!read) return refuse('ADMIT_TARGET_INVALID');
  const { bytes, raw } = read;
  const launcher = host.launcherTarget?.();
  const isLauncherTarget =
    launcher !== undefined && realTarget === launcher.path && bytes.equals(launcher.bytes);
  const parsed = isLauncherTarget
    ? parseLauncherTargetForAdmission(raw)
    : (() => {
        const hostParsed = parseDeliveryTarget(raw);
        if (!hostParsed.ok) return hostParsed;
        return {
          ok: true as const,
          target: {
            repository: hostParsed.target.repository,
            destination: hostParsed.target.destination,
            checks: hostParsed.target.requires.step.checks,
          },
        };
      })();
  if (!parsed.ok) return refuse('ADMIT_TARGET_INVALID');
  const { repository, destination, checks } = parsed.target;
  if (checks !== 'none') {
    const available = new Set(step.checks.map((check) => check.name));
    if (!checks.every((name) => available.has(name))) return refuse('ADMIT_TARGET_CHECKS_MISSING');
  }
  return {
    path: realTarget,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    repository,
    destination,
  };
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
): { subject: StepAdmissionSubject; specimens: Specimens; target: AdmittedTarget } {
  const { plan } = request;
  // Le lieu du worktree se juge avant celui de l'autorité : un chemin relatif ou non normalisé n'en a pas.
  if (!judgeable(request.worktree)) refuse('ADMIT_WORKTREE_INVALID');
  // Rien n'est attesté ni dérivé sans l'approbation que l'opérateur a tapée, lue dans l'autorité (journal, §172), hors
  // du worktree demandé ; un worktree qui n'est pas la racine canonique d'un worktree lié est refusé plus bas.
  requireRecordedApproval(plan.approval, host, request.worktree);
  const name = plan.manifest.step;
  // Le nom entre dans le nom du reçu : seul un nom que Step accepte, celui du dossier, y entre.
  if (!isStepName(name) || !isAbsolute(request.folder) || basename(request.folder) !== name)
    refuse('ADMIT_FOLDER_INVALID');
  const { step, inputs } = folderInputs(request.folder);
  if (!sameFileDigests(plan.manifest.files_sha256, digests(inputs))) refuse('ADMIT_INPUTS_MISMATCH');
  const { root, tree } = cleanWorktree(request.worktree, host);
  // Un lanceur sous le worktree serait écrit par la session même qu'il lance : son empreinte n'atteste rien.
  if (insideOrUnreadable(host.launcherRoot, root)) refuse('ADMIT_LAUNCHER_INSIDE_WORKTREE');
  const target = verifiedTarget(request.target, root, step, host);
  let launcher: Record<string, string> | undefined;
  try {
    launcher = launcherFiles(host.readLauncher, step);
  } catch {
    // Un fichier du lanceur manque : Step refuserait aussi.
  }
  if (!launcher) return refuse('ADMIT_LAUNCHER_UNREADABLE');
  const subject: StepAdmissionSubject = {
    name,
    worktree: root,
    approval_sha256: plan.approval.approval_sha256,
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
  return { subject, specimens: derivedSpecimens(subject, host), target };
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
export function issueStepAdmission(
  request: AdmissionRequest,
  host: AdmissionHost = productionAdmissionHost(),
): IssuedAdmission {
  let declared: Specimens | undefined;
  try {
    declared = parseSpecimens(request.specimens);
  } catch {
    // Absente ou sans la forme du reçu : aucune preuve de spécimens.
  }
  if (!declared) return refuse('ADMIT_SPECIMENS_REQUIRED');
  const { plan } = request;
  const { subject, specimens, target } = verifiedStep(request, host);
  if (!agrees(declared, specimens)) refuse('ADMIT_SPECIMENS_DISAGREE');
  const { name, worktree: root, tree, inputs, launcher } = subject;
  let receipt: StepAdmissionAuthority | undefined;
  try {
    receipt = seal({
      step: name,
      worktree: { root, commit: tree.commit, tree: tree.tree, clean: tree.clean },
      manifest: plan.manifest,
      approval: plan.approval,
      inputs_sha256: digests(inputs),
      launcher_sha256: sha256(JSON.stringify(digests(launcher))),
      define: plan.define,
      plan: plan.plan,
      specimens,
      target,
    });
    // Le jugement même de Step, avant toute écriture : un reçu qu'il refuserait n'est pas émis.
    requireStepAdmission(receipt, subject);
  } catch {
    receipt = undefined;
  }
  if (!receipt) return refuse('ADMIT_EVIDENCE_MISMATCH');
  const path = join(privateAuthority(host, root), `${name}-${receipt.approved_sha256}.json`);
  writeNew(path, `${JSON.stringify(receipt)}\n`);
  return { path, approved_sha256: receipt.approved_sha256 };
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
    launcher_sha256: sha256(JSON.stringify(digests(read.launcher))),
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
    raw = readStepAdmission(receiptPath, worktree, authority!.root);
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
      places: { root: env.ARCHITECT_OS_RUNTIME_ROOT!, home: userInfo().homedir },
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
  if (!sameFileDigests(digests(derivedFiles), digests(inputs))) refuse('ADMIT_INPUTS_MISMATCH');

  let launcher: Record<string, string> | undefined;
  try {
    launcher = launcherFiles(host.readLauncher, step);
  } catch {
    // Un fichier du lanceur manque : Step refuserait aussi.
  }
  if (!launcher) return refuse('ADMIT_LAUNCHER_UNREADABLE');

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
      inputs_sha256: digests(inputs),
      launcher_sha256: sha256(JSON.stringify(digests(launcher))),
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
