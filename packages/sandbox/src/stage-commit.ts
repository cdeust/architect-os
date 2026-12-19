// Les portes de la boucle (playbook AI SDLC d'Anthropic, p. 7-8 et 11-21 ; journal §333) : chaque étape commite son
// artefact, une personne l'accepte, et cette acceptation lance l'étape suivante. Le fil est la chaîne des commits de la
// branche de travail `step/<série>` : `steps/<série>/intent.md`, puis `spec.md`, puis `plan.md`, chacun dans son
// propre commit, écrit par l'hôte, jamais par une session, une fois que l'opérateur a tapé son mot au terminal.
//
// L'auteur d'un commit ne prouve rien : quiconque écrit dans le worktree écrit un commit sous l'identité de l'hôte. Ce
// qui fait d'un commit une porte est son reçu (`StageReceipt`), que l'émetteur de l'hôte enregistre dans le répertoire
// d'autorité, sous le nom du commit, au moment où l'opérateur accepte : la série, la porte, l'empreinte du document et
// le commit. Chaque commit qui porte le sujet d'une porte doit avoir le sien, qui dit la même chose que lui.
//
// Ce module tient les règles : le commit d'une porte (`commitStage`) et la lecture de la chaîne (`stageChain`), que
// l'admission et Step appliquent. Le port `StageRepository` est ce qu'elles demandent à git ; ses deux adaptateurs,
// `gitStageRepository` (stage-repository.ts) et `InMemoryStageRepository` (in-memory-stage-repository.ts), jouent un
// même contrat (stage-commit.feature). Le port `StageReceipts` est ce qu'elles demandent à l'autorité : l'émetteur
// l'écrit (`hostStageAuthority`, stage-issuer.ts), l'admission et Step le lisent (stage-receipts.ts), et
// `InMemoryStageReceipts` le tient pour les scénarios.
import { createHash } from 'node:crypto';
import { STAGES, type Stage, type StageReceipt } from '@architect-os/contracts';
import { findCredentialInBytes } from './credential-shapes.js';
import type { PassCommitRequest, PassHead } from './pass-commit.js';

export { STAGES, type Stage, type StageReceipt };

/** The file each gate commits in `steps/<name>/`, in the order of the gates. */
export const STAGE_FILES: readonly string[] = STAGES.map((stage) => `${stage}.md`);

/** Do `names` hold the three files of the gates, and nothing else? */
export function onlyStageFiles(names: readonly string[]): boolean {
  return names.length === STAGE_FILES.length && STAGE_FILES.every((file) => names.includes(file));
}

/** Un commit de l'histoire de premier parent : ses parents, son sujet et son corps. */
export interface StageCommitInfo {
  readonly commit: string;
  readonly parents: readonly string[];
  readonly subject: string;
  /** Le corps du message, sans le saut de ligne final. */
  readonly body: string;
}

/** Un chemin qu'un commit ajoute, change ou retire depuis son premier parent : son mode nouveau et son statut. */
export interface StageChange {
  readonly path: string;
  readonly mode: string;
  readonly status: string;
}

/** Une entrée d'un arbre : son mode, tel que git l'écrit, et les octets de son blob. */
export interface StageEntry {
  readonly mode: string;
  readonly bytes: Uint8Array;
}

