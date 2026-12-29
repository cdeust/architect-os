import type { Progress, Stage, Waiting } from '../domain/ports.js';

/** `Progress` over a stream: one line per phase, its name, written when it starts; then one per wait that changes. */
export class StreamProgress implements Progress {
  private last: Waiting | undefined;

  constructor(private readonly stream: { write(text: string): unknown }) {}

  phase(phase: Stage): void {
    this.stream.write(`${phase}\n`);
    this.last = undefined;
  }

  waiting(reason: Waiting): void {
    if (reason !== this.last) this.stream.write(`${reason}\n`);
    this.last = reason;
  }
}
