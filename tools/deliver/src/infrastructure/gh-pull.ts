import { z } from 'zod';
import type { BuildPull } from '../domain/upstream-ports.js';
import { closedEnvironment, runToEnd, type HostEnvironment } from './host-process.js';

/**
 * The conversation of one pull request over the GitHub client, as `GhForge` calls it: an argv, no shell, the closed
 * environment of `host`. Nothing the client prints is put in an error.
 * source: https://docs.github.com/en/rest/issues/comments
 */
export class GhPull implements BuildPull {
  private readonly path: string;

  constructor(
    repository: string,
    number: number,
    private readonly gh: { readonly program: string; readonly prefix: readonly string[] },
    private readonly cwd: string,
    private readonly host: HostEnvironment,
  ) {
    this.path = `repos/${repository}/issues/${number}/comments`;
  }

  comments(): readonly string[] {
    const pages = z.array(z.array(z.object({ body: z.string() })));
    return pages
      .parse(JSON.parse(this.run('read', ['--paginate', '--slurp', `${this.path}?per_page=100`])))
      .flat()
      .map(({ body }) => body);
  }

  comment(text: string): void {
    this.run('written', ['--method', 'POST', this.path, '-f', `body=${text}`]);
  }

  private run(act: 'read' | 'written', args: readonly string[]): string {
    const { program, prefix } = this.gh;
    const finished = runToEnd(
      program,
      [...prefix, 'api', ...args],
      this.cwd,
      closedEnvironment(this.host, {}),
    );
    if (finished?.status !== 0) throw new Error(`the comments of the pull request could not be ${act}`);
    return finished.out;
  }
}