/** Ce que les portes demandent au dépôt du worktree de la cible. */
export interface StageRepository {
  /** La branche que `HEAD` nomme et son commit. */
  head(): PassHead;
  /** L'arbre du worktree est-il celui de `HEAD`, sans fichier non suivi ? */
  clean(): boolean;
  /**
   * Les commits de l'histoire de premier parent de `commit` dont le message porte un des `texts` sur une de ses lignes,
   * quel qu'en soit l'auteur, du plus récent au plus ancien ; aucun quand `texts` est vide.
   */
  commitsNaming(commit: string, texts: readonly string[]): StageCommitInfo[];
  /** Les chemins que `commit` change depuis son premier parent. */
  changes(commit: string): StageChange[];
  /** L'entrée de `path` dans l'arbre de `commit`, ou `undefined`. */
  read(commit: string, path: string): StageEntry | undefined;
  /** L'arbre de `commit` où `path` devient un fichier ordinaire qui porte `bytes`. */
  treeWith(commit: string, path: string, bytes: Uint8Array): string;
  /** Écrit le commit sous l'identité fixe de l'hôte, sans signature ; rend son empreinte. */
  writeCommit(request: PassCommitRequest): string;
  /** Avance `branch` de `expected` à `commit` d'un seul geste ; faux si elle n'est pas à `expected`. */
  advance(branch: string, expected: string, commit: string): boolean;
  /** L'index et les fichiers du worktree passent de l'arbre de `from` à celui de `to`. */
  checkout(from: string, to: string): void;
}

/** Ce que les portes demandent au répertoire d'autorité de l'hôte : le reçu d'un commit. */
export interface StageReceipts {
  /**
   * Le reçu que l'émetteur a enregistré pour `commit`, ou `undefined` s'il n'y en a aucun ; lève `StageRefusal`
   * (`STAGE_RECEIPT_UNREADABLE`) pour un reçu ou une autorité qu'il ne lit pas.
   */
  read(commit: string): StageReceipt | undefined;
}

/** Ce qu'une porte demande à l'émetteur : lire les reçus, et enregistrer celui d'une acceptation tapée au terminal. */
export interface StageAuthority extends StageReceipts {
  /** Enregistre `receipt`, jamais par-dessus un autre ; le même reçu déjà là est le sien. */
  record(receipt: StageReceipt): void;
}

/** La branche de travail que les portes lisent : son dépôt et les reçus de l'autorité. */
export interface StageBranch {
  readonly repository: StageRepository;
  readonly receipts: StageReceipts;
}

/** La branche de travail où l'hôte commite une porte : son dépôt et l'émetteur des reçus. */
export interface StageGate extends StageBranch {
  readonly receipts: StageAuthority;
}

/** Les refus des portes ; le message est le code, suivi de la porte qu'il nomme. */
export type StageRefusalCode =
  | 'STAGE_DETACHED_HEAD'
  | 'STAGE_BRANCH_REFUSED'
  | 'STAGE_TREE_DIRTY'
  | 'STAGE_ORDER'
  | 'STAGE_PATH_TAKEN'
  | 'STAGE_ALREADY_COMMITTED'
  | 'STAGE_CREDENTIAL'
  | 'STAGE_BRANCH_MOVED'
  | 'STAGE_CHAIN_REPEATED'
  | 'STAGE_CHAIN_MALFORMED'
  | 'STAGE_CHAIN_MISSING'
  | 'STAGE_CHAIN_CHANGED'
  | 'STAGE_DOCUMENT_MISMATCH'
  | 'STAGE_WORKTREE_ROOT_REQUIRED'
  | 'STAGE_RECEIPT_MISSING'
  | 'STAGE_RECEIPT_REPLAYED'
  | 'STAGE_RECEIPT_ORDER'
  | 'STAGE_RECEIPT_MISMATCH'
  | 'STAGE_RECEIPT_UNREADABLE'
  | 'STAGE_RECEIPT_UNWRITTEN';

export class StageRefusal extends Error {
  constructor(
    readonly code: StageRefusalCode,
    stage?: Stage,
  ) {
    super(stage === undefined ? code : `${code}: ${stage}`);
  }
}

/** Le sujet fixe du commit d'une porte : il nomme l'acte et l'étape. */
export function stageSubject(stage: Stage, series: string): string {
  const act = { intent: 'Accept the intent', spec: 'Accept the specification', plan: 'Approve the plan' }[
    stage
  ];
  return `${act} of the step ${series}`;
}

