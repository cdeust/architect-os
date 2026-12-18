import type { UsageMeter } from '../domain/usage-meter.js';

/** What the meter reads of the journal the proxy appends to: its bytes, under the journal's own lock. */
export interface UsageJournal {
  read(): Buffer;
}

/**
 * The meter over the usage journal of the proxy (`${state}/usage.jsonl` of `spec.json`). The mark is the end of the
 * last whole line: bytes after it were left by a write that did not complete, which the next append cuts before it
 * writes, so the first line written after the mark starts there.
 */
export function journalUsageMeter(journal: UsageJournal): UsageMeter {
  return {
    begin() {
      const mark = journal.read().lastIndexOf(0x0a) + 1;
      return () => {
        const after = journal.read().subarray(mark).toString('utf8');
        const whole = after.slice(0, after.lastIndexOf('\n') + 1);
        return whole.split('\n').slice(0, -1);
      };
    },
  };
}
