import type { JudgedDestination } from '../domain/verdict.js';
import type { GateConfig } from './config.js';
import type { Workspace } from './workspace.js';

export interface Output {
  write(text: string): unknown;
}

/** The judged commit, its first parent and its destination, as `GitRepository.judged` gives them. */
export interface Judged {
  readonly head: string;
  readonly firstParent: string | null;
  readonly destination: JudgedDestination;
}

/** What a command of `test-gate` writes with, once the configuration is read. */
export interface GateContext {
  readonly out: Output;
  readonly workspace: Workspace;
  readonly config: GateConfig;
  /** Writes `failure` as the refusal of the gate and returns its exit code. */
  readonly refuse: (failure: string) => number;
}
