import type { Progress, Stage, Waiting } from '../domain/ports.js';

/** `Progress` that keeps the phases and the waits it is told, in order; a wait told again is kept once. */
export class InMemoryProgress implements Progress {
  readonly phases: Stage[] = [];
  readonly waits: Waiting[] = [];

  phase(phase: Stage): void {
    this.phases.push(phase);
  }

  waiting(reason: Waiting): void {
    if (this.waits.at(-1) !== reason) this.waits.push(reason);
  }
}
