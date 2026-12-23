import type { GateJob, GateRun } from '../domain/gate-runs.js';
import type { CiRuns } from '../domain/ports.js';

/** A run held in memory, with the conclusion and the jobs of each of its attempts. */
export interface HeldRun extends GateRun {
  readonly workflow: string;
  /** The conclusions of the attempts before the latest. */
  readonly earlier: readonly (string | null)[];
  readonly jobs: readonly GateJob[];
}

/** `CiRuns` over a list of runs. */
export class InMemoryCi implements CiRuns {
  constructor(private readonly held: readonly HeldRun[]) {}

  async runs(workflow: string, from: string, to: string): Promise<readonly GateRun[]> {
    return this.held
      .filter((run) => run.workflow === workflow)
      .filter(({ createdAt }) => {
        const day = createdAt.slice(0, 10);
        return day >= from && day <= to;
      })
      .map(({ id, sha, repository, branch, event, createdAt, updatedAt, status, conclusion, attempts }) => ({
        id,
        sha,
        repository,
        branch,
        event,
        createdAt,
        updatedAt,
        status,
        conclusion,
        attempts,
      }));
  }

  async conclusion(run: string, attempt: number): Promise<string | null> {
    const { conclusion, earlier } = this.of(run);
    return [...earlier, conclusion][attempt - 1]!;
  }

  async jobs(run: string): Promise<readonly GateJob[]> {
    return this.of(run).jobs;
  }

  private of(run: string): HeldRun {
    return this.held.find(({ id }) => id === run)!;
  }
}
