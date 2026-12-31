import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closedGitOptions, machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import type { Assembly, CommitRequest, Held, TreeChange } from '../domain/upstream-ports.js';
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
    const listing = this.run(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', from, to]);
    // `:<mode> <mode> <object> <object> <status>`, then the path: https://git-scm.com/docs/git-diff-tree
    const fields = listing.split('\0').slice(0, -1);
    return fields.flatMap((header, at) => {
      if (at % 2 === 1) return [];
      const [before, after, old, next] = header.slice(1).split(' ') as [string, string, string, string];
      return [{ path: fields[at + 1]!, before: held(before, old), after: held(after, next) }];
    });
  }

  paths(commit: string): readonly string[] {
    return this.run(['ls-tree', '-r', '-z', '--name-only', '--full-tree', commit]).split('\0').slice(0, -1);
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
    const environment = machineIndependentGitEnvironment(own);
    const finished = runToEndBytes(
      this.git,
      [...closedGitOptions(), ...args],
      this.checkout,
      environment,
      input,
    );
    if (finished?.status !== 0) throw new Error(`git ${args[0]} did not assemble the commit to propose`);
    // Never substitute the bytes of a name that is not UTF-8: it would be another path.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(finished.out);
  }
}

/** The object git writes for a side that holds nothing. */
const ABSENT = '0'.repeat(40);

const held = (mode: string, object: string): Held => (object === ABSENT ? undefined : { mode, object });
