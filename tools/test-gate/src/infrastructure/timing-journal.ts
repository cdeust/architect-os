import { z } from 'zod';
import { jsonText } from './json.js';
import type { Workspace } from './workspace.js';

/**
 * The durations a replay records as it goes, for whoever measures the gate again (replay-limit.json,
 * full-pass-throughput.json): recorded, never judged. Each event is one line appended to the journal beside the receipt
 * (`timings.ndjson` beside `timings.json`), so the bytes a replay writes grow with its events, not with their square as
 * a receipt rewritten whole at each event did (journal 272). The receipt is formed once, from the journal, when the
 * replay ends, whether it ended or threw. A replay discards the timings of an earlier one before anything it does can
 * be refused (`discardTimings`): a replay refused before it opens its journal leaves neither, and one killed leaves its
 * journal and no receipt, which `receiptOf` reads back.
 */
export interface TimingJournal {
  /** Appends one event to the list `list` the journal declared. */
  record(list: string, entry: object): void;
  /** Writes the receipt, atomically, from the journal as it stands. */
  close(): void;
}

/** The journal of the receipt `receipt`: its name with `.ndjson` for `.json`. */
export function journalOf(receipt: string): string {
  return receipt.replace(/\.json$/, '.ndjson');
}

declare const discarded: unique symbol;
/** The name of a receipt whose earlier timings were discarded: the one name `openTimingJournal` takes. */
export type FreshReceipt = string & { readonly [discarded]: true };

/** Removes the receipt `receipt` and its journal, as an earlier replay left them; its name, now fresh. */
export function discardTimings(workspace: Workspace, receipt: string): FreshReceipt {
  workspace.remove(receipt);
  workspace.remove(journalOf(receipt));
  return receipt as FreshReceipt;
}

/**
 * Starts the journal of `receipt` over: its first line holds what every event shares (`header`) and the names of its
 * lists, each one empty in the receipt until an event fills it. Its receipt is fresh: the type requires that the
 * caller discarded the earlier timings first (`discardTimings`).
 */
export function openTimingJournal(
  workspace: Workspace,
  receipt: FreshReceipt,
  header: Readonly<Record<string, unknown>>,
  lists: readonly string[],
): TimingJournal {
  const journal = journalOf(receipt);
  workspace.write(journal, JSON.stringify({ header, lists }) + '\n');
  return {
    record(list, entry) {
      workspace.append(journal, JSON.stringify([list, entry]) + '\n');
    },
    close() {
      const text = workspace.read(journal);
      if (text === null) throw new Error(journal + ' absent');
      workspace.replace(receipt, jsonText(receiptOf(text)));
    },
  };
}

/**
 * The receipt a journal holds: its header, then each list with its events in the order they were appended. An append
 * cut by a kill leaves a last line without its line feed: that line is dropped, since the event it began never ended.
 * A journal without one whole line is empty; any other line that is not an event of a declared list refuses the whole
 * journal: it was not written by one.
 */
export function receiptOf(text: string): Record<string, unknown> {
  // The part after the last line feed: empty when the journal ends a line, the cut event otherwise.
  const [head, ...events] = text.split('\n').slice(0, -1);
  if (head === undefined) throw new Error('journal des durées vide');
  const first = z
    .strictObject({ header: z.record(z.string(), z.unknown()), lists: z.array(z.string()) })
    .safeParse(parsed(head, 1));
  if (!first.success) throw new Error('journal des durées sans en-tête');
  const { header, lists } = first.data;
  const receipt: Record<string, unknown> = { ...header };
  const filled = new Map(lists.map((list) => [list, [] as unknown[]]));
  for (const [list, entries] of filled) receipt[list] = entries;
  const event = z.tuple([z.string(), z.record(z.string(), z.unknown())]);
  events.forEach((line, index) => {
    const read = event.safeParse(parsed(line, index + 2));
    if (!read.success) throw new Error(`journal des durées : ligne ${index + 2} sans événement`);
    const entries = filled.get(read.data[0]);
    if (entries === undefined)
      throw new Error(`journal des durées : ligne ${index + 2} hors des listes déclarées`);
    entries.push(read.data[1]);
  });
  return receipt;
}

function parsed(line: string, number: number): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`journal des durées : ligne ${number} illisible`);
  }
}