/** Le corps du commit d'une porte : l'empreinte du document qu'il ajoute. */
export function stageBody(stage: Stage, digest: string): string {
  return `${stage}.md sha256 ${digest}`;
}

/** Le chemin du document d'une porte, dans le dossier de l'étape. */
export function stagePath(series: string, stage: Stage): string {
  return `steps/${series}/${stage}.md`;
}

export const bytesDigest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Le commit d'une porte et l'empreinte du document qu'il a ajouté. */
export interface StageMark {
  readonly commit: string;
  readonly sha256: string;
}
export type StageMarks = Partial<Record<Stage, StageMark>>;

/** Un commit de porte bien formé : un parent, un seul chemin ajouté, ordinaire, que son corps nomme par son empreinte. */
function wellFormed(
  repository: StageRepository,
  info: StageCommitInfo,
  path: string,
  stage: Stage,
): StageMark {
  const changes = repository.changes(info.commit);
  const only = changes[0]!;
  if (
    info.parents.length !== 1 ||
    changes.length !== 1 ||
    only.path !== path ||
    only.status !== 'A' ||
    only.mode !== '100644'
  )
    throw new StageRefusal('STAGE_CHAIN_MALFORMED', stage);
  // Le seul chemin ajouté, ordinaire, est celui de la porte : son entrée est dans l'arbre du commit.
  const digest = bytesDigest(repository.read(info.commit, path)!.bytes);
  if (info.body !== stageBody(stage, digest)) throw new StageRefusal('STAGE_CHAIN_MALFORMED', stage);
  return { commit: info.commit, sha256: digest };
}

/**
 * Le reçu du commit d'une porte : présent, et disant ce que dit le commit. Un reçu d'un autre commit ou d'une autre série
 * (rejoué) : `STAGE_RECEIPT_REPLAYED` ; d'une autre porte (dans le désordre) : `STAGE_RECEIPT_ORDER` ; d'un autre
 * document : `STAGE_RECEIPT_MISMATCH`.
 */
function requireReceipt(receipts: StageReceipts, series: string, stage: Stage, mark: StageMark): void {
  const receipt = receipts.read(mark.commit);
  if (receipt === undefined) throw new StageRefusal('STAGE_RECEIPT_MISSING', stage);
  if (receipt.commit !== mark.commit || receipt.series !== series)
    throw new StageRefusal('STAGE_RECEIPT_REPLAYED', stage);
  if (receipt.stage !== stage) throw new StageRefusal('STAGE_RECEIPT_ORDER', stage);
  if (receipt.sha256 !== mark.sha256) throw new StageRefusal('STAGE_RECEIPT_MISMATCH', stage);
}

/**
 * Les commits de porte de la série dans l'histoire de `commit`, reconnus à leur sujet, quel qu'en soit l'auteur : au
 * plus un par porte, chacun bien formé, et ceux qui sont là forment le début de l'ordre des portes, du plus ancien au
 * plus récent. Chacun a son reçu (`requireReceipt`).
 */
export function stageMarks(branch: StageBranch, commit: string, series: string): StageMarks {
  const { repository } = branch;
  // Les sujets des portes de la série trouvent leurs commits ; un sujet sur une autre ligne du message n'en fait pas un.
  const subjects = STAGES.map((stage) => stageSubject(stage, series));
  const found = repository.commitsNaming(commit, subjects).flatMap((info) => {
    const stage = STAGES.find((each) => info.subject === stageSubject(each, series));
    return stage === undefined ? [] : [{ stage, info }];
  });
  // Du plus ancien au plus récent : chaque porte une fois, et dans l'ordre des portes.
  const order = found.reverse();
  for (const { stage } of order)
    if (order.filter((each) => each.stage === stage).length > 1)
      throw new StageRefusal('STAGE_CHAIN_REPEATED', stage);
  if (!order.every(({ stage }, at) => stage === STAGES[at])) throw new StageRefusal('STAGE_ORDER');
  const marks: StageMarks = Object.fromEntries(
    order.map(({ stage, info }) => [stage, wellFormed(repository, info, stagePath(series, stage), stage)]),
  );
  for (const { stage } of order) requireReceipt(branch.receipts, series, stage, marks[stage]!);
  return marks;
}

