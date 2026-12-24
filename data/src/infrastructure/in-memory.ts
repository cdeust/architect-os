import { createHash, randomUUID } from 'node:crypto';
import type { DataOpInput, DataOpName, MemoryItem, Run, RunEvent } from '@architect-os/contracts';
import { DataError } from '../domain/errors.js';
import type { DataStore } from '../domain/ports.js';

interface StoredMemory extends MemoryItem {
  embedding?: number[] | undefined;
  /** When it was stored, to the microsecond as Postgres keeps it; this process reads milliseconds. */
  at: string;
}

/** One page of rows already in order and already after the place asked for, as the SQL store gives it. */
function pageOf<Row, Item, Place>(
  rows: readonly Row[],
  limit: number,
  itemOf: (row: Row) => Item,
  placeOf: (row: Row) => Place,
): { items: Item[]; next?: Place } {
  const given = rows.slice(0, limit);
  const items = given.map(itemOf);
  return rows.length > limit ? { items, next: placeOf(given.at(-1)!) } : { items };
}

const compare = <T extends string | number>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);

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
    'runs.events': ({ run_id, limit, after }) =>
      pageOf(
        (this.eventLog.get(this.run(run_id).id) ?? []).filter((e) => after === undefined || e.seq > after),
        limit,
        (e) => ({ ...e }),
        (e) => e.seq,
      ),
    'memory.insert': ({ content, tags, embedding }) => {
      const id = randomUUID();
      this.memories.push({ id, content, tags, score: 0, embedding, at: now().replace('Z', '000Z') });
      return { id };
    },
    'memory.search': ({ query, embedding: wanted, limit, after }) => {
      const itemOf = ({ id, content, tags, score }: MemoryItem): MemoryItem => ({ id, content, tags, score });
      if (wanted !== undefined) {
        const place = after as { distance: number; id: string } | undefined;
        const near = this.memories
          .filter((memory) => memory.embedding !== undefined)
          .map((memory) => ({ ...memory, distance: 1 - cosine(wanted, memory.embedding!) }))
          .map((memory) => ({ ...memory, score: 1 - memory.distance }));
        const order = (a: Near, b: Near) => compare(a.distance, b.distance) || compare(a.id, b.id);
        return pageOf(
          near.filter((memory) => place === undefined || order(memory, place) > 0).sort(order),
          limit,
          itemOf,
          ({ distance, id }) => ({ distance, id }),
        );
      }
      const place = after as { at: string; id: string } | undefined;
      const needle = query.toLowerCase();
      const newest = (a: Stored, b: Stored) => compare(b.at, a.at) || compare(b.id, a.id);
      return pageOf(
        this.memories
          .filter((memory) => memory.content.toLowerCase().includes(needle))
          .filter((memory) => place === undefined || newest(memory, place) > 0)
          .sort(newest),
        limit,
        (memory) => itemOf({ ...memory, score: 1 }),
        ({ at, id }) => ({ at, id }),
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
          ephemeral_5m_input_tokens: 0,
          ephemeral_1h_input_tokens: 0,
        };
        group.requests += 1;
        for (const field of TOKEN_FIELDS) group[field] += record[field] ?? 0;
        groups.set(key, group);
      }
      const order = (a: GroupPlace, b: GroupPlace) =>
        byteOrder(a.task, b.task) || byteOrder(a.layer, b.layer) || byteOrder(a.model, b.model);
      return pageOf(
        [...groups.values()].filter((group) => after === undefined || order(group, after) > 0).sort(order),
        limit,
        (group) => group,
        (group) => ({ task: group.task, layer: group.layer, model: group.model ?? null }),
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
          .sort((a, b) => byteOrder(a.kind, b.kind) || byteOrder(a.name, b.name))
          .map(({ bytes: _bytes, ...record }) => record),
      };
    },
    'steps.readArtifact': ({ run, step, kind, name }) => {
      const artifact = this.steps
        .get(stepKey(run, step))
        ?.artifacts.find((held) => held.kind === kind && held.name === name);
      if (artifact === undefined) throw new DataError('NOT_FOUND', 'steps.readArtifact: no such record');
      return { run, step, ...artifact };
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

function now(): string {
  return new Date().toISOString();
}

const TOKEN_FIELDS = [
  'input_tokens',
  'output_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
  'ephemeral_5m_input_tokens',
  'ephemeral_1h_input_tokens',
] as const;

/** One group of usage.aggregate, as UsageAggregateRowSchema of the contracts gives it. */
type UsageGroup = Pick<DataOpInput<'usage.append'>, 'task' | 'layer' | 'model'> &
  Record<(typeof TOKEN_FIELDS)[number] | 'requests', number>;

/**
 * The sort key of a value: the ORDER BY ... COLLATE "C" NULLS FIRST of sql/usage.aggregate.sql. An absent value is the
 * empty key; a present one is its UTF-8 bytes after the byte 1, so that it sorts after the absent one, an empty string
 * included, and bytewise among the others.
 */
const sortKey = (value: string | null | undefined): Buffer =>
  value === undefined || value === null ? Buffer.alloc(0) : Buffer.from(`\u0001${value}`);

const byteOrder = (a: string | null | undefined, b: string | null | undefined): number =>
  Buffer.compare(sortKey(a), sortKey(b));

/** What orders the memories: by similarity, and by text. */
type Near = Pick<StoredMemory, 'id'> & { distance: number };
type Stored = Pick<StoredMemory, 'id' | 'at'>;
/** What orders the groups of usage.aggregate. */
interface GroupPlace {
  task: string;
  layer: string;
  model?: string | null | undefined;
}

/** One key per Step of a run: the JSON of the pair, so that no run and step can make the key of another pair. */
const stepKey = (run: string, step: string): string => JSON.stringify([run, step]);

type StepState = import('@architect-os/contracts').DataOpOutput<'steps.get'>;
type StoredArtifact = StepState['artifacts'][number] & { bytes: string };
type StoredStep = Omit<StepState, 'artifacts'> & { artifacts: StoredArtifact[] };

/** A task of the registry (TaskRecordSchema of the contracts). */
type TaskRecord = import('@architect-os/contracts').DataOpOutput<'tasks.get'>;
