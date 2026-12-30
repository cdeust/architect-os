// The ports of the delivery command (docs/design/orchestration-fable-5-2.md §14, « Étape 1, la commande de livraison »).
// Each method is one fact asked or one act done; none takes free text from a caller.

/** Where a run stopped. */
export type Phase =
  'préalables' | "branche d'essai" | 'porte' | 'CI' | 'contrôles' | 'accord' | 'publication';

/** What `Progress` is told: the phases a run can stop at, and the last one, which a run never stops at. */
export type Stage = Phase | 'rangement';

/** Why a run stopped: a closed list of fixed strings, never a text read from a port. */
export type Reason =
  | "dépôt imbriqué dans l'arbre"
  | 'arbre non propre'
  | 'empreinte de commit invalide'
  | "la branche distante n'est pas un ancêtre du commit"
  | "un fichier en ajout seul a changé ailleurs qu'à sa fin"
  | "nom de branche d'essai refusé"
  | "la destination n'accepte qu'une pull request"
  | "enregistrement d'étape absent"
  | "enregistrement d'étape refusé"
  | "rapport d'étape absent"
  | "rapport d'étape refusé"
  | "l'enregistrement ne nomme pas de reçu d'admission"
  | "reçu d'admission absent ou refusé"
  | "le reçu d'admission n'est pas celui de cet enregistrement"
  | "l'enregistrement n'est pas celui de ce commit"
  | "la cible n'est pas celle du reçu d'admission"
  | 'le début des passes de cette étape est introuvable'
  | 'le distant ne désigne pas le dépôt de la cible'
  | 'la forge ne connaît pas le dépôt de la cible sous ce nom'
  | "sous une application, le distant n'est pas l'adresse https du dépôt de la cible"
  | "la forge n'agit pas sous l'identité que la cible exige"
  | "l'étape n'a pas l'issue exigée"
  | "un contrôle exigé manque ou n'a pas passé"
  | 'une livraison interrompue de ce nom a laissé une branche à un commit que celui-ci ne prolonge pas'
  | 'une livraison interrompue de ce commit visait une autre cible'
  | "push de la branche d'essai refusé"
  | 'porte rouge'
  | 'le verdict de la porte ne nomme pas ce commit'
  | 'le verdict de la porte ne nomme pas de destination'
  | 'CI rouge'
  | 'CI arrêtée sans verdict'
  | 'la forge refuse de relancer la CI'
  | 'une branche distante a bougé'
  | 'push refusé'
  | ForkRefusal
  | PullRequestRefusal;

/** Why a publication from a fork stopped (docs/design/journal/506.md): a closed list. */
export type ForkRefusal =
  | 'le client de la forge ne peut pas lire le dépôt de tête'
  | 'la forge connaît le dépôt de tête sous un autre nom'
  | "le dépôt de tête n'est pas un fork de la destination"
  | 'ce compte ne peut pas écrire dans le dépôt de tête'
  | 'le distant de tête ne désigne pas le dépôt de tête de la cible'
  | "git n'a pas pu s'authentifier auprès du dépôt de tête"
  | 'cette branche existe déjà sur le dépôt de tête avec un autre contenu'
  | 'la destination est introuvable sur son distant'
  | "le commit du mainteneur d'où part l'étape est introuvable"
  | 'le commit du mainteneur contient déjà un dossier steps'
  | 'le commit du mainteneur contient déjà un dossier reflection'
  | "l'étape ne change rien hors de nos dossiers"
  | "le commit publié n'est pas le commit relu sans nos dossiers"
  | 'un contrôle a échoué sur le commit publié'
  | "l'opérateur n'a pas confirmé la publication";

/** Why the forge opened no pull request: a closed list (docs/design/exigences-spec.md, §4). */
export type PullRequestRefusal =
  | 'la forge ne voit pas la branche de travail'
  | "la tête de la branche de travail n'est pas le commit livré"
  | 'une pull request en brouillon est ouverte pour cette tête'
  | 'la forge ne confirme pas le brouillon demandé'
  | 'la destination contient déjà le commit livré'
  | 'la forge a refusé la pull request'
  | "la pull request ouverte n'est pas celle qui a été demandée"
  | 'le corps de la pull request diffère du texte demandé'
  | 'une pull request de cette tête est ouverte par un autre compte';

