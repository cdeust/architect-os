import type { HeadRemote } from '../domain/fork-ports.js';
import { createOnlyOptions, GitRepository } from './git-repository.js';

/** The head repository of a pull request over git: the remote of the fork, in the delivery worktree. */
export class GitHead extends GitRepository implements HeadRemote {
  /**
   * `git push --dry-run`: « Do everything except actually send the updates. » The remote authenticates it as a push,
   * which reading a public repository never asks (https://git-scm.com/docs/git-push).
   */
  rehearsePush(hash: string, branch: string): 'pushable' | 'taken' | 'unreachable' {
    const ref = `refs/heads/${branch}`;
    const { status, out } = this.start([
      'push',
      '--dry-run',
      '--porcelain',
      '--recurse-submodules=no',
      ...createOnlyOptions(ref),
      this.remote as string,
      `${hash}:${ref}`,
    ]);
    if (status === 0) return 'pushable';
    // The porcelain marks with `!` a ref the remote answered for and that this push may not move; without that line,
    // git got no answer about the ref.
    const refused = out
      .toString()
      .split('\n')
      .some((line) => line.startsWith(`!\t${hash}:${ref}\t`));
    return refused ? 'taken' : 'unreachable';
  }
}
