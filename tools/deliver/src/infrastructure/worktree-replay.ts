import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { quoted, timer } from '@architect-os/sandbox';
import { closedGitOptions, machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import type { PlayTargetCheck, Schedule } from '@architect-os/sandbox/target-checks';
import { loopPaths } from '../domain/loop-paths.js';
import type { DeclaredCheck, Replay, ReplayedCheck } from '../domain/upstream-ports.js';
import type { Preparation } from '../domain/target.js';
import { closedEnvironment, runToEndBytes, type HostEnvironment } from './host-process.js';

/** Ctrl-C, a request to end, and the terminal that is closed. */
type Interruption = 'SIGINT' | 'SIGTERM' | 'SIGHUP';

/** The interruptions of the process, as it gives them. */
export interface Interruptions {
  on(signal: Interruption, handler: () => void): unknown;
  off(signal: Interruption, handler: () => void): unknown;
}

/**
 * `Replay` in a linked worktree of the target: it is put at the commit to propose, detached, for the time of the checks,
 * then back where it was. The dependencies the project installed there stay in place, at the paths they name; the files
 * of the loop are gone from it. An interruption ends the running check, and the worktree goes back all the same: the host
 * listens from before the worktree moves until it is back.
 */
export class WorktreeReplay implements Replay {
  constructor(
    private readonly worktree: string,
    private readonly git: string,
    private readonly check: PlayTargetCheck,
    private readonly stderr: { write(text: string): unknown },
    private readonly interruptions: Interruptions,
    /** What installs the project at the commit, before its checks. */
    private readonly prepare: Preparation | undefined,
    private readonly host: HostEnvironment,
  ) {}

  async play(commit: string, checks: readonly DeclaredCheck[]): Promise<readonly ReplayedCheck[]> {
    const back = this.position();
    const interruption = new AbortController();
    const interrupt = (): void => interruption.abort();
    const names: readonly Interruption[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    for (const name of names) this.interruptions.on(name, interrupt);
    try {
      return await this.playAt(commit, back, checks, interruption.signal);
    } finally {
      for (const name of names) this.interruptions.off(name, interrupt);
    }
  }

  private async playAt(
    commit: string,
    back: readonly string[],
    checks: readonly DeclaredCheck[],
    interrupted: AbortSignal,
  ): Promise<readonly ReplayedCheck[]> {
    try {
      this.run(['checkout', '--quiet', '--detach', commit]);
      this.installProject();
      this.requireAlone();
      const played: ReplayedCheck[] = [];
      for (const check of checks) {
        // After an interruption every check left is reported stopped, not played: none is missing from the answer.
        played.push(
          interrupted.aborted
            ? { name: check.name, passed: false, stopped: true, durationSeconds: 0 }
            : await this.playOne(check, interrupted),
        );
      }
      return played;
    } finally {
      this.run(['checkout', '--quiet', ...back, '--']);
    }
  }

  /**
   * The commands of the target, outside any sandbox: they fill a folder outside the checkout, from the network. They are
   * code of the project, so this host must hold no secret; the names they are given are a closed list. What they change
   * in a file of the project would be tested and never proposed.
   */
  private installProject(): void {
    for (const [program = '', ...args] of this.prepare?.commands ?? []) {
      const finished = runToEndBytes(program, args, this.worktree, closedEnvironment(this.host, {}));
      if (finished?.status === 0) continue;
      this.stderr.write(`${program}: ${quoted(finished?.err.toString() ?? 'not run to its end')}\n`);
      throw new Error('the project could not be prepared: no check was played');
    }
    if (this.run(['diff', '--name-only', 'HEAD', '--']) !== '')
      throw new Error('the preparation changed files of the project: no check was played');
  }

  private async playOne(declared: DeclaredCheck, interrupted: AbortSignal): Promise<ReplayedCheck> {
    const { name, command, limitSeconds } = declared;
    const schedule: Schedule = (fire, ms) => {
      // The sandbox took a moment to start: what was asked meanwhile holds.
      if (interrupted.aborted) fire();
      interrupted.addEventListener('abort', fire);
      return timer(fire, ms);
    };
    const report = await this.check({ name, command: [...command], limitSeconds }, schedule);
    const { passed, stopped, durationSeconds, output } = report;
    // What a command printed is shown escaped: a terminal would obey a sequence it holds. After an interruption the
    // terminal may be gone, and a write to it would end the host before the worktree is back.
    if (!passed && !interrupted.aborted) this.stderr.write(`${name}: ${quoted(output)}\n`);
    return { name, passed, stopped, durationSeconds };
  }

  /** What `git checkout` takes to come back: the branch, or the commit of a detached head. */
  private position(): string[] {
    // The whole reference: `--short` says `heads/<name>` when a tag bears that name, which git checks out detached.
    const branch = this.start(['symbolic-ref', '--quiet', 'HEAD']);
    if (branch.status === 0) return [branch.out.toString().trim().slice('refs/heads/'.length)];
    return ['--detach', this.run(['rev-parse', '--verify', 'HEAD^{commit}'])];
  }

  /** Git leaves on disk the files it ignores: at a path of the loop, one would be read by a check and never proposed. */
  private requireAlone(): void {
    const kept = loopPaths().find((path) => lstatSync(join(this.worktree, path), { throwIfNoEntry: false }));
    if (kept !== undefined) {
      throw new Error(`the worktree keeps ignored files at ${kept}: remove them, they are not proposed`);
    }
  }

  private run(args: readonly string[]): string {
    const { status, out } = this.start(args);
    if (status !== 0) {
      throw new Error(
        `git ${args[0]} exited with code ${status}: the worktree may be left at the commit to propose`,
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