/** What `Forge.openPullRequest` is asked: every value comes from the target description, the commit or the host. */
export interface PullRequestRequest {
  /** The branch already pushed, which holds `hash`. */
  head: string;
  /** The branch the pull request asks to change: the destination of the target description. */
  base: string;
  /** The commit the head must be at; nothing is opened otherwise. */
  hash: string;
  title: string;
  body: string;
  /** Hosted Build and an explicit local draft are held for the owner's decision. */
  draft?: true;
}

/**
 * `author`: the account the forge attributes the pull request to. The delivery takes up an open pull request only when
 * it is the account the forge answers for (`Forge.identity`): one opened by another carries a title and a body the
 * host did not render (docs/design/journal/214.md).
 */
export type PullRequestResult =
  | { ok: true; number: number; url: string; created: boolean; author: string }
  | { ok: false; reason: PullRequestRefusal };

export interface CiJob {
  name: string;
  conclusion: 'success' | 'failure' | 'cancelled' | 'skipped' | 'other' | null;
  /** Whether GitHub ever gave the job a runner. */
  hadRunner: boolean;
  /** GitHub says that it found no machine for the job: nothing is wrong with the commit, and the job can start again. */
  noMachine?: true;
  failedStep: boolean;
  /** Only the first user step failed, before any subsequent user step ran. */
  firstStepFailure?: string;
}

export interface CiRun {
  id: number;
  completed: boolean;
  /** Omitted by older forge adapters. A failed-jobs rerun keeps the run id. */
  attempt?: number;
  jobs: CiJob[];
}

/** Git, in the delivery worktree. */
export interface Repository {
  /**
   * The tree holds a repository of its own: recorded by the index or by the head (an entry of mode 160000), or not
   * tracked (git lists it as a directory). Asked before anything else: git would enter it, read its configuration and
   * start the programs it names, with the identity of the delivery.
   *
   * One tree is left to `isClean`: the one whose only marker lies in a directory that a tracked ignore file ignores
   * while that file is no longer the recorded one. Its rules are not applied, so the marker is found, but what the
   * operator has to repair is the changed file: this method answers false and `isClean` must answer false, which the
   * contract holds for every adapter. The delivery asks both before any other call.
   */
  holdsNestedRepository(): boolean;
  /** The index and the bytes of the checkout are those of the commit, nothing is untracked, and no repository is nested. */
  isClean(): boolean;
  /** The full hash of the commit to deliver (40 hexadecimal characters). */
  head(): string;
  /** The parent commit hashes of `hash`, in git order (first parent first); empty for a root commit. */
  parents(hash: string): readonly string[];
  /** The changed paths from parent to commit, including removals and both sides of moves; never the checkout. */
  changedPaths(parent: string, hash: string): readonly string[];
  /** The effective push addresses configured for the remote, after git's rewriting rules. */
  pushAddresses(): readonly string[];
  /** The effective addresses the branches of the remote are read from, after git's rewriting rules. */
  readAddresses(): readonly string[];
  /**
   * Reads the branches of the remote, and what the host requires before a push or a publication: a hosted delivery then
   * refuses a destination that moved. 'unanswered': this reading is not whole, nothing may be decided from it, and the
   * question can be asked again. A refusal throws.
   */
  fetch(): 'unanswered' | undefined;
  /** Reads the branches of the remote and nothing else, once a branch is pushed: a move of another one stops nothing. */
  refresh(): 'unanswered' | undefined;
  /** The hash of the branch on the remote, as last fetched. */
  remoteHead(branch: string): string | undefined;
  isAncestor(ancestor: string, descendant: string): boolean;
  /** Fast-forward only. Hosted trial and work pushes must create a new ref, even at an identical SHA. */
  push(hash: string, branch: string, createOnly?: true): 'pushed' | 'refused';
  /**
   * The bytes of the regular file at `path` in the tree of the commit `hash`, as that commit records it, whatever the
   * checkout holds; undefined when the commit has no regular file there.
   */
  committedFile(hash: string, path: string): Uint8Array | undefined;
  /**
   * The entries the commit `hash` records at `path` and under it (`path/…`, at any depth): each path, and whether it is a
   * regular file. A directory is not an entry, its files are; a link or a nested repository is an entry that is not a
   * regular file. Empty when the commit records nothing there.
   */
  committedEntries(hash: string, path: string): readonly { path: string; regular: boolean }[];
  /** Refuse removal if the trial no longer points at the commit this delivery pushed. */
  deleteRemoteBranch(branch: string, expected: string): void;
}

/**
 * 'refused': the forge does not start this run again. Undefined: it said nothing of the run, or this caller does not
 * ask, or has no right to: another program can still start it.
 */
export type RerunAnswer = 'started' | 'refused' | undefined;

