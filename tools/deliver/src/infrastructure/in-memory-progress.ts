import type { Progress, Stage, Waiting } from '../domain/ports.js';

/** `Progress` that keeps the phases and the waits it is told, in order; a wait told again in a phase is kept once. */
export class InMemoryProgress implements Progress {
  readonly phases: Stage[] = [];
  readonly waits: Waiting[] = [];
  private last: Waiting | undefined;

  phase(phase: Stage): void {
    this.phases.push(phase);
    this.last = undefined;
  }

  waiting(reason: Waiting): void {
    if (reason !== this.last) this.waits.push(reason);
    this.last = reason;
  }
}
