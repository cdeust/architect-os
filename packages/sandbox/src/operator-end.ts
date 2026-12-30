import { writeSync } from 'node:fs';

function tell(text: string) {
  try {
    writeSync(2, text + '\n');
  } catch {
    // The terminal of the operator may be closed by now: what nobody can read must not end the cleanup.
  }
}

export interface OperatorEnd {
  /** Ends the session: the operator asked for it, or the host. */
  readonly stop: AbortController;
  /** Aborted when the operator gives the cleanup up. */
  readonly leave: AbortSignal;
  /**
   * Ends the session, then cleans up. A cleanup that fails, or that the operator gave up, names what may remain and
   * the commands that remove it, and fails the session: what its guest runs in may still be there, and no receipt can
   * say that it was removed.
   */
  cleanUp(work: () => Promise<void>, remains: string, removal: readonly string[]): Promise<void>;
}

/**
 * How the operator ends a session, and gives up its cleanup.
 *
 * One act can send its signal twice: npm passes on the Ctrl-C that the terminal already sent to the whole group, and a
 * closed terminal sends SIGHUP from the kernel and from the shell. Neither the number of signals nor the time between
 * them tells one act from two, so neither is read here. The kind of the act does: Ctrl-C, a closed terminal and `kill`
 * ask the session to stop, as many times as they come, and never touch its cleanup. SIGQUIT (Ctrl-\), which none of
 * them sends, gives the cleanup up.
 */
export function operatorEnd(engine: string, name: string): OperatorEnd {
  const stop = new AbortController(),
    leave = new AbortController();
  const ask = () => {
    stop.abort();
    tell(
      `${engine}_STOPPING: ${name} is being removed. A completed session keeps its result. ` +
        `To leave it behind and lose that result, press Ctrl-\\ or run: kill -QUIT ${process.pid}`,
    );
  };
  const giveUp = () => {
    stop.abort();
    leave.abort();
  };
  const listeners = [
    ['SIGTERM', ask],
    ['SIGINT', ask],
    ['SIGHUP', ask],
    ['SIGQUIT', giveUp],
  ] as const;
  for (const [signal, listener] of listeners) process.on(signal, listener);
  return {
    stop,
    leave: leave.signal,
    async cleanUp(work, remains, removal) {
      stop.abort();
      try {
        await work();
      } catch (error) {
        const code = `${engine}_CLEANUP_${leave.signal.aborted ? 'INTERRUPTED' : 'FAILED'}`;
        tell([`${code}: ${remains} may remain. To remove it:`, ...removal].join('\n  '));
        throw leave.signal.aborted ? Error(code) : error;
      } finally {
        for (const [signal, listener] of listeners) process.off(signal, listener);
      }
    },
  };
}
