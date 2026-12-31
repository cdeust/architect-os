import { isUtf8 } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closedGitOptions, machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import type { Assembly, CommitRequest, Held, Refused, TreeChange } from '../domain/upstream-ports.js';
import { runToEndBytes } from './host-process.js';

/**
 * `Assembly` over the object store of a checkout, by the plumbing of git: its index, its files and its branches are not
 * touched. Git reads no configuration of the account here, so that the identity of the commit is the one of the request
 * and nothing else. Nothing git prints is put in an error.
 */
export class GitAssembly implements Assembly {
  constructor(
    private readonly checkout: string,
    private readonly git: string,
  ) {}

  changes(from: string, to: string): readonly TreeChange[] {
    const listing = this.bytes(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', from, to]);
    // Never substitute the bytes of a name that is not UTF-8: it would be another path.
    if (!isUtf8(listing)) throw new Error('git diff-tree gave the name of a file that is not in UTF-8');
    // `:<mode> <mode> <object> <object> <status>`, then the path: https://git-scm.com/docs/git-diff-tree
    const fields = listing.toString().split('\0').slice(0, -1);
    return fields.flatMap((header, at) => {
      if (at % 2 === 1) return [];
      const [before, after, old, next] = header.slice(1).split(' ') as [string, string, string, string];
      return [{ path: fields[at + 1]!, before: held(before, old), after: held(after, next) }];
    });
  }

  paths(commit: string): readonly string[] | Refused {
    const listing = this.bytes(['ls-tree', '-r', '-z', '--name-only', '--full-tree', commit]);
    if (isUtf8(listing)) return listing.toString().split('\0').slice(0, -1);
    // Shown a character a byte: such a name is most often one of latin1, which is then read as it was written.
    const names = listing.toString('latin1').split('\0');
    const files = names.filter((name) => !isUtf8(Buffer.from(name, 'latin1')));
    return { reason: "le dépôt du mainteneur contient un nom de fichier qui n'est pas en UTF-8", files };
  }

  /**
   * `git merge-file`, on the objects: it merges the lines of three contents and nothing else. No attribute is read, so no
   * driver, no filter and no kind of merge the target chose has a part in it, and no file is written in the checkout.
   * source: https://git-scm.com/docs/git-merge-file
   */
  merge(before: string, after: string, theirs: string): string | undefined {
    // A content with a NUL has no lines: git tells it from an error by its words alone.
    if ([before, after, theirs].some((object) => this.text(object).includes('\0'))) return undefined;
    const finished = this.start(['merge-file', '--object-id', '--quiet', after, before, theirs]);
    if (finished?.status === 0) return finished.out.toString().trim();
    // The number of conflicts, 127 at most.
    if (finished !== undefined && finished.status <= 127) return undefined;
    throw refusal('merge-file');
  }

  text(object: string): string {
    return this.bytes(['cat-file', 'blob', object]).toString('latin1');
  }

  commit({ parent, changes, message, author, datedAs }: CommitRequest): string {
    const tree = this.tree(parent, changes);
    // `format:` ends nothing by a line break, which would enter the date.
    const date = this.run(['show', '--no-patch', '--format=format:%cd', '--date=raw', datedAs]);
    const identity = {
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
      GIT_COMMITTER_DATE: date,
    };
    return this.run(['commit-tree', '-p', parent, tree], identity, `${message}\n`).trim();
  }

  /** The tree of `parent` with `changes`, written through an index of its own. */
  private tree(parent: string, changes: readonly TreeChange[]): string {
    const folder = mkdtempSync(join(tmpdir(), 'aos-index-'));
    try {
      const own = { GIT_INDEX_FILE: join(folder, 'index') };
      this.run(['read-tree', parent], own);
      const entries = changes.map(
        ({ path, after }) => `${after?.mode ?? 0} ${after?.object ?? ABSENT}\t${path}\0`,
      );
      this.run(['update-index', '-z', '--index-info'], own, entries.join(''));
      return this.run(['write-tree'], own).trim();
    } finally {
      rmSync(folder, { recursive: true });
    }
  }

  private run(args: readonly string[], own: Readonly<Record<string, string>> = {}, input?: string): string {
    return this.bytes(args, own, input).toString();
  }

  private bytes(args: readonly string[], own?: Readonly<Record<string, string>>, input?: string): Buffer {
    const finished = this.start(args, own, input);
    if (finished?.status !== 0) throw refusal(args[0]!);
    return finished.out;
  }

  private start(args: readonly string[], own: Readonly<Record<string, string>> = {}, input?: string) {
    const environment = machineIndependentGitEnvironment(own);
    return runToEndBytes(this.git, [...closedGitOptions(), ...args], this.checkout, environment, input);
  }
}

const refusal = (command: string): Error =>
  new Error(`git ${command} did not assemble the commit to propose`);

/** The object git writes for a side that holds nothing. */
const ABSENT = '0'.repeat(40);

const held = (mode: string, object: string): Held => (object === ABSENT ? undefined : { mode, object });
