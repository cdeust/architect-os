// Les adaptateurs en mémoire des ports `StageRepository` et `StageAuthority` (stage-commit.ts) : un dépôt de commits,
// de branches et d'un worktree tenus dans des tables, que le contrat (stage-commit.feature) joue comme l'adaptateur git,
// et des reçus tenus dans une table, que le contrat (stage-receipts.feature) joue comme l'émetteur de l'hôte.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PassCommitRequest, PassHead } from './pass-commit.js';
import { PASS_IDENTITY } from './pass-commit.js';
import {
  StageRefusal,
  type StageAuthority,
  type StageChange,
  type StageCommitInfo,
  type StageEntry,
  type StageReceipt,
  type StageRepository,
} from './stage-commit.js';

type Tree = ReadonlyMap<string, StageEntry>;

interface MemoryCommit extends StageCommitInfo {
  /** Who wrote a commit made at the hand of a scenario; the first commit of the repository has none. */
  readonly author?: string;
  readonly tree: string;
  /** The time of a commit written through the port, in seconds; a commit of a scenario's hand has none. */
  readonly seconds?: number;
}

const same = (a: StageEntry | undefined, b: StageEntry | undefined) =>
  a?.mode === b?.mode &&
  a !== undefined &&
  b !== undefined &&
  Buffer.from(a.bytes).equals(Buffer.from(b.bytes));

function equalTrees(a: Tree, b: Tree): boolean {
  return a.size === b.size && [...a].every(([path, entry]) => same(entry, b.get(path)));
}

export class InMemoryStageRepository implements StageRepository {
  private readonly trees = new Map<string, Tree>();
  private readonly commits = new Map<string, MemoryCommit>();
  private readonly refs = new Map<string, string>();
  private branch: string | undefined;
  /** Le commit de la tête une fois détachée (`detach`). */
  private detached?: string;
  /** Les fichiers du worktree, que l'index suit toujours ici. */
  private files: Map<string, StageEntry>;

  /** Un dépôt sur `branch`, dont le premier commit porte `files`. */
  constructor(branch: string, files: Readonly<Record<string, string>>) {
    const tree = new Map(Object.entries(files).map(([path, text]) => [path, this.entry(text)]));
    const first = this.store({ parents: [], subject: 'first', body: '', tree: this.keep(tree) });
    this.refs.set(branch, first);
    this.branch = branch;
    this.files = new Map(tree);
  }

  private entry(text: string, mode = '100644'): StageEntry {
    return { mode, bytes: Buffer.from(text) };
  }

  private keep(tree: Tree): string {
    const id = `tree-${this.trees.size + 1}`;
    this.trees.set(id, new Map(tree));
    return id;
  }

  private store(commit: Omit<MemoryCommit, 'commit'>): string {
    const id = createHash('sha1').update(`${this.commits.size}:${commit.subject}`).digest('hex');
    this.commits.set(id, { ...commit, commit: id });
    return id;
  }

  /** Un commit que ce dépôt a écrit : un scénario ne nomme que ceux-là. */
  private commitOf(id: string): MemoryCommit {
    return this.commits.get(id)!;
  }

  private treeOf(commit: string): Tree {
    return this.trees.get(this.commitOf(commit).tree)!;
  }

  head(): PassHead {
    return this.branch === undefined
      ? { branch: undefined, commit: this.detached! }
      : { branch: this.branch, commit: this.refs.get(this.branch)! };
  }

  clean(): boolean {
    return equalTrees(this.files, this.treeOf(this.head().commit));
  }

  commitsNaming(commit: string, texts: readonly string[]): StageCommitInfo[] {
    const found: StageCommitInfo[] = [];
    for (let at: string | undefined = commit; at !== undefined; at = this.commitOf(at).parents[0]) {
      const { author: _author, tree: _tree, ...info } = this.commitOf(at);
      // Chaque texte tient sur une ligne, comme le `--grep` de git le lit : le message entier le porte ou non.
      if (texts.some((text) => `${info.subject}\n${info.body}`.includes(text))) found.push(info);
    }
    return found;
  }

  changes(commit: string): StageChange[] {
    const parent = this.commitOf(commit).parents[0];
    const before: Tree = parent === undefined ? new Map() : this.treeOf(parent);
    const after = this.treeOf(commit);
    // L'ordre des chemins n'est pas celui du port : une porte n'a qu'un changement.
    const paths = new Set([...before.keys(), ...after.keys()]);
    return [...paths].flatMap((path): StageChange[] => {
      const [old, now] = [before.get(path), after.get(path)];
      if (same(old, now)) return [];
      if (now === undefined) return [{ path, mode: '000000', status: 'D' }];
      return [{ path, mode: now.mode, status: old === undefined ? 'A' : 'M' }];
    });
  }

