import type { Clock } from '../domain/ports.js';

/** A longer timer of Node ends at once. source: https://nodejs.org/api/timers.html#settimeoutcallback-delay-args */
const LONGEST_TIMER = 2 ** 31 - 1;

/** `Clock` over a timer: `setTimer` is `setTimeout`, or what a scenario gives in its place. */
export class TimerClock implements Clock {
  constructor(private readonly setTimer: (handler: () => void, milliseconds: number) => unknown) {}

  async sleep(seconds: number): Promise<void> {
    for (let left = seconds * 1000; left > 0; left -= LONGEST_TIMER) {
      await new Promise<void>((resolve) => {
        this.setTimer(resolve, Math.min(left, LONGEST_TIMER));
      });
    }
  }
}
