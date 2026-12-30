import { isDeepStrictEqual } from 'node:util';
import type { HeadRemote } from '../domain/fork-ports.js';
import type { Repository } from '../domain/ports.js';
import type { Journal } from './in-memory-journal.js';

/**
 * `Repository` over a small history (the parents of each commit, never a cycle), the files each commit records as the
 * scenario gives them, a remote, the remote as last fetched and a local head. A push moves a remote branch
 * only to a descendant, like git without force.
 */
export class InMemoryRepository implements Repository, HeadRemote {
  clean = true;
  /** The tree holds a repository of its own. */
  nested = false;
  /** The branches of the remote itself. */
  readonly remotes = new Map<string, string>();
  /** Fault injection: the branches whose push is refused whatever the history says. */
  readonly refusing = new Set<string>();
  /**
   * Fault injection: the next push, or the next deletion, of a branch throws, before it changes the remote or after,
   * as a process killed or a port that fails there. It fires once.
   */
  interrupting: { act: 'push' | 'delete'; branch: string; when: 'before' | 'after' } | undefined;
  /** Fault injection: the next questions to the remote, by number of the fetch, that get no answer. */
  readonly silent = new Set<number>();
  /** Every fetch asked, the ones without an answer included. */
  private asked = 0;
  /** Branches the remote moves, from the second fetch on. */
  readonly moved = new Map<string, string>();
  /** Branches the remote loses, from the second fetch on. */
  readonly deleted = new Set<string>();
  /** The branches of the remote, as last fetched. */
  private fetched = new Map<string, string>();
  /** The parents of a commit, in insertion order. */
  private readonly ancestry = new Map<string, Set<string>>();
  /** Effective push addresses configured for the remote. */
  addresses: string[] = [];
  /** The addresses the remote is read from, when they are not those it is pushed to. */
  reading: string[] | undefined;
  /** Fault injection: git reaches no remote that authenticates it. */
  unreachable = false;
  /** `<hash> <path>` to the bytes of the regular file the commit records there. */
  readonly files = new Map<string, Uint8Array>();
  /** `<hash> <path>` of the entries the commit records that are not regular files: links, nested repositories. */
  readonly others = new Set<string>();
  private fetches = 0;
  /** The fetch from which `moved` and `deleted` are seen: the second, the one before the publication. */
  changedAt = 2;

  /** `hash` is the local head. */
  constructor(
    private readonly journal: Journal,
    public hash: string,
  ) {}

  /** Makes `parent` a parent of `child`. */
  link(parent: string, child: string): void {
    this.ancestry.set(child, this.parentsOf(child).add(parent));
  }

  /** A file of the worktree changes. */
  touch(): void {
    this.clean = false;
  }

  holdsNestedRepository(): boolean {
    this.journal.record('holdsNestedRepository');
    return this.nested;
  }

  isClean(): boolean {
    this.journal.record('isClean');
    return this.clean;
  }

  head(): string {
    this.journal.record('head');
    return this.hash;
  }

  parents(hash: string): readonly string[] {
    this.journal.record('parents', hash);
    return [...this.parentsOf(hash)];
  }

  changedPaths(parent: string, hash: string): readonly string[] {
    this.journal.record('changedPaths', parent, hash);
    // A non-regular entry is present (null); a missing one is undefined.
    const at = (commit: string) => {
      const prefix = commit + ' ';
      const entries = new Map<string, Uint8Array | null>();
      for (const [key, bytes] of this.files)
        if (key.startsWith(prefix)) entries.set(key.slice(prefix.length), bytes);
      for (const key of this.others) if (key.startsWith(prefix)) entries.set(key.slice(prefix.length), null);
      return entries;
    };
    const from = at(parent);
    const to = at(hash);
    return [...new Set([...from.keys(), ...to.keys()])].filter(
      (path) => !isDeepStrictEqual(from.get(path), to.get(path)),
    );
  }

