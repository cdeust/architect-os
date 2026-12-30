import { createHash } from 'node:crypto';
import type { Assembly, CommitRequest } from '../domain/fork-ports.js';
import type { Journal } from './in-memory-journal.js';
import type { InMemoryRepository } from './in-memory-repository.js';

const digest = (value: unknown): string => createHash('sha1').update(JSON.stringify(value)).digest('hex');

/** `Assembly` over the files of an in-memory `Repository`, which then holds the commits written here. */
export class InMemoryAssembly implements Assembly {
  private readonly trees = new Map<string, ReadonlyMap<string, Uint8Array>>();
  /** What `commit` was asked, by the commit it gave. */
  readonly requests = new Map<string, CommitRequest>();
  /** Fault injection: a path the next tree holds besides what the commit does. */
  adding: string | undefined;

  constructor(
    private readonly journal: Journal,
    private readonly repository: InMemoryRepository,
  ) {}

  topLevel(commit: string): readonly string[] {
    this.journal.record('topLevel', commit);
    return [...new Set([...this.filesOf(commit).keys()].map((path) => path.split('/')[0]!))].sort();
  }

  treeWithout(commit: string, folders: readonly string[]): string {
    this.journal.record('treeWithout', commit, ...folders);
    const kept = new Map(
      [...this.filesOf(commit)].filter(([path]) => !folders.includes(path.split('/')[0]!)),
    );
    if (this.adding !== undefined) kept.set(this.adding, new Uint8Array());
    const tree = digest([...kept].map(([path, bytes]) => [path, Buffer.from(bytes).toString('hex')]).sort());
    this.trees.set(tree, kept);
    return tree;
  }

  commit(request: CommitRequest): string {
    this.journal.record('commit', request.parent);
    const hash = digest(request);
    this.requests.set(hash, request);
    this.repository.link(request.parent, hash);
    for (const [path, bytes] of this.trees.get(request.tree)!)
      this.repository.files.set(`${hash} ${path}`, bytes);
    return hash;
  }

  private filesOf(commit: string): Map<string, Uint8Array> {
    const prefix = `${commit} `;
    return new Map(
      [...this.repository.files]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, bytes]) => [key.slice(prefix.length), bytes]),
    );
  }
}
