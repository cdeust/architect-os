import type { UpstreamRemote } from '../domain/upstream-ports.js';
import { closedGitRun } from './git-repository.js';
import type { HostEnvironment } from './host-process.js';

/**
 * The branch of the maintainer over git, fetched by its address in the checkout of the target, which then holds its
 * commits. No remote is configured, no branch moves, and no credential is given: their repository is public.
 */
export class GitUpstream implements UpstreamRemote {
  constructor(
    private readonly checkout: string,
    private readonly address: string,
    private readonly branch: string,
    private readonly git: string,
    private readonly host: HostEnvironment,
  ) {}

  tip(): string {
    const ref = `refs/heads/${this.branch}`;
    this.run(['fetch', '--quiet', '--no-tags', '--recurse-submodules=no', this.address, ref]);
    return this.run(['rev-parse', '--verify', 'FETCH_HEAD^{commit}']);
  }

  private run(args: string[]): string {
    return closedGitRun(this.git, this.checkout, this.host, args).out.toString().trim();
  }
}
