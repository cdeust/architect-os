import { createHash, randomUUID } from 'node:crypto';
import type { DataOpInput, DataOpName, MemoryItem, Page, Run, RunEvent } from '@architect-os/contracts';
import { DataError } from '../domain/errors.js';
import type { DataStore } from '../domain/ports.js';

interface StoredMemory extends MemoryItem {
  embedding?: number[] | undefined;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** In-memory DataStore: the same operations and named failures as the SQL store, kept in this process. */
export class InMemoryDataStore implements DataStore {
  private readonly runs = new Map<string, Run>();
  private readonly eventLog = new Map<string, RunEvent[]>();
  private readonly memories: StoredMemory[] = [];

  private run(runId: string): Run {
    const run = this.runs.get(runId);
    if (run === undefined) throw new DataError('NOT_FOUND', `run ${runId} not found`);
    return run;
  }

  private readonly handlers: { [Op in DataOpName]: (input: DataOpInput<Op>) => unknown } = {
    'runs.create': ({ service, tool, input }) => {
      const run: Run = { id: randomUUID(), service, tool, input, status: 'running', created_at: now() };
      this.runs.set(run.id, run);
      this.eventLog.set(run.id, []);
      return { ...run };
    },
    'runs.appendEvent': ({ run_id, type, payload }) => {
      const log = this.eventLog.get(this.run(run_id).id) ?? [];
      const event: RunEvent = { seq: log.length, run_id, type, payload, at: now() };
      log.push(event);
      return { ...event };
    },
    'runs.complete': ({ run_id, status, result }) => {
      const run = this.run(run_id);
      if (run.status !== 'running')
        throw new DataError('INVALID_OPERATION', `run ${run_id} is already ${run.status}`);
      const completed: Run = { ...run, status, result, completed_at: now() };
      this.runs.set(run_id, completed);
      return { ...completed };
    },
    'runs.get': ({ run_id }) => ({ ...this.run(run_id) }),
    'runs.events': ({ run_id }) => (this.eventLog.get(this.run(run_id).id) ?? []).map((e) => ({ ...e })),
    'memory.insert': ({ content, tags, embedding }) => {
      const id = randomUUID();
      this.memories.push({ id, content, tags, score: 0, embedding });
      return { id };
    },
    'memory.search': ({ query, embedding: wanted, limit, after }) => {
      const needle = query.toLowerCase();
      const scored: MemoryItem[] = [];
      for (const { embedding, ...item } of this.memories) {
        if (wanted !== undefined && embedding !== undefined)
          scored.push({ ...item, score: cosine(wanted, embedding) });
        else if (wanted === undefined && item.content.toLowerCase().includes(needle))
          scored.push({ ...item, score: 1 });
      }
      const from = cursorFrom<readonly [string, string]>(after);
      // What Postgres says of a place that is no number, or no time (sql/operations.json, `errors`).
      if (from !== undefined && Number.isNaN(Number(from[0])))
        throw new DataError('INVALID_OPERATION', 'memory.search: invalid operation');
      // The newest first, or the closest first: the greatest rank first, then the identifier, as the two statements do.
      const rank = (item: MemoryItem, at: number) => (wanted === undefined ? at : item.score);
      return pageFrom(
        scored.map((item, at) => ({ item, cursor: [String(rank(item, at)), item.id] as const })),
        ([a, one], [b, other]) => Number(b) - Number(a) || byteOrder(one, other),
        limit,
        from,
      );
    },
    'usage.append': (record) => {
      this.usage.push({ ...record });
      return { id: randomUUID() };
    },
    'usage.aggregate': ({ task, limit, after }) => {
      const groups = new Map<string, UsageGroup>();
      for (const record of this.usage) {
        if (task !== undefined && record.task !== task) continue;
        const key = JSON.stringify([record.task, record.layer, record.model ?? null]);
        const group = groups.get(key) ?? {
          task: record.task,
          layer: record.layer,
          ...(record.model === undefined ? {} : { model: record.model }),
          requests: 0,
          input_tokens: 0,
          output_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        };
        group.requests += 1;
        for (const field of TOKEN_FIELDS) group[field] += record[field] ?? 0;
        groups.set(key, group);
      }
      return pageFrom(
        [...groups.values()].map((item) => ({ item, cursor: usageKey(item) })),
        ([taskA, layerA, modelA], [taskB, layerB, modelB]) =>
          byteOrder(taskA, taskB) || byteOrder(layerA, layerB) || byteOrder(modelA, modelB),
        limit,
        cursorFrom(after),
      );
    },
    'tasks.open': ({ task, client, profile, deadline_at }) => {
      if (this.tasks.has(task)) throw new DataError('INVALID_OPERATION', 'tasks.open: invalid operation');
      const record: TaskRecord = { task, client, profile, opened_at: now(), deadline_at };
      this.tasks.set(task, record);
      return { ...record };
    },
    'tasks.end': ({ task, ending }) => {
      const record = this.task('tasks.end', task);
      if (record.ending !== undefined)
        throw new DataError('INVALID_OPERATION', 'tasks.end: invalid operation');
      const ended: TaskRecord = { ...record, ended_at: now(), ending };
      this.tasks.set(task, ended);
      return { ...ended };
    },
    'tasks.get': ({ task }) => ({ ...this.task('tasks.get', task) }),
    'steps.reserve': ({ run, step }) => {
      const key = stepKey(run, step);
      if (this.steps.has(key)) throw new DataError('INVALID_OPERATION', 'steps.reserve: invalid operation');
      const state: StoredStep = { run, step, reserved_at: now(), events: [], artifacts: [] };
      this.steps.set(key, state);
      return { run, step, reserved_at: state.reserved_at };
    },
    'steps.appendEvent': ({ run, step, type, phase }) => {
      // On Postgres the UPDATE that takes the number finds no row: nothing is returned (sql/steps.append-event.sql).
      const state = this.step(run, step, 'steps.appendEvent: no such record');
      const event = { seq: state.events.length, type, phase, at: now() };
      state.events.push(event);
      return { run, step, ...event };
    },
    'steps.recordArtifact': ({ run, step, kind, name, bytes: encoded }) => {
      const state = this.step(run, step, 'steps.recordArtifact: not found');
      if (state.artifacts.some((a) => a.kind === kind && a.name === name))
        throw new DataError('INVALID_OPERATION', 'steps.recordArtifact: invalid operation');
      const bytes = Buffer.from(encoded, 'base64');
      const artifact: StoredArtifact = {
        kind,
        ...(name === undefined ? {} : { name }),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        recorded_at: now(),
        bytes: bytes.toString('base64'),
      };
      state.artifacts.push(artifact);
      const { bytes: _bytes, ...record } = artifact;
      return { run, step, ...record };
    },
    'steps.get': ({ run, step }) => {
      const state = this.steps.get(stepKey(run, step));
      if (state === undefined) throw new DataError('NOT_FOUND', 'steps.get: no such record');
      return {
        run,
        step,
        reserved_at: state.reserved_at,
        events: state.events.map((event) => ({ ...event })),
        artifacts: [...state.artifacts]
          // Every artifact of a kind has a name, or none has.
          .sort((a, b) => byteOrder(a.kind, b.kind) || byteOrder(String(a.name), String(b.name)))
          .map((artifact) => ({ ...artifact })),
      };
    },
  };

