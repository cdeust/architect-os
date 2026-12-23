// Un commit par passe (docs/design/orchestration-fable-5-2.md, §14, « Un commit par passe ») : à la fin de chaque passe
// de `npm run step`, l'hôte, et jamais la session de construction, commite le travail de la passe et son dossier
// `steps/<nom>/` sur la branche de travail que le worktree a en tête. La passe suivante part de ce commit : son empreinte
// est propre, et elle se rejoue depuis le dépôt seul. La construction ne peut écrire ni `.git` ni `steps/` : sous srt,
// le `denyWrite` du profil `builder` ; dans la VM SBX, la liste réservée de l'invité, montée en lecture seule par bwrap
// (`sbx/codex-guest.py`). Ce module ne s'en remet pas à elles : un dossier d'une passe précédente réécrit est refusé
// ici, un pointeur `.git` réécrit par la résolution du worktree.
//
// Ce module tient les règles et les deux cas d'emploi ; le port `PassRepository` est ce qu'ils demandent à git. Ses deux
// adaptateurs : `gitPassRepository` (pass-repository.ts), par les aides de git fermé de ce paquet, et
// `InMemoryPassRepository` (in-memory-pass-repository.ts). Un même contrat les joue (pass-repository.feature).
//
// Aucune forme de secret n'entre dans un commit de passe (journal, §216) : avant d'écrire le commit, l'hôte lit de son
// magasin d'objets chaque blob que l'arbre de la passe ajoute ou change, et refuse la passe, par le nom du fichier et
// de la forme, jamais par la valeur. Les formes sont celles de `.github/claude-review/credential-shapes.json`, lues par
// `credential-shapes.ts` : la liste n'a pas de seconde copie.
import { REPOSITORY_FILE_MAX_BYTES } from '@architect-os/contracts';
import { findCredentialInBytes, findWrittenCredential } from './credential-shapes.js';
import { quoted } from './quoted.js';
import { sha256 } from './step-record.js';
import type { TreeFingerprint } from './tree-fingerprint.js';

/** Ce que le worktree a en tête : la branche que `HEAD` nomme (aucune s'il est détaché) et son commit. */
export interface PassHead {
  readonly branch: string | undefined;
  readonly commit: string;
}

/** Un commit à écrire : un arbre, son unique parent, le message, et sa date en secondes depuis l'époque. */
export interface PassCommitRequest {
  readonly tree: string;
  readonly parent: string;
  readonly subject: string;
  readonly body: string;
  readonly seconds: number;
}

/**
 * Un chemin qu'un arbre ajoute ou change : la taille de son blob, et ses octets quand on les demande. Un lien est le
 * texte de sa cible, jamais ce qu'elle désigne : rien n'est lu du disque.
 */
export interface PassBlob {
  readonly path: string;
  /** Le mode de l'entrée dans l'arbre, tel que git l'écrit : `100644` un fichier, `100755` exécutable, `120000` un lien. */
  readonly mode: string;
  readonly size: number;
  read(): Uint8Array;
}

/** Ce que le commit d'une passe demande au dépôt du worktree. */
export interface PassRepository {
  /** La branche que `HEAD` nomme et le commit où elle est. */
  head(): PassHead;
  /** Paths differing between a commit or tree and the final tree, in Git order. */
  changedPaths(commitOrTree: string, tree: string): string[];
  /** Les blobs des chemins que l'arbre `tree` ajoute ou change depuis le commit `commit` ; aucun chemin retiré. */
  blobs(commit: string, tree: string): PassBlob[];
  /** Écrit le commit, sous l'identité fixe de l'hôte (`PASS_IDENTITY`), sans signature ; rend son empreinte. */
  writeCommit(request: PassCommitRequest): string;
  /** Avance `branch` de `expected` à `commit` d'un seul geste ; faux, et la branche laissée, si elle n'est pas à `expected`. */
  advance(branch: string, expected: string, commit: string): boolean;
  /** L'index du worktree devient l'arbre de `commit` ; le répertoire de travail n'est pas touché. */
  settleIndex(commit: string): void;
  /** Les fichiers dont une règle écarte un chemin non suivi du worktree, tels que git les nomme. */
  ignoringFiles(): string[];
  /** L'arbre du commit `commit` a-t-il le chemin `path` ? */
  holds(commit: string, path: string): boolean;
  /** Le commit que ce worktree garde comme travail de la passe en pause `pass` ; absent s'il n'en garde pas. */
  pausedWork(pass: string): string | undefined;
  /** Garde `commit` comme ce travail, hors de toute branche, ou n'en garde plus. */
  keepPausedWork(pass: string, commit: string | undefined): void;
  /**
   * Le répertoire de travail, qui a le contenu du commit `from`, prend celui du commit `to`. L'index du worktree n'est
   * pas touché, ni un fichier qu'une règle écarte. Échoue sans rien changer si un fichier à remplacer n'a pas le contenu
   * de `from`.
   */
  moveWork(from: string, to: string): void;
}