  pushAddresses(): readonly string[] {
    this.journal.record('pushAddresses');
    return [...this.addresses];
  }

  readAddresses(): readonly string[] {
    return this.reading ?? this.addresses;
  }

  fetch(): 'unanswered' | undefined {
    this.journal.record('fetch');
    return this.read();
  }

  refresh(): 'unanswered' | undefined {
    this.journal.record('refresh');
    return this.read();
  }

  private read(): 'unanswered' | undefined {
    if (this.silent.has(++this.asked)) return 'unanswered';
    this.fetches++;
    if (this.fetches >= this.changedAt) {
      for (const branch of this.deleted) this.remotes.delete(branch);
      for (const [branch, hash] of this.moved) this.remotes.set(branch, hash);
    }
    this.fetched = new Map(this.remotes);
    return undefined;
  }

  remoteHead(branch: string): string | undefined {
    this.journal.record('remoteHead', branch);
    return this.fetched.get(branch);
  }

  isAncestor(ancestor: string, descendant: string): boolean {
    this.journal.record('isAncestor', ancestor, descendant);
    return this.reaches(ancestor, descendant);
  }

  push(hash: string, branch: string, createOnly?: true): 'pushed' | 'refused' {
    this.journal.record('push', hash, branch);
    this.interrupt('push', branch, 'before');
    const current = this.remotes.get(branch);
    if (this.refusing.has(branch) || (current !== undefined && (createOnly || !this.reaches(current, hash))))
      return 'refused';
    this.remotes.set(branch, hash);
    this.interrupt('push', branch, 'after');
    return 'pushed';
  }

  rehearsePush(hash: string, branch: string): ReturnType<HeadRemote['rehearsePush']> {
    this.journal.record('rehearsePush', hash, branch);
    if (this.unreachable) return 'unreachable';
    const current = this.remotes.get(branch);
    return current === undefined || current === hash ? 'pushable' : 'taken';
  }

  /** Throws, once, when the scenario interrupts this act on this branch at this moment. */
  private interrupt(act: 'push' | 'delete', branch: string, when: 'before' | 'after'): void {
    const planned = this.interrupting;
    if (planned?.act !== act || planned.branch !== branch || planned.when !== when) return;
    this.interrupting = undefined;
    throw new Error('interrupted');
  }

  committedFile(hash: string, path: string): Uint8Array | undefined {
    this.journal.record('committedFile', hash, path);
    return this.files.get(`${hash} ${path}`);
  }

  committedEntries(hash: string, path: string): readonly { path: string; regular: boolean }[] {
    this.journal.record('committedEntries', hash, path);
    const under = (key: string): string | undefined => {
      const at = key.slice(hash.length + 1);
      return key.startsWith(`${hash} `) && (at === path || at.startsWith(`${path}/`)) ? at : undefined;
    };
    const found = [
      ...[...this.files.keys()].map((key) => ({ path: under(key), regular: true })),
      ...[...this.others].map((key) => ({ path: under(key), regular: false })),
    ];
    return found.flatMap((entry) =>
      entry.path === undefined ? [] : [{ path: entry.path, regular: entry.regular }],
    );
  }

  deleteRemoteBranch(branch: string, expected: string): void {
    this.journal.record('delete', branch);
    this.interrupt('delete', branch, 'before');
    if (this.remotes.get(branch) !== expected) throw Error('trial moved');
    this.remotes.delete(branch);
    this.interrupt('delete', branch, 'after');
  }

  /** Whether `ancestor` is `descendant` or one of its ancestors. */
  private reaches(ancestor: string, descendant: string): boolean {
    if (ancestor === descendant) return true;
    for (const parent of this.parentsOf(descendant)) if (this.reaches(ancestor, parent)) return true;
    return false;
  }

  /** The parents of `hash`; a commit the history does not know has none. */
  private parentsOf(hash: string): Set<string> {
    return this.ancestry.get(hash) ?? new Set<string>();
  }
}
