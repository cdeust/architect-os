import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { quoted, timer } from '@architect-os/sandbox';
import { closedGitOptions, machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import type { PlayTargetCheck, Schedule } from '@architect-os/sandbox/target-checks';
import type { Replay } from '../domain/fork-ports.js';
import type { ReplayedCheck } from '../domain/ports.js';
import { hostFolders } from '../domain/publication.js';
import type { DeclaredCheck } from '../domain/target.js';
import { runToEndBytes } from './host-process.js';

/** The interruptions of the operator, as a process gives them. */
export interface Interruptions {
  on(signal: 'SIGINT' | 'SIGTERM', handler: () => void): unknown;
  off(signal: 'SIGINT' | 'SIGTERM', handler: () => void): unknown;
}

/**
 * `Replay` in the delivery worktree itself: it is put at the published commit, detached, for the time of the checks, then
 * back on its branch. The dependencies the project installed there stay in place, at the paths they name (a virtual
 * environment names its own), which no copy of the worktree could promise; the folders of the host are gone from it. An
 * interruption ends the running check, and the worktree goes back all the same.
 */
export class WorktreeReplay implements Replay {
  constructor(
    private readonly worktree: string,
    private readonly git: string,
    private readonly check: PlayTargetCheck,
    private readonly stderr: { write(text: string): unknown },
    private readonly interruptions: Interruptions,
  ) {}

  async play(commit: string, checks: readonly DeclaredCheck[]): Promise<readonly ReplayedCheck[]> {
    const back = this.position();
    this.run(['checkout', '--quiet', '--detach', commit]);
    try {
      this.requireAlone();
      return await this.playAll(checks);
    } finally {
      this.run(['checkout', '--quiet', ...back, '--']);
    }
  }

  private async playAll(checks: readonly DeclaredCheck[]): Promise<ReplayedCheck[]> {
    const interruption = new AbortController();
    const { signal } = interruption;
    const interrupt = (): void => interruption.abort();
    const schedule: Schedule = (fire, ms) => {
      signal.addEventListener('abort', fire);
      return timer(fire, ms);
    };
    this.interruptions.on('SIGINT', interrupt);
    this.interruptions.on('SIGTERM', interrupt);
    try {
      const played: ReplayedCheck[] = [];
      for (const check of checks) {
        // After an interruption every check left is reported stopped, not played: none is missing from the answer.
        played.push(
          signal.aborted
            ? { name: check.name, passed: false, stopped: true, durationSeconds: 0 }
            : await this.playOne(check, schedule),
        );
      }
      return played;
    } finally {
      this.interruptions.off('SIGINT', interrupt);
      this.interruptions.off('SIGTERM', interrupt);
    }
  }

  private async playOne(declared: DeclaredCheck, schedule: Schedule): Promise<ReplayedCheck> {
    const { name, command, limitSeconds } = declared;
    const report = await this.check({ name, command: [...command], limitSeconds }, schedule);
    const { passed, stopped, durationSeconds, output } = report;
    // What a command printed is shown escaped: a terminal would obey a sequence it holds.
    if (!passed) this.stderr.write(`${name}: ${quoted(output)}\n`);
    return { name, passed, stopped, durationSeconds };
  }

  /** What `git checkout` takes to come back: the branch, or the commit of a detached head. */
  private position(): string[] {
    const branch = this.start(['symbolic-ref', '--quiet', '--short', 'HEAD']);
    if (branch.status === 0) return [branch.out.toString().trim()];
    return ['--detach', this.run(['rev-parse', '--verify', 'HEAD^{commit}'])];
  }

  /** Git leaves on disk the files it ignores: under a folder of ours, one would be read by a check and never published. */
  private requireAlone(): void {
    const kept = hostFolders().find((folder) =>
      lstatSync(join(this.worktree, folder), { throwIfNoEntry: false }),
    );
    if (kept !== undefined) {
      throw new Error(`the worktree keeps ignored files under ${kept}/: remove them, they are not published`);
    }
  }

  private run(args: readonly string[]): string {
    const { status, out } = this.start(args);
    if (status !== 0) {
      throw new Error(
        `git ${args[0]} exited with code ${status}: the worktree may be left at the published commit`,
      );
    }
    return out.toString().trim();
  }

  private start(args: readonly string[]) {
    const finished = runToEndBytes(
      this.git,
      [...closedGitOptions(), ...args],
      this.worktree,
      machineIndependentGitEnvironment(),
    );
    if (finished === undefined) throw new Error('git could not be run to its end');
    return finished;
  }
}
