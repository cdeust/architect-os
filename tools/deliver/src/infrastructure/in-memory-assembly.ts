import { createHash } from 'node:crypto';
import type { Assembly, CommitRequest, Held, TreeChange } from '../domain/upstream-ports.js';
import type { Journal } from './in-memory-journal.js';
import type { InMemoryRepository } from './in-memory-repository.js';

const sha1 = (bytes: Uint8Array | string): string => createHash('sha1').update(bytes).digest('hex');

/** `Assembly` over the files of an in-memory `Repository`, which then holds the commits written here. */
export class InMemoryAssembly implements Assembly {
  /** Fault injection: a path the next commit holds besides what it is asked. */
  adding: string | undefined;
  /** Fault injection: what every merge gives, whatever its sides. */
  merging: string | undefined;
  /** The bytes of each object seen: a change names them by their digest. */
  private readonly objects = new Map<string, Uint8Array>();

  constructor(
    private readonly journal: Journal,
    private readonly repository: InMemoryRepository,
  ) {}

  changes(from: string, to: string): readonly TreeChange[] {
    const [before, after] = [this.tree(from), this.tree(to)];
    return [...new Set([...before.keys(), ...after.keys()])]
      .sort()
      .map((path) => ({ path, before: before.get(path), after: after.get(path) }))
      .filter((change) => change.before?.object !== change.after?.object);
  }

  paths(commit: string): readonly string[] {
    return [...this.tree(commit).keys()].sort();
  }

  /** Line by line, over sides as long as `before`: lines that touch are a conflict. Git alone merges what adds or removes. */
  merge(before: string, after: string, theirs: string): string | undefined {
    if (this.merging !== undefined) return this.hold(Buffer.from(this.merging)).object;
    const linesOf = (object: string): readonly string[] => this.text(object).split(/(?<=\n)/);
    const [base, ours, other] = [linesOf(before), linesOf(after), linesOf(theirs)];
    const changed = (side: readonly string[], at: number): boolean => side[at] !== base[at];
    const touched = (at: number): boolean => [at - 1, at, at + 1].some((near) => changed(other, near));
    if (base.some((_, at) => changed(ours, at) && touched(at))) return undefined;
    const lines = base.map((_, at) => (changed(ours, at) ? ours[at] : other[at]));
    return this.hold(Buffer.from(lines.join(''), 'latin1')).object;
  }

  text(object: string): string {
    return Buffer.from(this.objects.get(object)!).toString('latin1');
  }

  commit(request: CommitRequest): string {
    this.journal.record('commit', request.parent);
    const hash = sha1(JSON.stringify(request));
    this.repository.link(request.parent, hash);
    const tree = this.tree(request.parent);
    for (const { path, after } of request.changes) tree.set(path, after);
    if (this.adding !== undefined) tree.set(this.adding, this.hold(Buffer.from(this.adding)));
    for (const [path, held] of tree)
      if (held !== undefined) this.repository.files.set(`${hash} ${path}`, this.objects.get(held.object)!);
    return hash;
  }

  private hold(bytes: Uint8Array): { mode: string; object: string } {
    const object = sha1(bytes);
    this.objects.set(object, bytes);
    return { mode: '100644', object };
  }

  private tree(commit: string): Map<string, Held> {
    const prefix = `${commit} `;
    return new Map(
      [...this.repository.files]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, bytes]) => [key.slice(prefix.length), this.hold(bytes)]),
    );
  }
}