/**
 * La chaîne entière de la série : les trois portes, dans l'ordre, et le document de chacune inchangé à `commit`. Ce que
 * l'admission exige avant de sceller un reçu, et ce que Step relit avant toute session.
 */
export function stageChain(branch: StageBranch, commit: string, series: string): Record<Stage, StageMark> {
  const marks = stageMarks(branch, commit, series);
  for (const stage of STAGES) {
    const mark = marks[stage];
    if (mark === undefined) throw new StageRefusal('STAGE_CHAIN_MISSING', stage);
    const now = branch.repository.read(commit, stagePath(series, stage));
    if (now?.mode !== '100644' || bytesDigest(now.bytes) !== mark.sha256)
      throw new StageRefusal('STAGE_CHAIN_CHANGED', stage);
  }
  return marks as Record<Stage, StageMark>;
}

/** Ce que l'hôte commite à une porte. */
export interface StageToCommit {
  readonly series: string;
  readonly stage: Stage;
  /** Les octets exacts que l'opérateur a lus et acceptés. */
  readonly bytes: Uint8Array;
  readonly seconds: number;
}

/** La branche, propre, en tête du worktree : celle de la série. */
function admitHead(repository: StageRepository, series: string): PassHead {
  const head = repository.head();
  if (head.branch === undefined) throw new StageRefusal('STAGE_DETACHED_HEAD');
  if (head.branch !== `step/${series}`) throw new StageRefusal('STAGE_BRANCH_REFUSED');
  if (!repository.clean()) throw new StageRefusal('STAGE_TREE_DIRTY');
  return head;
}

/**
 * Le commit d'une porte, sur `step/<série>`, au-dessus de `HEAD`, la porte précédente déjà commitée avec son reçu. Le
 * reçu est enregistré entre l'écriture du commit et l'avance de la branche : la branche ne porte jamais une porte sans
 * reçu, et un commit sans reçu n'est jamais celui de l'hôte. La même porte déjà commitée avec les mêmes octets rend son
 * commit (une reprise) ; avec d'autres, elle est refusée. Le worktree garde le document et reste propre.
 */
export function commitStage(gate: StageGate, request: StageToCommit): string {
  const { repository } = gate;
  const { series, stage, bytes } = request;
  const head = admitHead(repository, series);
  const marks = stageMarks(gate, head.commit, series);
  const digest = bytesDigest(bytes);
  const own = marks[stage];
  if (own !== undefined) {
    if (own.sha256 !== digest) throw new StageRefusal('STAGE_ALREADY_COMMITTED', stage);
    return own.commit;
  }
  if (STAGES.slice(0, STAGES.indexOf(stage)).some((prior) => marks[prior] === undefined))
    throw new StageRefusal('STAGE_ORDER', stage);
  const path = stagePath(series, stage);
  if (repository.read(head.commit, path) !== undefined) throw new StageRefusal('STAGE_PATH_TAKEN', stage);
  if (findCredentialInBytes(bytes) !== undefined) throw new StageRefusal('STAGE_CREDENTIAL', stage);
  const commit = repository.writeCommit({
    tree: repository.treeWith(head.commit, path, bytes),
    parent: head.commit,
    subject: stageSubject(stage, series),
    body: stageBody(stage, digest),
    seconds: request.seconds,
  });
  gate.receipts.record({ version: 1, series, stage, sha256: digest, commit });
  if (!repository.advance(`step/${series}`, head.commit, commit))
    throw new StageRefusal('STAGE_BRANCH_MOVED', stage);
  repository.checkout(head.commit, commit);
  return commit;
}
