// The in-memory RootJanitor of the scenarios: a tree of absolute paths below one root, of directories, files, links and
// owner FIFOs, each on a device, a FIFO held or released, directories that refuse a change of their entries (sealed by
// the account, which a removal opens, or by another one), and a root that can be replaced. It changes nothing on the disk
// of the host. A link is never followed: it is removed as itself and never entered, and nothing is ever placed below one.
// A path that is not made of plain components names no node: `Map.get` of none finds nothing.
import type { Creation, OwnerState, RootJanitor, TreeSize } from '#runtime/domain/janitor.js';
import type { DirectoryIdentity } from '#runtime/domain/ports.js';
import { isComponent, type Below } from '#runtime/domain/root.js';

type Node = { readonly device: bigint } & (
  | { readonly kind: 'directory' }
  | { readonly kind: 'file'; readonly text: string }
  | { readonly kind: 'fifo'; readonly held: boolean; readonly foreign: boolean }
  | { readonly kind: 'link' }
);

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/'));

export class MemoryRootJanitor implements RootJanitor {
  private readonly nodes = new Map<string, Node>();
  /** The directories that refuse a change of their entries, and whether another account sealed them. */
  private readonly sealed = new Map<string, { readonly foreign: boolean }>();
  private replaced = false;

  private readonly root: string;
  private readonly identity: DirectoryIdentity;

  constructor(root: string, identity: DirectoryIdentity) {
    this.root = root;
    this.identity = identity;
    this.nodes.set(root, { kind: 'directory', device: identity.device });
  }

  /** Places a node, and a directory of the root's device at each missing ancestor. */
  private place(path: string, node: Node): this {
    const parent = parentOf(path);
    if (!this.nodes.has(parent)) this.place(parent, { kind: 'directory', device: this.identity.device });
    this.nodes.set(path, node);
    return this;
  }

  directory(path: string, device = this.identity.device): this {
    return this.place(path, { kind: 'directory', device });
  }

  file(path: string, text: string): this {
    return this.place(path, { kind: 'file', device: this.identity.device, text });
  }

  /** An owner FIFO, held by a process or released; `foreign`: of another account. */
  fifo(path: string, held: boolean, foreign = false): this {
    return this.place(path, { kind: 'fifo', device: this.identity.device, held, foreign });
  }

  link(path: string): this {
    return this.place(path, { kind: 'link', device: this.identity.device });
  }

  /** A directory whose entries can be neither added, removed nor renamed; `foreign`: of another account. */
  seal(path: string, foreign = false): this {
    this.sealed.set(path, { foreign });
    return this;
  }

  /** The root is replaced by another directory, of another identity. */
  replaceRoot(): void {
    this.replaced = true;
  }

  has(path: string): boolean {
    return this.nodes.has(path);
  }

  /** The text of the file at `path`; none for another kind of node. */
  text(path: string): string | undefined {
    return (this.nodes.get(path) as { readonly text?: string }).text;
  }

  private pathOf(below: Below): string | undefined {
    return below.length > 0 && below.every(isComponent) ? `${this.root}/${below.join('/')}` : undefined;
  }

  /** Whether an ancestor of `path` below the root is a link. */
  private throughLink(path: string): boolean {
    for (let at = parentOf(path); at !== this.root; at = parentOf(at))
      if (this.nodes.get(at)?.kind === 'link') return true;
    return false;
  }

  /** Whether the entries of `directory` can change: a directory of `device`, not sealed. */
  private changeable(directory: string, device: bigint): boolean {
    const node = this.nodes.get(directory);
    return node?.kind === 'directory' && node.device === device && !this.sealed.has(directory);
  }

  private children(path: string): string[] {
    const prefix = `${path}/`;
    return [...this.nodes.keys()]
      .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
      .map((key) => key.slice(prefix.length));
  }

  private sameRoot(identity: DirectoryIdentity): boolean {
    return !this.replaced && identity.inode === this.identity.inode;
  }

  names(_root: string, device: bigint, below: Below): readonly string[] | undefined {
    const path = this.pathOf(below);
    const node = this.nodes.get(path!);
    return node?.kind === 'directory' && node.device === device ? this.children(path!) : undefined;
  }

  owner(_root: string, device: bigint, below: Below): OwnerState {
    const node = this.nodes.get(this.pathOf(below)!);
    if (node?.kind !== 'fifo' || node.device !== device || node.foreign) return 'unknown';
    return node.held ? 'held' : 'released';
  }

  size(_root: string, device: bigint, below: Below): TreeSize | undefined {
    let bytes = 0n;
    let entries = 0;
    /** Counts what is below `directory`; false when it is not a directory of `device`. */
    const walk = (directory: string): boolean => {
      const node = this.nodes.get(directory);
      if (node?.kind !== 'directory' || node.device !== device) return false;
      for (const name of this.children(directory)) {
        const child = `${directory}/${name}`;
        const found = this.nodes.get(child)!;
        entries += 1;
        if (found.kind === 'directory') {
          if (!walk(child)) return false;
        } else if (found.kind === 'file') bytes += BigInt(Buffer.byteLength(found.text));
      }
      return true;
    };
    return walk(this.pathOf(below)!) ? { bytes, entries } : undefined;
  }

  read(_root: string, device: bigint, below: Below): string | undefined {
    const node = this.nodes.get(this.pathOf(below)!);
    return node?.kind === 'file' && node.device === device ? node.text : undefined;
  }

  create(_root: string, device: bigint, below: Below, text: string): Creation {
    const path = this.pathOf(below);
    if (path === undefined || !this.changeable(parentOf(path), device)) return 'failed';
    if (this.nodes.has(path)) return 'exists';
    this.nodes.set(path, { kind: 'file', device, text });
    return 'made';
  }

  remove(_root: string, identity: DirectoryIdentity, below: Below): boolean {
    const path = this.pathOf(below);
    if (path === undefined || !this.sameRoot(identity)) return false;
    // Nothing there: removed, unless the path goes through a link, which the host would follow to find something.
    if (!this.nodes.has(path)) return !this.throughLink(path);
    return this.removeEntry(path, identity.device);
  }

  /** Removes the node at `path` and everything below it; false at the first that cannot go. */
  private removeEntry(path: string, device: bigint): boolean {
    if (this.nodes.get(path)!.device !== device || !this.changeable(parentOf(path), device)) return false;
    if (this.sealed.get(path)?.foreign === false) this.sealed.delete(path);
    // Only a directory has children.
    for (const name of this.children(path)) if (!this.removeEntry(`${path}/${name}`, device)) return false;
    this.nodes.delete(path);
    return true;
  }

  rename(_root: string, identity: DirectoryIdentity, from: Below, to: Below): boolean {
    // A source that is not made of plain components names no node, of no device.
    const source = this.pathOf(from)!;
    const target = this.pathOf(to);
    if (
      target === undefined ||
      !this.sameRoot(identity) ||
      this.nodes.get(source)?.device !== identity.device ||
      this.nodes.has(target) ||
      !this.changeable(parentOf(source), identity.device) ||
      !this.changeable(parentOf(target), identity.device)
    )
      return false;
    for (const key of [...this.nodes.keys()])
      if (key === source || key.startsWith(`${source}/`)) {
        const moved = target + key.slice(source.length);
        this.nodes.set(moved, this.nodes.get(key)!);
        this.nodes.delete(key);
        // A directory that refuses changes keeps refusing them under its new name.
        const seal = this.sealed.get(key);
        if (seal !== undefined) {
          this.sealed.delete(key);
          this.sealed.set(moved, seal);
        }
      }
    return true;
  }
}
