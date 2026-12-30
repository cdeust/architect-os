import { createHash } from 'node:crypto';
import type { Assembly, CommitRequest } from '../domain/fork-ports.js';
import type { Journal } from './in-memory-journal.js';
import type { InMemoryRepository } from './in-memory-repository.js';

/** `Assembly` over the files of an in-memory `Repository`, which then holds the commits written here. */
export class InMemoryAssembly implements Assembly {
  /** What `commit` was asked, by the commit it gave. */
  readonly requests = new Map<string, CommitRequest>();
  /** Fault injection: a path the next tree holds besides what the commit does. */
  adding: string | undefined;
  /** Fault injection: a commit that the next one follows besides the one that is asked. */
  following: string | undefined;

  constructor(
    private readonly journal: Journal,
    private readonly repository: InMemoryRepository,
  ) {}

  topLevel(commit: string): readonly string[] {
    return [...new Set([...this.filesOf(commit).keys()].map((path) => path.split('/')[0]!))].sort();
  }

  treeWithout(commit: string, folders: readonly string[]): string {
    const kept = [...this.filesOf(commit)]
      .filter(([path]) => !folders.includes(path.split('/')[0]!))
      .map(([path, bytes]) => [path, Buffer.from(bytes).toString()]);
    // The tree is its own content: the same files are the same tree.
    return JSON.stringify(this.adding === undefined ? kept : [...kept, [this.adding, 'added']]);
  }

  commit(request: CommitRequest): string {
    this.journal.record('commit', request.parent);
    const hash = createHash('sha1').update(JSON.stringify(request)).digest('hex');
    this.requests.set(hash, request);
    this.repository.link(request.parent, hash);
    if (this.following !== undefined) this.repository.link(this.following, hash);
    for (const [path, text] of JSON.parse(request.tree) as [string, string][])
      this.repository.files.set(`${hash} ${path}`, Buffer.from(text));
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
