// The in-memory RootJanitor of the scenarios: a tree of absolute paths with directories, files, links and owner FIFOs,
// each on a device, a FIFO held or released, the identity of the root, and entries that refuse to go. It changes
// nothing on the disk of the host. A link is never followed: it is removed as itself and never entered.
import type { Creation, OwnerState, RootJanitor, TreeSize } from '#runtime/domain/janitor.js';
import type { DirectoryIdentity } from '#runtime/domain/ports.js';
import { isComponent, type Below } from '#runtime/domain/root.js';

type Node =
  | { readonly kind: 'directory'; readonly device: bigint }
  | { readonly kind: 'file'; readonly device: bigint; readonly text: string }
  | { readonly kind: 'fifo'; readonly device: bigint; readonly held: boolean; readonly foreign?: true }
  | { readonly kind: 'link'; readonly target: string };

export class MemoryRootJanitor implements RootJanitor {
  private readonly nodes = new Map<string, Node>();
  private readonly stuck = new Set<string>();
  /** Every path removed through the port, in order. */
  readonly removed: string[] = [];
  /** Every path created through the port, in order. */
  readonly created: string[] = [];

  private readonly root: string;
  private readonly identity: DirectoryIdentity;

  constructor(root: string, identity: DirectoryIdentity) {
    this.root = root;
    this.identity = identity;
    this.nodes.set(root, { kind: 'directory', device: identity.device });
  }

  /** A directory at this path and at each missing ancestor below the root, on this device. */
  directory(path: string, device = this.identity.device): this {
    const parts = path.slice(this.root.length + 1).split('/');
    for (let depth = 1; depth <= parts.length; depth++) {
      const prefix = `${this.root}/${parts.slice(0, depth).join('/')}`;
      if (depth === parts.length || !this.nodes.has(prefix))
        this.nodes.set(prefix, {
          kind: 'directory',
          device: depth === parts.length ? device : this.identity.device,
        });
    }
    return this;
  }

  file(path: string, text: string, device = this.identity.device): this {
    this.nodes.set(path, { kind: 'file', device, text });
    return this;
  }

  fifo(path: string, held: boolean, foreign = false): this {
    this.nodes.set(path, {
      kind: 'fifo',
      device: this.identity.device,
      held,
      ...(foreign ? { foreign } : {}),
    });
    return this;
  }

  link(path: string, target: string): this {
    this.nodes.set(path, { kind: 'link', target });
    return this;
  }

  /** An entry that refuses to be removed. */
  stick(path: string): this {
    this.stuck.add(path);
    return this;
  }

  /** The root is replaced by another directory of another identity. */
  replaceRoot(): void {
    this.current = { device: this.identity.device, inode: this.identity.inode + 1000n };
  }

  has(path: string): boolean {
    return this.nodes.has(path);
  }

  text(path: string): string | undefined {
    const node = this.nodes.get(path);
    return node?.kind === 'file' ? node.text : undefined;
  }

  private current: DirectoryIdentity | undefined;

  private get identityNow(): DirectoryIdentity {
    return this.current ?? this.identity;
  }

  private pathOf(below: Below): string | undefined {
    return below.length > 0 && below.every(isComponent) ? `${this.root}/${below.join('/')}` : undefined;
  }

  /** Whether every ancestor of `path` below the root is a directory, not a link. */
  private physical(path: string): boolean {
    const parts = path.slice(this.root.length + 1).split('/');
    for (let depth = 1; depth < parts.length; depth++)
      if (this.nodes.get(`${this.root}/${parts.slice(0, depth).join('/')}`)?.kind !== 'directory')
        return false;
    return true;
  }

  /** Whether an ancestor of `path` below the root is a link. */
  private throughLink(path: string): boolean {
    const parts = path.slice(this.root.length + 1).split('/');
    for (let depth = 1; depth < parts.length; depth++)
      if (this.nodes.get(`${this.root}/${parts.slice(0, depth).join('/')}`)?.kind === 'link') return true;
    return false;
  }

  private children(path: string): string[] {
    const prefix = `${path}/`;
    return [...this.nodes.keys()]
      .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
      .map((key) => key.slice(prefix.length))
      .sort();
  }

  names(root: string, device: bigint, below: Below): readonly string[] | undefined {
    const path = root === this.root ? this.pathOf(below) : undefined;
    const node = path === undefined ? undefined : this.nodes.get(path);
    if (node?.kind !== 'directory' || node.device !== device || !this.physical(path!)) return undefined;
    return this.children(path!);
  }

