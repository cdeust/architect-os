import { openIntents, type LogRecord } from '../domain/intents.js';
import type { DeliveryEntry, DeliveryIntent, DeliveryLog } from '../domain/ports.js';
import type { Journal } from './in-memory-journal.js';

/** `DeliveryLog` that keeps the intents and the entries it is given, in order. */
export class InMemoryLog implements DeliveryLog {
  readonly entries: DeliveryEntry[] = [];
  readonly intents: DeliveryIntent[] = [];
  private readonly records: LogRecord[] = [];
  /** Fault injection: the log cannot record an intent, as a disk that is full or read-only. */
  unwritable = false;

  constructor(private readonly journal: Journal) {}

  intend(intent: DeliveryIntent): void {
    const { effect } = intent;
    this.journal.record('intend', effect.kind, effect.kind === 'pull request' ? effect.head : effect.branch);
    if (this.unwritable) throw new Error('the intent could not be recorded');
    this.intents.push(intent);
    this.records.push({ intent });
  }

  append(entry: DeliveryEntry): void {
    this.journal.record('log', entry.outcome);
    this.entries.push(entry);
    this.records.push({ entry });
  }

  interrupted(step: string): readonly DeliveryIntent[] {
    return openIntents(this.records, step);
  }
}