export interface Forge {
  /**
   * The canonical `owner/name` the forge knows this repository under, or undefined when the forge does not know it
   * (or the credential cannot see it).
   */
  canonicalName(): string | undefined;
  /**
   * The account the forge attributes the acts of this credential to (for a GitHub App, `<app>[bot]`), or undefined
   * when the forge does not say. Asked only when the target requires an application (docs/design/journal/213.md).
   */
  identity(): string | undefined;
  /**
   * The run of `workflow` started by the push of `hash` to `branch`: no run of another event or of another branch, even
   * at the same commit. 'all' reads the effective jobs of every numbered attempt when a family has no fixed membership.
   * 'unanswered': the forge said nothing of the question, which can be asked again.
   */
  run(
    hash: string,
    workflow: string,
    branch: string,
    jobNames?: readonly string[] | 'all',
  ): CiRun | 'unanswered' | undefined;
  /**
   * The commit the forge shows for `branch`, undefined when it shows none. It can show a push late: git alone says that a
   * branch is not where it was pushed. 'unanswered' as for `run`.
   */
  tipOf(branch: string): string | 'unanswered' | undefined;
  /** Asks for the failed jobs of a run again. The run is as it was unless the answer is 'started'. */
  rerunFailed(id: number): RerunAnswer;
  /**
   * Opens a pull request from `head` to `base` in the requested draft state and never merges it. The open pull request of the same
   * head and base is given back, not doubled (`created` false), with the account that opened it (`author`). Nothing
   * is opened when the forge does not see `head` at `hash`. Draft state and raw body must match on creation and
   * reuse. A divergence never authorizes editing the pull request.
   */
  openPullRequest(request: PullRequestRequest): PullRequestResult;
}

/** What the receipt of a green gate says: the commit it judged, and the destination commit it judged it against. */
export interface GateVerdict {
  hash: string;
  /** The commit of the destination the gate recorded (`- destination : <ref> à <commit>`); undefined when none. */
  destination: string | undefined;
}

export interface Gate {
  /** The verdict of the receipt of the gate; it exists only when the gate was green. */
  verdict(): GateVerdict | undefined;
  /** The exit code of the gate. */
  run(): Promise<number>;
}

export interface Clock {
  sleep(seconds: number): Promise<void>;
}

/** What a delivery asked the forge of the run it waits for. */
export interface CiProgress {
  run?: number;
  attempts: number;
  polls: number;
}

/** What a delivery reads from a sealed Step admission receipt. */
export interface AdmissionReceiptView {
  readonly step: string;
  readonly worktree: { readonly commit: string; readonly tree: string };
  readonly target: {
    readonly path: string;
    readonly sha256: string;
    readonly repository: string;
    readonly destination: string;
  };
}

/** The host authority that holds sealed Step admission receipts. */
export interface Admissions {
  /**
   * The sealed receipt `<step>-<digest>.json` from the host authority: valid by the admission schema, sealed to
   * `digest`, and naming `step`. Undefined when absent, unreadable, unsealed, or refused.
   */
  receipt(step: string, digest: string): AdmissionReceiptView | undefined;
}

/**
 * The commit the first pass of `step` started from, read in the records and the step files `hash` holds: each restarted
 * pass names the one it follows. Undefined when one of these texts is missing or is not the one that is named.
 */
export type StepOrigin = (hash: string, step: string) => string | undefined;

/** What a delivery entry records of the target it delivered to. */
export interface DeliveryTargetEntry {
  repository: string;
  destination: string;
  admittedSha256: string;
  appliedSha256: string;
  requirementsChanged: boolean;
  /** The identity the target required the delivery to act under: `'operator'`, or the application the forge answered for. */
  identity: 'operator' | { app: string };
}

/** A write on the remote or on the forge that a delivery is about to make (docs/design/journal/214.md). */
export type Effect =
  | { kind: 'push'; branch: string }
  /** `body`: the SHA-256 of the body the pull request is asked with. */
  | { kind: 'pull request'; head: string; base: string; body: string }
  | { kind: 'delete'; branch: string };

/**
 * What a delivery records before an effect: the effect, and what binds it. It says what the delivery is about to do,
 * never that it did it.
 */
export interface DeliveryIntent {
  /** The step delivered: the name of the delivery. */
  step: string;
  /** The commit delivered. */
  hash: string;
  /** The SHA-256 of the sealed admission receipt the record of the commit names. */
  admission: string;
  /** The SHA-256 of the target description applied. */
  target: string;
  effect: Effect;
}