  owner(root: string, device: bigint, below: Below): OwnerState {
    const path = root === this.root ? this.pathOf(below) : undefined;
    const node = path === undefined ? undefined : this.nodes.get(path);
    if (node?.kind !== 'fifo' || node.device !== device || node.foreign || !this.physical(path!))
      return 'unknown';
    return node.held ? 'held' : 'released';
  }

  size(root: string, device: bigint, below: Below): TreeSize | undefined {
    const path = root === this.root ? this.pathOf(below) : undefined;
    const node = path === undefined ? undefined : this.nodes.get(path);
    if (node?.kind !== 'directory' || node.device !== device || !this.physical(path!)) return undefined;
    let bytes = 0n;
    let entries = 0;
    const walk = (directory: string): boolean => {
      for (const name of this.children(directory)) {
        const child = `${directory}/${name}`;
        const found = this.nodes.get(child)!;
        entries += 1;
        if (found.kind === 'directory') {
          if (found.device !== device || !walk(child)) return false;
        } else if (found.kind === 'file') bytes += BigInt(Buffer.byteLength(found.text));
      }
      return true;
    };
    return walk(path!) ? { bytes, entries } : undefined;
  }

  read(root: string, device: bigint, below: Below, maxBytes: number): string | undefined {
    const path = root === this.root ? this.pathOf(below) : undefined;
    const node = path === undefined ? undefined : this.nodes.get(path);
    if (node?.kind !== 'file' || node.device !== device || !this.physical(path!)) return undefined;
    return Buffer.byteLength(node.text) > maxBytes ? undefined : node.text;
  }

  create(root: string, device: bigint, below: Below, text: string): Creation {
    const path = root === this.root ? this.pathOf(below) : undefined;
    if (path === undefined) return 'failed';
    const parent = this.nodes.get(path.slice(0, path.lastIndexOf('/')));
    if (parent?.kind !== 'directory' || parent.device !== device || !this.physical(path)) return 'failed';
    if (this.nodes.has(path)) return 'exists';
    if (this.stuck.has(path)) return 'failed';
    this.nodes.set(path, { kind: 'file', device, text });
    this.created.push(path);
    return 'made';
  }

  remove(root: string, identity: DirectoryIdentity, below: Below, last: readonly string[]): boolean {
    const path = root === this.root ? this.pathOf(below) : undefined;
    if (path === undefined || !last.every(isComponent) || !this.sameRoot(identity)) return false;
    return this.removeEntry(path, identity.device, last);
  }

  private sameRoot(identity: DirectoryIdentity): boolean {
    const now = this.identityNow;
    return now.device === identity.device && now.inode === identity.inode;
  }

  private removeEntry(path: string, device: bigint, last: readonly string[]): boolean {
    const node = this.nodes.get(path);
    // Nothing there: removed, unless the path goes through a link, which the host would follow to find something.
    if (node === undefined) return !this.throughLink(path);
    if (!this.physical(path)) return false;
    if (this.stuck.has(path)) return false;
    if (node.kind === 'directory') {
      if (node.device !== device) return false;
      const children = this.children(path);
      const firsts = children.filter((name) => !last.includes(name));
      for (const name of [...firsts, ...last])
        if (!this.removeEntry(`${path}/${name}`, device, [])) return false;
    }
    this.nodes.delete(path);
    this.removed.push(path);
    return true;
  }

  rename(root: string, identity: DirectoryIdentity, from: Below, to: Below): boolean {
    const source = root === this.root ? this.pathOf(from) : undefined;
    const target = root === this.root ? this.pathOf(to) : undefined;
    if (source === undefined || target === undefined || !this.sameRoot(identity)) return false;
    const node = this.nodes.get(source);
    if (node === undefined || node.kind === 'link' || node.device !== identity.device) return false;
    if (this.nodes.has(target) || !this.physical(source) || !this.physical(target)) return false;
    for (const key of [...this.nodes.keys()]) {
      if (key === source || key.startsWith(`${source}/`)) {
        this.nodes.set(target + key.slice(source.length), this.nodes.get(key)!);
        this.nodes.delete(key);
        // An entry that refuses to go keeps refusing under its new name.
        if (this.stuck.delete(key)) this.stuck.add(target + key.slice(source.length));
      }
    }
    return true;
  }
}