  /** Nothing of a Step changes once written (migrations/0006_steps.sql on Postgres). */
  private readonly steps = new Map<string, StoredStep>();

  /** A Step known to the store; an unknown one is NOT_FOUND, with the message the SQL store gives for the operation. */
  private step(run: string, step: string, unknown: string): StoredStep {
    const state = this.steps.get(stepKey(run, step));
    if (state === undefined) throw new DataError('NOT_FOUND', unknown);
    return state;
  }

  /** Append-only: no handler changes or removes a record (migrations/0004_usage_records.sql on Postgres). */
  private readonly usage: DataOpInput<'usage.append'>[] = [];
  /** A task ends once (migrations/0005_tasks.sql on Postgres). */
  private readonly tasks = new Map<string, TaskRecord>();

  private task(op: string, task: string): TaskRecord {
    const record = this.tasks.get(task);
    if (record === undefined) throw new DataError('NOT_FOUND', `${op}: no such record`);
    return record;
  }

  async execute<Op extends DataOpName>(op: Op, input: DataOpInput<Op>): Promise<unknown> {
    return (this.handlers[op] as (input: DataOpInput<Op>) => unknown)(input);
  }
}

/** The values that order usage.aggregate. */
const usageKey = ({ task, layer, model }: UsageGroup): readonly [string, string, string | null] => [
  task,
  layer,
  model ?? null,
];

/** The place a cursor names; the contract refused one that is not the JSON of its values (data-ops.ts, `cursorOf`). */
const cursorFrom = <Cursor>(after: string | undefined): Cursor | undefined =>
  after === undefined ? undefined : (JSON.parse(after) as Cursor);

/** The page of `limit` items after the place `from`, in the order of their cursors. */
function pageFrom<Item, Cursor extends readonly (string | null)[]>(
  listed: { item: Item; cursor: Cursor }[],
  order: (a: Cursor, b: Cursor) => number,
  limit: number,
  from: Cursor | undefined,
): Page<Item> {
  const left = listed
    .filter(({ cursor }) => from === undefined || order(cursor, from) > 0)
    .sort((a, b) => order(a.cursor, b.cursor));
  const page = left.slice(0, limit);
  const next = left.length > limit ? { next: JSON.stringify(page.at(-1)!.cursor) } : {};
  return { items: page.map(({ item }) => item), ...next };
}

function now(): string {
  return new Date().toISOString();
}

const TOKEN_FIELDS = [
  'input_tokens',
  'output_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
] as const;

/** One group of usage.aggregate, as UsageAggregateRowSchema of the contracts gives it. */
type UsageGroup = Pick<DataOpInput<'usage.append'>, 'task' | 'layer' | 'model'> &
  Record<(typeof TOKEN_FIELDS)[number] | 'requests', number>;

/**
 * The sort key of a value: the ORDER BY ... COLLATE "C" NULLS FIRST of sql/usage.aggregate.sql. An absent value is the
 * empty key; a present one is its UTF-8 bytes after the byte 1, so that it sorts after the absent one, an empty string
 * included, and bytewise among the others.
 */
const sortKey = (value: string | null): Buffer =>
  value === null ? Buffer.alloc(0) : Buffer.from(`\u0001${value}`);

const byteOrder = (a: string | null, b: string | null): number => Buffer.compare(sortKey(a), sortKey(b));

/** One key per Step of a run: the JSON of the pair, so that no run and step can make the key of another pair. */
const stepKey = (run: string, step: string): string => JSON.stringify([run, step]);

type StepState = import('@architect-os/contracts').DataOpOutput<'steps.get'>;
type StoredArtifact = StepState['artifacts'][number];
type StoredStep = Omit<StepState, 'artifacts'> & { artifacts: StoredArtifact[] };

/** A task of the registry (TaskRecordSchema of the contracts). */
type TaskRecord = import('@architect-os/contracts').DataOpOutput<'tasks.get'>;
