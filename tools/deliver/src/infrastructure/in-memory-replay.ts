import type { Replay } from '../domain/fork-ports.js';
import type { ReplayedCheck } from '../domain/ports.js';
import type { DeclaredCheck } from '../domain/target.js';
import type { Journal } from './in-memory-journal.js';

/** `Replay` whose checks pass, but the ones a scenario names. */
export class InMemoryReplay implements Replay {
  readonly failing = new Set<string>();

  constructor(private readonly journal: Journal) {}

  async play(commit: string, checks: readonly DeclaredCheck[]): Promise<readonly ReplayedCheck[]> {
    this.journal.record('replay', commit, ...checks.map(({ name }) => name));
    return checks.map(({ name }) => ({
      name,
      passed: !this.failing.has(name),
      stopped: false,
      durationSeconds: 1,
    }));
  }
}
