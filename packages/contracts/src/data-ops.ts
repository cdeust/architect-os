import { z } from 'zod';
import { RunEventSchema, RunEventTypeSchema, RunSchema, RunStatusSchema } from './run.js';
import { MemoryItemSchema } from './tools.js';
import { UsageRecordSchema } from './broker.js';
import { IdSchema } from './ids.js';
import {
  StepArtifactKindSchema,
  StepEventSchema,
  StepEventTypeSchema,
  StepNameSchema,
  StepPhaseSchema,
  UNNAMED_STEP_ARTIFACT_KINDS,
} from './steps.js';

/** Dimension of the pgvector column declared in data/migrations/0002_memory.sql. */
export const EMBEDDING_DIMENSION = 384;

const RunIdSchema = z.uuid();
const EmbeddingSchema = z.array(z.number()).length(EMBEDDING_DIMENSION);

/**
 * How many items a page of a list holds when its reader names no `limit`: the rows Postgres itself fetches at a time from
 * another server (postgresql.org/docs/current/postgres-fdw.html, `fetch_size`). Not a bound on the list: `next` is there
 * as long as something is left, and the page after it is read with it.
 */
const PAGE_ITEMS = 100;

/** Where the page before ended, as its `next` gave it: a JSON array of the values that order the list. */
const cursorOf = (values: z.ZodType) =>
  z.string().refine((text) => {
    let place: unknown;
    try {
      place = JSON.parse(text);
    } catch {
      // A text that is no JSON names no place, and undefined is none.
    }
    return values.safeParse(place).success;
  }, 'not the `next` of a page of this list');

/** The part of a list a call reads: `limit` items at most, after those of the pages before. */
const pageOf = (cursor: z.ZodType) => ({
  limit: z.number().int().min(1).default(PAGE_ITEMS),
  after: cursorOf(cursor).optional(),
});

/**
 * One page of a list in a total order. `next` is present when the list goes on: given as `after`, it reads the page that
 * follows. What is added between two pages neither moves nor repeats what was there before.
 */
const pageSchema = <Item extends z.ZodType>(item: Item) =>
  z.strictObject({ items: z.array(item), next: z.string().optional() });
export interface Page<Item> {
  items: Item[];
  next?: string;
}

/** Typed operations of the data component. There is no free-form SQL operation. */
export const RunsCreateInputSchema = z.object({
  service: z.string(),
  tool: z.string(),
  input: z.unknown(),
});
export const RunsAppendEventInputSchema = z.object({
  run_id: RunIdSchema,
  type: RunEventTypeSchema,
  payload: z.record(z.string(), z.unknown()).default({}),
});
export const RunsCompleteInputSchema = z.object({
  run_id: RunIdSchema,
  status: RunStatusSchema.exclude(['running']),
  result: z.unknown(),
});
export const RunsGetInputSchema = z.object({ run_id: RunIdSchema });
export const RunsEventsInputSchema = z.object({ run_id: RunIdSchema });
export const MemoryInsertInputSchema = z.object({
  content: z.string().min(1),
  tags: z.array(z.string()).default([]),
  embedding: EmbeddingSchema.optional(),
});
export const MemorySearchInputSchema = z.object({
  query: z.string(),
  embedding: EmbeddingSchema.optional(),
  // The newest first, by the time each was stored; with an embedding, the closest first. The identifier parts equals.
  ...pageOf(z.tuple([z.string(), z.uuid()])),
});

/**
 * The layer a usage record measures (docs/design/platform-v3-srt.md, §2, Mesure du coût): `broker`, what passes through
 * the broker, stamped by the gateway that forwards its records; `client`, the context tokens of the client, from the M1
 * hook of brick 1c. M2 sums both.
 */
export const UsageLayerSchema = z.enum(['broker', 'client']);
export type UsageLayer = z.infer<typeof UsageLayerSchema>;

/** One usage record as the registry keeps it: the record of the broker and its layer. Append-only. */
export const UsageAppendInputSchema = UsageRecordSchema.extend({ layer: UsageLayerSchema });
export type UsageAppendInput = z.infer<typeof UsageAppendInputSchema>;

