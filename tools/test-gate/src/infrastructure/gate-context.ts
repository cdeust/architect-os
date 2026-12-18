import type { DebtInput } from '../domain/debt.js';
import type { Perimeter } from '../domain/mutation.js';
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

/** The scope of a change: the judged commit, the debt registry and the perimeter of rule 5 (gate.ts `mutationScope`). */
export interface ChangeScope {
  readonly judged: Judged;
  readonly debt: DebtInput;
  readonly perimeter: Perimeter;
}

/**
 * What a command of `test-gate` runs with once the configuration is read: its checkout, environment, output and
 * files, the configuration, the refusal it writes, and the scope of the change, derived when the command asks for it.
 */
export interface GateContext {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly out: Output;
  readonly workspace: Workspace;
  readonly config: GateConfig;
  /** Writes `failure` as the refusal of the gate and returns its exit code. */
  readonly refuse: (failure: string) => number;
  readonly scope: () => ChangeScope;
}