  read(commit: string, path: string): StageEntry | undefined {
    return this.treeOf(commit).get(path);
  }

  treeWith(commit: string, path: string, bytes: Uint8Array): string {
    const tree = new Map(this.treeOf(commit));
    tree.set(path, { mode: '100644', bytes: Buffer.from(bytes) });
    return this.keep(tree);
  }

  writeCommit({ tree, parent, subject, body, seconds }: PassCommitRequest): string {
    return this.store({ parents: [parent], author: PASS_IDENTITY.email, subject, body, tree, seconds });
  }

  advance(branch: string, expected: string, commit: string): boolean {
    if (this.refs.get(branch) !== expected) return false;
    this.refs.set(branch, commit);
    return true;
  }

  /** Le worktree propre de `from` (une porte l'a vérifié, `clean`) prend l'arbre de `to`. */
  checkout(_from: string, to: string): void {
    this.files = new Map(this.treeOf(to));
  }

  // Ce que fait un scénario autour du port : écrire un fichier, détacher la tête, commiter à la main, déplacer la branche.

  /** La branche avance au commit écrit à la main, et le worktree prend son arbre : un scénario commite sur la branche. */
  private land(commit: string, tree: Tree): string {
    this.refs.set(this.branch!, commit);
    this.files = new Map(tree);
    return commit;
  }

  /** Un fichier ordinaire du worktree, que rien ne commite. */
  write(path: string, text: string): void {
    this.files.set(path, this.entry(text));
  }

  /** Un fichier retiré du worktree, que rien ne commite. */
  remove(path: string): void {
    this.files.delete(path);
  }

  /** La tête détachée sur son commit. */
  detach(): void {
    this.detached = this.head().commit;
    this.branch = undefined;
  }

  /** Un commit écrit par `author` au-dessus de la tête, avec `files` changés (le texte `undefined` retire). */
  commitAs(
    author: string,
    message: { subject: string; body: string },
    files: Readonly<Record<string, string | undefined>>,
    mode = '100644',
  ): string {
    const head = this.head().commit;
    const tree = new Map(this.treeOf(head));
    for (const [path, text] of Object.entries(files))
      if (text === undefined) tree.delete(path);
      else tree.set(path, this.entry(text, mode));
    return this.land(this.store({ parents: [head], author, ...message, tree: this.keep(tree) }), tree);
  }

  /**
   * Un commit de fusion écrit par `author`, au-dessus de la tête et d'un second parent, avec `file` ajouté : le changement
   * par rapport au premier parent est celui d'une porte bien formée, seul le nombre de parents diffère.
   */
  mergeAs(
    author: string,
    message: { subject: string; body: string },
    second: string,
    file: [string, string],
  ): string {
    const head = this.head().commit;
    const tree = new Map(this.treeOf(head));
    tree.set(file[0], this.entry(file[1]));
    return this.land(
      this.store({ parents: [head, second], author, ...message, tree: this.keep(tree) }),
      tree,
    );
  }

  /** Les parents, l'auteur et le message d'un commit. */
  describe(commit: string): {
    parents: readonly string[];
    author: string;
    subject: string;
    body: string;
    seconds: number | undefined;
  } {
    const { parents, author, subject, body, seconds } = this.commitOf(commit);
    // A scenario describes only the commits it made, each with its author.
    return { parents, author: author!, subject, body, seconds };
  }

  /** Le texte d'un fichier du worktree, ou `undefined`. */
  fileText(path: string): string | undefined {
    const entry = this.files.get(path);
    return entry === undefined ? undefined : Buffer.from(entry.bytes).toString('utf8');
  }
}

/** Les reçus des portes, tenus dans une table sous le nom de leur commit. */
export class InMemoryStageReceipts implements StageAuthority {
  private readonly held = new Map<string, StageReceipt>();

  read(commit: string): StageReceipt | undefined {
    return this.held.get(commit);
  }

  record(receipt: StageReceipt): void {
    const held = this.held.get(receipt.commit);
    if (held !== undefined && !isDeepStrictEqual(held, receipt))
      throw new StageRefusal('STAGE_RECEIPT_UNWRITTEN', receipt.stage);
    this.held.set(receipt.commit, receipt);
  }

  /** Ce qu'un scénario pose à la main sous le nom d'un commit, par-dessus ce qui y est. */
  put(commit: string, receipt: StageReceipt): void {
    this.held.set(commit, receipt);
  }

  /** Ce qu'un scénario retire à la main : le reçu de `commit`. */
  forget(commit: string): void {
    this.held.delete(commit);
  }
}