/** The sums of M2, per task, layer and model, for one task or all, a page at a time, in the order of these three. */
export const UsageAggregateInputSchema = z.strictObject({
  task: UsageRecordSchema.shape.task.optional(),
  ...pageOf(z.tuple([z.string(), UsageLayerSchema, z.string().nullable()])),
});
const Sum = z.number().int().nonnegative();
/** One group of M2. `model` is absent for the answers that named none (an error before the model was known). */
export const UsageAggregateRowSchema = z.strictObject({
  task: z.string(),
  layer: UsageLayerSchema,
  model: z.string().optional(),
  requests: Sum,
  input_tokens: Sum,
  output_tokens: Sum,
  cache_read_input_tokens: Sum,
  cache_creation_input_tokens: Sum,
});
export type UsageAggregateRow = z.infer<typeof UsageAggregateRowSchema>;

/** Why a task ended (§2, Bornes opérationnelles): done, its deadline, its number of calls, cancelled, an error. */
export const TaskEndingSchema = z.enum(['completed', 'deadline', 'max_calls', 'cancelled', 'error']);
export type TaskEnding = z.infer<typeof TaskEndingSchema>;

export const TasksOpenInputSchema = z.strictObject({
  task: IdSchema,
  client: z.string().min(1),
  profile: z.string().min(1),
  deadline_at: z.iso.datetime(),
});
export const TasksEndInputSchema = z.strictObject({ task: IdSchema, ending: TaskEndingSchema });
export const TasksGetInputSchema = z.strictObject({ task: IdSchema });
/** A task of the registry; `ended_at` and `ending` are absent while it is open. */
export const TaskRecordSchema = z.strictObject({
  task: z.string(),
  client: z.string(),
  profile: z.string(),
  opened_at: z.iso.datetime(),
  deadline_at: z.iso.datetime(),
  ended_at: z.iso.datetime().optional(),
  ending: TaskEndingSchema.optional(),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

/** A Step of a run (orchestration §15, step A): the run is the identifier of the run that plays it. */
const StepKeySchema = z.strictObject({ run: IdSchema, step: StepNameSchema });
export const StepsReserveInputSchema = StepKeySchema;
export const StepsGetInputSchema = StepKeySchema;
export const StepsAppendEventInputSchema = StepKeySchema.extend(StepEventSchema.shape);
/**
 * One artifact, its bytes in base64 (`bytes`; a report is model text: Postgres text refuses U+0000, bytea keeps
 * every byte), whatever their number. A kind of a session or a check carries its name, the others none. The schema of
 * the content of each kind is the port's (packages/sandbox/src/step-store.ts), checked before the call.
 */
export const StepsRecordArtifactInputSchema = StepKeySchema.extend({
  kind: StepArtifactKindSchema,
  name: StepNameSchema.optional(),
  bytes: z.base64(),
}).refine((input) => (input.name === undefined) === UNNAMED_STEP_ARTIFACT_KINDS.includes(input.kind), {
  error: 'a kind of a session or a check carries a name, the others none',
});
const Sha256Schema = z.hex().length(64);
export const StepRecordSchema = z.strictObject({
  run: z.string(),
  step: z.string(),
  reserved_at: z.iso.datetime(),
});
export const StepEventRecordSchema = z.strictObject({
  run: z.string(),
  step: z.string(),
  seq: z.number().int().nonnegative(),
  type: StepEventTypeSchema,
  phase: StepPhaseSchema,
  at: z.iso.datetime(),
});
const StepArtifactFields = {
  kind: StepArtifactKindSchema,
  name: z.string().optional(),
  sha256: Sha256Schema,
  recorded_at: z.iso.datetime(),
};
export const StepArtifactRecordSchema = z.strictObject({
  run: z.string(),
  step: z.string(),
  ...StepArtifactFields,
});
/** A Step as data keeps it: its reservation, its events in order, its artifacts by kind then name, with their bytes. */
export const StepStateSchema = StepRecordSchema.extend({
  events: z.array(StepEventRecordSchema.omit({ run: true, step: true })),
  artifacts: z.array(z.strictObject({ ...StepArtifactFields, bytes: z.base64() })),
});

/**
 * Every operation declares the tables it writes (`writes`) and the tables it reads (`reads`: those of its FROM and JOIN
 * clauses, and those it writes when it returns their rows), schema-qualified when not in `public`. data/sql is checked
 * against both when the statement table loads (data/src/infrastructure/sql-store.ts), and the gateway refuses at each
 * operation of a module a table outside its `writes_tables` (§3, brick 1b.4) or outside its `reads_tables`.
 */
export const DATA_OPS = {
  'runs.create': { input: RunsCreateInputSchema, output: RunSchema, writes: ['runs'], reads: ['runs'] },
  'runs.appendEvent': {
    input: RunsAppendEventInputSchema,
    output: RunEventSchema,
    writes: ['runs', 'run_events'],
    reads: ['runs', 'run_events'],
  },
  'runs.complete': { input: RunsCompleteInputSchema, output: RunSchema, writes: ['runs'], reads: ['runs'] },
  'runs.get': { input: RunsGetInputSchema, output: RunSchema, writes: [], reads: ['runs'] },
  'runs.events': {
    input: RunsEventsInputSchema,
    output: z.array(RunEventSchema),
    writes: [],
    reads: ['runs', 'run_events'],
  },
  'memory.insert': {
    input: MemoryInsertInputSchema,
    output: z.object({ id: z.string() }),
    writes: ['memory.memories'],
    reads: ['memory.memories'],
  },
  'memory.search': {
    input: MemorySearchInputSchema,
    output: pageSchema(MemoryItemSchema),
    writes: [],
    reads: ['memory.memories'],
  },
  'usage.append': {
    input: UsageAppendInputSchema,
    output: z.object({ id: z.string() }),
    writes: ['usage_records'],
    reads: ['usage_records'],
  },
  'tasks.open': {
    input: TasksOpenInputSchema,
    output: TaskRecordSchema,
    writes: ['tasks'],
    reads: ['tasks'],
  },
  'tasks.end': { input: TasksEndInputSchema, output: TaskRecordSchema, writes: ['tasks'], reads: ['tasks'] },
  'tasks.get': { input: TasksGetInputSchema, output: TaskRecordSchema, writes: [], reads: ['tasks'] },
  'steps.reserve': {
    input: StepsReserveInputSchema,
    output: StepRecordSchema,
    writes: ['steps'],
    reads: ['steps'],
  },
  'steps.appendEvent': {
    input: StepsAppendEventInputSchema,
    output: StepEventRecordSchema,
    writes: ['steps', 'step_events'],
    reads: ['steps', 'step_events'],
  },
  'steps.recordArtifact': {
    input: StepsRecordArtifactInputSchema,
    output: StepArtifactRecordSchema,
    writes: ['step_artifacts'],
    reads: ['step_artifacts'],
  },
  'steps.get': {
    input: StepsGetInputSchema,
    output: StepStateSchema,
    writes: [],
    reads: ['steps', 'step_events', 'step_artifacts'],
  },
  'usage.aggregate': {
    input: UsageAggregateInputSchema,
    output: pageSchema(UsageAggregateRowSchema),
    writes: [],
    reads: ['usage_records'],
  },
} as const satisfies Record<
  string,
  { input: z.ZodType; output: z.ZodType; writes: readonly string[]; reads: readonly string[] }
>;
export type DataOpName = keyof typeof DATA_OPS;
export type DataOpInput<Op extends DataOpName> = z.output<(typeof DATA_OPS)[Op]['input']>;
export type DataOpOutput<Op extends DataOpName> = z.output<(typeof DATA_OPS)[Op]['output']>;
export const DATA_OP_NAMES = Object.keys(DATA_OPS) as DataOpName[];

/**
 * Tools the agent of a task may call through the gateway, served by the module that owns them (modules/memory).
 * Each one is a restricted view of one data operation: its input is a subset of that operation's input.
 */
export const INTERNAL_TOOLS = {
  memory_search: {
    owner: 'memory',
    op: 'memory.search',
    description:
      'Search stored memories by text, the newest first, a page at a time. When the answer has `next`, more match: ' +
      'call again with the same query and `after` set to it.',
    input: MemorySearchInputSchema.pick({ query: true, limit: true, after: true }),
  },
  memory_insert: {
    owner: 'memory',
    op: 'memory.insert',
    description: 'Store one memory.',
    input: MemoryInsertInputSchema.pick({ content: true, tags: true }),
  },
} as const;
export type InternalToolName = keyof typeof INTERNAL_TOOLS;
export const INTERNAL_TOOL_NAMES = Object.keys(INTERNAL_TOOLS) as InternalToolName[];
