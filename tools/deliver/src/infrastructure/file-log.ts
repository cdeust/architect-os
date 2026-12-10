import { StateJournal } from '@architect-os/sandbox/state-journal';
import { z } from 'zod';
import { openIntents, type LogRecord } from '../domain/intents.js';
import type { DeliveryEntry, DeliveryIntent, DeliveryLog } from '../domain/ports.js';

/** The entry as one line of JSON, without its line break. */
export function entryLine(entry: DeliveryEntry): string {
  return JSON.stringify(entry);
}

/** The intent as one line of JSON, without its line break: the effect under `intent`, then what binds it. */
export function intentLine({ effect, step, hash, admission, target }: DeliveryIntent): string {
  return JSON.stringify({ intent: effect, step, hash, admission, target });
}

// The schemas are built when a read needs them, inside functions: a schema at module level is evaluated once, when the
// file is loaded, and the mutation run would replay the whole suite for each of its mutants.

/** An intent, whole: its effect under `intent`, then what binds it, and no other key. */
function intentSchema() {
  const text = z.string().min(1);
  const effect = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('push'), branch: text }),
    z.strictObject({ kind: z.literal('pull request'), head: text, base: text, body: text }),
    z.strictObject({ kind: z.literal('delete'), branch: text }),
  ]);
  return z
    .strictObject({ intent: effect, step: text, hash: text, admission: text, target: text })
    .transform(({ intent, ...binding }): LogRecord => ({ intent: { ...binding, effect: intent } }));
}

/**
 * An entry, of which the reading keeps the step alone. One written before the entries named their step has none: it
 * stays readable, and closes nothing.
 */
function entrySchema() {
  return (
    z
      .looseObject({ outcome: z.enum(['delivered', 'ready', 'stopped']), step: z.string().min(1).optional() })
      // An entry without a step reads as `{ step: undefined }`, which no step equals: it closes nothing.
      .transform(({ step }): LogRecord => ({ entry: { step } }))
  );
}

/** What a line holds, read as JSON; a line that is not JSON throws, with its number and nothing of what it holds. */
function parsed(line: string, number: number): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`the delivery log holds a line that is not JSON: line ${number}`);
  }
}

/**
 * The records of the bytes of a log, line by line. What follows the last line break is no line: a write that did not
 * complete, whose effect was therefore not attempted. A line that holds the key `intent` is an intent and nothing
 * else; any other is an entry. A complete line that is not JSON, or is JSON but neither, throws, with its number and
 * nothing of what it holds: it is never skipped.
 */
export function logRecords(bytes: Uint8Array): LogRecord[] {
  const lines = new TextDecoder('utf-8').decode(bytes).split('\n').slice(0, -1);
  const [intent, entry] = [intentSchema(), entrySchema()];
  return lines.map((line, index) => {
    const json = parsed(line, index + 1);
    // `Object` boxes a number, a text or a boolean, and gives null an empty object: none holds `intent`.
    const isIntent = Object.hasOwn(Object(json), 'intent');
    const read = (isIntent ? intent : entry).safeParse(json);
    if (!read.success) {
      throw new Error(
        `the delivery log holds a line that is neither an intent nor an entry: line ${index + 1}`,
      );
    }
    return read.data;
  });
}

/** Persistent delivery records, retained in the host state of the admitted root. */
export class FileLog implements DeliveryLog {
  private readonly journal: StateJournal;

  constructor(template: string, runtimeRoot: string | undefined) {
    this.journal = new StateJournal(runtimeRoot, template);
  }

  intend(intent: DeliveryIntent): void {
    this.write(intentLine(intent));
  }

  append(entry: DeliveryEntry): void {
    this.write(entryLine(entry));
  }

  interrupted(step: string): readonly DeliveryIntent[] {
    return openIntents(logRecords(this.journal.read()), step);
  }

  /**
   * One line, after what a write that did not complete may have left: the line never joins it. The log is one file
   * for every delivery of the host: the cut and the append are one act under its lock (`StateJournal.appendLine`).
   */
  private write(line: string): void {
    this.journal.appendLine(line);
  }
}