/** What a run that got past the preconditions leaves. */
export interface DeliveryEntry {
  outcome: 'delivered' | 'ready' | 'stopped';
  hash: string;
  /**
   * The step delivered. An entry closes every intent of its step recorded before it; one written before the entries
   * named their step has none, and closes nothing.
   */
  step?: string;
  /**
   * How many distinct effects interrupted deliveries of this commit had left open intents for: replayed. An effect
   * recorded again by each of several interrupted runs counts once.
   */
  resumed?: number;
  /** How many distinct effects interrupted deliveries of another commit had left open, that held nothing back. */
  superseded?: number;
  /** The target identity, both target-description digests (admitted vs applied), and whether requirements changed. */
  target: DeliveryTargetEntry;
  /**
   * The checks of the Step the target requires, each held and passed by the record of the commit; `'none declared'`
   * when it requires none. The three requirements of a target are each said: this one, `ci` and `gate`.
   */
  checks: readonly string[] | 'none declared';
  /** The trial branch; absent when the target declares no CI, since nothing waits for a run. */
  trial?: string;
  phase?: Phase;
  reason?: Reason;
  /** `'none declared'`: the target requires no CI, and the entry says so rather than nothing. */
  ci: CiProgress | 'none declared';
  /** `'none declared'`: the target requires no gate. `'trial'`: this host plays none, `ci` alone judged the commit. */
  gate: 'reused' | 'ran' | 'trial' | 'none declared' | undefined;
  /** The branches pushed by this run, in order. */
  published: string[];
  /** The base of the append-only files: the destination commit the gate judged this commit against, or the hosted Build started from. */
  base?: string;
  /** The pull request the run opened or found, and the SHA-256 of the body it was asked with. */
  pullRequest?: { number: number; url: string; created: boolean; body: string };
  /** What a delivery from a fork publishes; `hash` stays the reviewed commit. */
  publication?: PublicationEntry;
}

/** The commit a delivery from a fork publishes, and what links it to the reviewed one. */
export interface PublicationEntry {
  /** The head repository and the branch pushed there. */
  repository: string;
  branch: string;
  commit: string;
  /** The commit of the maintainer the published one follows. */
  base: string;
  /** The commit the first pass of the step started from. */
  origin: string;
  files: readonly string[];
  /** The checks replayed on the published commit; absent when an earlier phase stopped the run. */
  checks?: readonly ReplayedCheck[];
  /** The SHA-256 of the text the operator supplied. */
  text: string;
  /** The report of the step: kept in the private log, never published. */
  report: string;
}

/** A check played again on the published commit. */
export interface ReplayedCheck {
  readonly name: string;
  readonly passed: boolean;
  /** Its limit ended it. */
  readonly stopped: boolean;
  readonly durationSeconds: number;
}

export interface DeliveryLog {
  /**
   * Records, durably, an effect the delivery is about to have, before it is attempted. Throws when it cannot be
   * recorded: the effect is then not attempted.
   */
  intend(intent: DeliveryIntent): void;
  /** Records the entry of a run, which closes every intent of its step recorded before it. */
  append(entry: DeliveryEntry): void;
  /**
   * The intents of `step` that no entry of that step follows, oldest first: what an interrupted delivery was about to
   * do. Throws when the log cannot be read whole: a line that is neither an intent nor an entry is never skipped.
   */
  interrupted(step: string): readonly DeliveryIntent[];
}

export interface Progress {
  /** Told when the phase starts. */
  phase(phase: Stage): void;
  /** Told at each question whose answer is still missing. */
  waiting(reason: Waiting): void;
}

/** What the delivery waits for. */
export type Waiting =
  | 'aucun run pour le moment'
  | 'la CI est en cours'
  | "la forge n'a pas répondu"
  | "le dépôt distant n'a pas répondu"
  | "le run est fini, un de ses jobs n'a pas encore de résultat"
  | "GitHub n'a pas trouvé de machine, le job doit repartir";

/** The host's create-only operations for a proposal, separate from final delivery. */
export interface IntentForge extends Pick<Forge, 'canonicalName' | 'openPullRequest'> {
  operator(): { id: number; login: string };
  branchHead(branch: string): string | undefined;
  snapshot(base: string): { tree: string; paths: readonly string[] };
  addDocument(base: string, path: string, content: string): string;
  commitDocument(parent: string, tree: string, message: string): string;
  matchesCommit(head: string, base: string, tree: string): boolean;
  createBranch(branch: string, sha: string): void;
}
