import { closedGitOptions, machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import type { Assembly, CommitRequest } from '../domain/fork-ports.js';
import { runToEndBytes } from './host-process.js';

/**
 * `Assembly` over the object store of the worktree, by the plumbing of git: no index, no checkout and no branch is
 * touched. Git reads no configuration of the account here, so that the identity of the commit is the one of the
 * request and nothing else. Nothing git prints is put in an error.
 */
export class GitAssembly implements Assembly {
  constructor(
    private readonly worktree: string,
    private readonly git: string,
  ) {}

  topLevel(commit: string): readonly string[] {
    return this.entries(commit).map(nameOf);
  }

  treeWithout(commit: string, folders: readonly string[]): string {
    const kept = this.entries(commit).filter((entry) => !folders.includes(nameOf(entry)));
    return this.run(['mktree', '-z'], {}, kept.map((entry) => `${entry}\0`).join('')).trim();
  }

  commit({ tree, parent, message, author, datedAs }: CommitRequest): string {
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

  /** The entries at the root of the tree of `commit`, `<mode> <type> <object>\t<name>`. */
  private entries(commit: string): string[] {
    return this.run(['ls-tree', '-z', commit]).split('\0').slice(0, -1);
  }

  private run(args: readonly string[], own: Readonly<Record<string, string>> = {}, input?: string): string {
    const environment = machineIndependentGitEnvironment(own);
    const finished = runToEndBytes(
      this.git,
      [...closedGitOptions(), ...args],
      this.worktree,
      environment,
      input,
    );
    if (finished?.status !== 0) throw new Error(`git ${args[0]} did not write the commit to publish`);
    // Never substitute the bytes of a name that is not UTF-8: the tree would be another one.
    return new TextDecoder('utf-8', { fatal: true }).decode(finished.out);
  }
}

const nameOf = (entry: string): string => entry.slice(entry.indexOf('\t') + 1);