/** L'identité fixe de chaque commit de passe : celle de l'hôte, jamais celle d'une session ni du poste. */
export const PASS_IDENTITY = { name: 'architect-os host', email: 'host@architect-os.invalid' } as const;

/** Les refus du commit d'une passe ; le code est la ligne que l'étape écrit. */
export type PassRefusalCode =
  | 'PASS_DETACHED_HEAD'
  | 'PASS_BRANCH_REFUSED'
  | 'PASS_START_DIRTY'
  | 'PASS_BRANCH_MOVED'
  | 'PASS_CHECKED_TREE_CHANGED'
  | 'PASS_WORK_CHANGED'
  | 'PASS_PROOF_WRITE_REFUSED'
  | 'PASS_OUTSIDE_CHANGE'
  | 'PASS_UNRECORDED_IGNORE'
  | 'PASS_CREDENTIAL'
  | 'PASS_UNSCANNED_FILE'
  | 'PASS_PUBLISHED_MISMATCH';

export class PassRefusal extends Error {
  /** Le message est le code, suivi de `detail` quand le refus nomme un fichier : `<code>: <detail>`. */
  constructor(
    readonly code: PassRefusalCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}

/**
 * Refuse la passe dont un chemin ajouté ou changé porte une forme de secret, dans son nom ou dans ses octets. Le refus
 * nomme la forme, et le fichier tel que `quoted` l'écrit (une session a choisi son nom : aucun saut de ligne ni
 * caractère de format n'atteint la sortie) ; un nom qui porte lui-même la forme n'est pas écrit.
 */
/**
 * Lit une fois chaque blob que la passe ajoute ou change : refusé si son chemin ou ses octets portent une forme de
 * secret, s'il dépasse ce qu'un dépôt tient dans un fichier (GitHub en refuserait la livraison), ou si c'est un fichier publié dont les octets ne sont pas ceux que
 * l'hôte a publiés (journal, §282 : les documents que l'approbation lie, et tout le dossier, entrent tels quels dans le
 * commit). Un fichier publié qu'aucun blob ne porte est refusé de même.
 */
function refuseBlobs(blobs: readonly PassBlob[], published: ReadonlyMap<string, string>): void {
  let compared = 0;
  for (const blob of blobs) {
    const named = findWrittenCredential(blob.path);
    if (named !== undefined)
      throw new PassRefusal('PASS_CREDENTIAL', `un chemin de la passe porte la forme ${named}`);
    const file = quoted(blob.path);
    if (blob.size > REPOSITORY_FILE_MAX_BYTES)
      throw new PassRefusal('PASS_UNSCANNED_FILE', `${file} dépasse ${REPOSITORY_FILE_MAX_BYTES} octets`);
    const bytes = blob.read();
    const shape = findCredentialInBytes(bytes);
    if (shape !== undefined) throw new PassRefusal('PASS_CREDENTIAL', `${file} contient la forme ${shape}`);
    const text = published.get(blob.path);
    if (text === undefined) continue;
    // L'hôte publie des fichiers ordinaires : un lien dont la cible aurait les octets publiés n'en est pas un.
    if (blob.mode !== '100644')
      throw new PassRefusal('PASS_PUBLISHED_MISMATCH', `${file} n'est pas un fichier ordinaire`);
    if (!Buffer.from(text).equals(bytes))
      throw new PassRefusal('PASS_PUBLISHED_MISMATCH', `${file} n'a pas les octets publiés`);
    compared++;
  }
  if (compared !== published.size) throw new PassRefusal('PASS_PUBLISHED_MISMATCH');
}

// L'expression est construite dans une fonction : un littéral au niveau du module ferait rejouer toute la suite pour
// chacun de ses mutants (Stryker).
function workBranch(): RegExp {
  return /^step\/[a-z][a-z0-9-]{0,31}$/;
}

/**
 * Le nom d'une branche de travail : `step/<série>`, la série suivant l'expression d'un nom d'étape. Une liste
 * d'admission, et non une liste de refus : aucune branche de livraison (`main`, `feat/gate-1a`), d'essai
 * (`sentinel/…`) ni de travail à la main (`feat/…`) ne la passe, ni rien qu'une option ou une référence ambiguë
 * (`heads/main`, `origin/main`) pourrait lire autrement.
 */
export function isWorkBranch(name: string): boolean {
  return workBranch().test(name);
}

/**
 * Une règle d'exclusion que le commit de départ n'enregistre pas écarte-t-elle un chemin non suivi ? Une règle d'un
 * fichier que ce commit n'a pas (un `.gitignore` nouveau, même écarté par lui-même, `info/exclude`, un `excludesFile`),
 * ou d'un fichier que la passe a changé, cacherait au commit un fichier que les contrôles et les revues ont jugé.
 */
function unrecordedIgnore(repository: PassRepository, commit: string, changed: readonly string[]): boolean {
  return repository.ignoringFiles().some((file) => changed.includes(file) || !repository.holds(commit, file));
}

/** Le message du commit d'une passe : son sujet nomme la passe, son corps l'empreinte de son enregistrement. */
export function passMessage(name: string, record: string): { subject: string; body: string } {
  return { subject: `Record the pass ${name} of the loop`, body: `record.json sha256 ${sha256(record)}` };
}

/**
 * Avant toute session : la branche de travail que la passe avancera. Le worktree a une branche en tête, de nom admis,
 * à son commit de départ, et son arbre est celui de ce commit : un travail non commité d'avant la passe serait hors de
 * son changement, et la passe ne se rejouerait pas depuis le dépôt seul.
 */
export function admitPass(repository: PassRepository, start: TreeFingerprint): string {
  const { branch, commit } = repository.head();
  if (branch === undefined) throw new PassRefusal('PASS_DETACHED_HEAD');
  if (!isWorkBranch(branch)) throw new PassRefusal('PASS_BRANCH_REFUSED');
  if (!start.clean) throw new PassRefusal('PASS_START_DIRTY');
  if (commit !== start.commit) throw new PassRefusal('PASS_BRANCH_MOVED');
  // Ce que la passe aurait changé : rien pour un arbre propre, mais lu du dépôt plutôt que supposé.
  if (unrecordedIgnore(repository, commit, repository.changedPaths(commit, start.tree)))
    throw new PassRefusal('PASS_UNRECORDED_IGNORE');
  return branch;
}

/**
 * Met de côté le travail d'une passe en pause (`paused-pass.ts`) : `end`, l'empreinte du worktree, devient un commit que
 * ce worktree garde hors de toute branche, et le répertoire de travail revient au départ de la passe. Rend ce commit, ou
 * rien quand la passe n'a rien changé. Ce que le commit de la passe refuserait n'est pas gardé : le refus est le même,
 * et le travail reste où il est.
 */
export function setWorkAside(
  repository: PassRepository,
  pass: Pick<PassToCommit, 'name' | 'branch' | 'start' | 'end' | 'seconds'>,
): string | undefined {
  const { name, branch, start, end, seconds } = pass;
  if (repository.head().branch !== branch || end.commit !== start.commit)
    throw new PassRefusal('PASS_BRANCH_MOVED');
  const changed = repository.changedPaths(start.commit, end.tree);
  if (changed.length === 0) {
    repository.keepPausedWork(name, undefined);
    return undefined;
  }
  if (changed.some((path) => path.startsWith('steps/'))) throw new PassRefusal('PASS_OUTSIDE_CHANGE');
  if (unrecordedIgnore(repository, start.commit, changed)) throw new PassRefusal('PASS_UNRECORDED_IGNORE');
  refuseBlobs(repository.blobs(start.commit, end.tree), new Map());
  const work = repository.writeCommit({
    tree: end.tree,
    parent: start.commit,
    subject: `Keep the work of the paused pass ${name}`,
    body: 'No check and no review has judged it.',
    seconds,
  });
  repository.keepPausedWork(name, work);
  repository.moveWork(work, start.commit);
  return work;
}

/**
 * Ramène dans le répertoire de travail, qui est au départ `start` de la passe, le travail `work` mis de côté. `observe`
 * rend l'arbre du worktree : il doit être celui de `work`, au fichier près, sinon la construction reprendrait un autre
 * travail que celui qu'elle a laissé.
 */
export function bringWorkBack(
  repository: PassRepository,
  { start, work, observe }: { start: string; work: string; observe: () => string },
): void {
  repository.moveWork(start, work);
  if (repository.changedPaths(work, observe()).length > 0) throw new PassRefusal('PASS_WORK_CHANGED');
}

/** Ce que l'hôte commite à la fin d'une passe. */
export interface PassToCommit {
  /** Le nom de la passe, celui de son dossier `steps/<nom>/`. */
  readonly name: string;
  /** La branche qu'`admitPass` a rendue. */
  readonly branch: string;
  /** L'empreinte prise avant toute session, et celle prise après la publication du dossier. */
  readonly start: TreeFingerprint;
  readonly end: TreeFingerprint;
  /** Tree witnessed by the acceptance checks, before publication. */
  readonly checkedTree?: string;
  /** Les fichiers publiés sous `steps/<nom>/`, chacun avec le texte que l'hôte a écrit ; et celui de `record.json`. */
  readonly published: Readonly<Record<string, string>>;
  readonly record: string;
  /** La date du commit, en secondes : celle du départ de la passe, que l'enregistrement donne aussi. */
  readonly seconds: number;
  /** Conserve la preuve privée avant que le commit devienne accessible par la branche. */
  readonly beforeAdvance?: (commit: string) => void;
}

/**
 * Le commit d'une passe : l'arbre de son empreinte de fin, le commit de départ pour seul parent, sur la branche de
 * travail. Refusé si la branche a bougé, si ce qui change sous `steps/` n'est pas exactement le dossier publié de la
 * passe, si un fichier de ce dossier n'a pas dans l'arbre les octets que l'hôte a publiés, ou si un blob que l'arbre ajoute ou change porte une forme de secret ou dépasse la borne de sa lecture. Rend l'empreinte du commit, que l'index du worktree a désormais pour arbre.
 */
export function commitPass(repository: PassRepository, pass: PassToCommit): string {
  const { name, branch, start, end } = pass;
  // Une branche qui a bougé est refusée par l'avance, comparaison puis échange ; ici, un `HEAD` qui nomme une autre
  // branche, ou une empreinte de fin prise sur un autre commit.
  if (repository.head().branch !== branch || end.commit !== start.commit)
    throw new PassRefusal('PASS_BRANCH_MOVED');
  const folder = `steps/${name}/`;
  const all = repository.changedPaths(start.commit, end.tree);
  const changed = all.filter((path) => path.startsWith('steps/'));
  const published = new Map(Object.entries(pass.published).map(([file, text]) => [folder + file, text]));
  const expected = [...published.keys()];
  // Un chemin de `steps/` hors du dossier de la passe, ou un fichier publié qui n'entre pas dans l'arbre (qu'un fichier
  // d'exclusion écrit par la session écarterait), est hors du changement de la passe.
  if (changed.length !== expected.length || !expected.every((path) => changed.includes(path)))
    throw new PassRefusal('PASS_OUTSIDE_CHANGE');
  // Only the exact host-published files verified below may differ from the checked tree.
  if (
    pass.checkedTree !== undefined &&
    repository.changedPaths(pass.checkedTree, end.tree).some((path) => !published.has(path))
  )
    throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
  if (unrecordedIgnore(repository, start.commit, all)) throw new PassRefusal('PASS_UNRECORDED_IGNORE');
  // Le travail de la session et le dossier de la passe : tout ce que le commit apporterait à l'histoire.
  refuseBlobs(repository.blobs(start.commit, end.tree), published);
  const commit = repository.writeCommit({
    tree: end.tree,
    parent: start.commit,
    ...passMessage(name, pass.record),
    seconds: pass.seconds,
  });
  try {
    pass.beforeAdvance?.(commit);
  } catch {
    throw new PassRefusal('PASS_PROOF_WRITE_REFUSED');
  }
  if (!repository.advance(branch, start.commit, commit)) throw new PassRefusal('PASS_BRANCH_MOVED');
  repository.settleIndex(commit);
  return commit;
}
