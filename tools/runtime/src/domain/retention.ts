// What the admission keeps of what runs leave, and for how long (docs/design/orchestration-fable-5-2.md §14, « durée de
// garde de `state` et de `cache` »). The durations are policy, read from tools/runtime/admission.json; this module only
// decides. Provenance first, age second: an entry is retired only when the runtime made and recorded it, and its
// recorded age, never the age of a file, then selects it. An entry without provenance is kept, whatever its age.
import type { Below } from '#runtime/domain/root.js';

/** The caches of a root, each a directory `cache/<name>` the admission makes. */
export const CACHE_NAMES = ['npm', 'xdg', 'node'] as const;
export type CacheName = (typeof CACHE_NAMES)[number];

export interface Retention {
  /** How long the step state of an ended run (`state/steps/<id>`) and the record of its end (`state/runs/<id>.json`) stay. */
  readonly stateSeconds: bigint;
  /** How long a cache lives from the creation the admission recorded (`state/caches/<name>.json`). */
  readonly cacheSeconds: Readonly<Record<CacheName, bigint>>;
}

/** The grammar of a run identifier: `r` and six letters or digits, as `mkdtemp` completes the prefix. */
export const RUN_NAME = /^r[A-Za-z0-9]{6}$/;
/** The owner FIFO of a run, its provenance, and its receipt. */
export const OWNER_NAME = 'owner';
export const RECEIPT_NAME = 'admission.json';
/** Where the sessions of a run keep the programs that remove what they may leave (`packages/sandbox/src/runtime-context.ts`). */
export const REMOVAL_NAME = 'removal';
/** What the sweep has set aside, a run or a cache, to remove it out of the way of a command that starts meanwhile. */
export const RETIRED_SUFFIX = '.retired';

export const RUNS_RECORDS: Below = ['state', 'runs'];
export const CACHE_RECORDS: Below = ['state', 'caches'];
export const STEP_STATE: Below = ['state', 'steps'];

export const RUN_RECORD_SCHEMA = 'architect-os-run-end/v1';
export const CACHE_RECORD_SCHEMA = 'architect-os-cache/v1';

/**
 * The record of the end of a run, written when the admission retires it: what it left under `run/<id>` at its end, a
 * lower bound of its peak (a tool may have removed files before the end), and when it was admitted and retired.
 */
export function runRecordText(record: {
  readonly run: string;
  readonly admittedAt: string | undefined;
  readonly endedAt: Date;
  readonly bytes: bigint;
  readonly entries: number;
}): string {
  return `${JSON.stringify({
    schema: RUN_RECORD_SCHEMA,
    run: record.run,
    admittedAt: record.admittedAt ?? null,
    endedAt: record.endedAt.toISOString(),
    bytesAtEnd: record.bytes.toString(),
    entriesAtEnd: record.entries,
  })}\n`;
}

/** The record of the creation of a cache, written just before the admission makes `cache/<name>`. */
export const cacheRecordText = (name: CacheName, createdAt: Date): string =>
  `${JSON.stringify({ schema: CACHE_RECORD_SCHEMA, cache: name, createdAt: createdAt.toISOString() })}\n`;

/** The instant a record of `schema` names under `key`, or none when the text is not such a record. */
export function recordedInstant(text: string | undefined, schema: string, key: string): Date | undefined {
  try {
    const value = JSON.parse(String(text)) as Record<string, unknown>;
    if (value['schema'] !== schema) return undefined;
    // An instant is its own ISO text: a number, a shorter form or anything else is not.
    const instant = new Date(value[key] as string);
    return instant.toISOString() === value[key] ? instant : undefined;
  } catch {
    // Not JSON: no record.
  }
}

/** The admission instant a receipt names, or none. */
export function admittedAtOf(receipt: string | undefined): string | undefined {
  try {
    const value = JSON.parse(String(receipt)) as Record<string, unknown>;
    return typeof value['admittedAt'] === 'string' ? value['admittedAt'] : undefined;
  } catch {
    // Not JSON: unknown.
  }
}

/** Whether `seconds` have passed, strictly, since `since`, at `now`. */
export const expired = (since: Date, now: Date, seconds: bigint): boolean =>
  BigInt(now.getTime() - since.getTime()) > seconds * 1000n;
