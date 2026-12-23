import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMBEDDING_DIMENSION } from '@architect-os/contracts';
import type { SqlExecutor } from '../../src/infrastructure/sql-store.js';
import { SQL_DIR } from '../../src/main.js';
import { Then, When, scenario, type DataScenario } from './helpers.js';

// The reads by pages (docs/design/journal/427.md): `next` of a page is the `after` of the following one, until none is
// given. Each scenario stores more rows than one page can hold, and counts what the pages held.

interface Page<Item> {
  items: Item[];
  next?: unknown;
}

/** Every page of a read, in order; `between` runs once, after the first page. */
async function pagesOf<Item>(
  data: DataScenario,
  op: string,
  input: Record<string, unknown>,
  between: () => Promise<unknown> = () => Promise.resolve(),
): Promise<Page<Item>[]> {
  const pages: Page<Item>[] = [];
  for (let after: unknown; ;) {
    const page = (await data.store.execute(op, {
      ...input,
      ...(after === undefined ? {} : { after }),
    })) as Page<Item>;
    pages.push(page);
    if (page.next === undefined) return pages;
    assert.notDeepEqual(page.next, after, 'a page must move the place on');
    if (pages.length === 1) await between();
    after = page.next;
  }
}

interface Memory {
  id: string;
  content: string;
  score: number;
}
const insert = async (data: DataScenario, input: Record<string, unknown>): Promise<string> =>
  ((await data.store.execute('memory.insert', { tags: [], ...input })) as { id: string }).id;

When(
  '{int} memories {string} are stored, then read by pages of {int} while one more arrives between two pages',
  async function (count: number, word: string, limit: number) {
    const data = scenario(this);
    const stored: string[] = [];
    for (let at = 0; at < count; at += 1) stored.push(await insert(data, { content: `${word} ${at}` }));
    this.state['stored'] = stored;
    this.state['pages'] = await pagesOf<Memory>(data, 'memory.search', { query: word, limit }, () =>
      insert(data, { content: `${word} late` }),
    );
  },
);

/** A unit vector at an angle of the first axis; two memories out of two share theirs, so that the id settles them. */
const near = (at: number, count: number): number[] => {
  const angle = (Math.floor(at / 2) / count) * (Math.PI / 2);
  return Array.from({ length: EMBEDDING_DIMENSION }, (_, axis) =>
    axis === 0 ? Math.cos(angle) : axis === 1 ? Math.sin(angle) : 0,
  );
};

When(
  '{int} memories {string} with an embedding are stored, then read by similarity by pages of {int}',
  async function (count: number, word: string, limit: number) {
    const data = scenario(this);
    const stored: string[] = [];
    for (let at = count - 1; at >= 0; at -= 1)
      stored.push(await insert(data, { content: `${word} ${at}`, embedding: near(at, count) }));
    await insert(data, { content: `${word} without an embedding` });
    this.state['stored'] = stored;
    this.state['pages'] = await pagesOf<Memory>(data, 'memory.search', {
      query: '',
      embedding: near(0, count),
      limit,
    });
  },
);

Then('the pages held each of the {int} memories exactly once, newest first', function (count: number) {
  const read = (this.state['pages'] as Page<Memory>[]).flatMap((page) => page.items);
  assert.equal(read.length, count);
  assert.deepEqual(new Set(read.map(({ id }) => id)), new Set(this.state['stored'] as string[]));
  // Two memories of one instant are settled by their id: the order of the two halves is that of the clock.
  const half = (memory: Memory) => (Number(memory.content.split(' ')[1]) < count / 2 ? 0 : 1);
  assert.equal(half(read[0]!), 1);
  assert.equal(half(read.at(-1)!), 0);
});

Then('the pages held each of the {int} memories exactly once, nearest first', function (count: number) {
  const read = (this.state['pages'] as Page<Memory>[]).flatMap((page) => page.items);
  assert.equal(read.length, count);
  assert.deepEqual(new Set(read.map(({ id }) => id)), new Set(this.state['stored'] as string[]));
  read.forEach((memory, at) =>
    assert.equal(Math.floor(Number(memory.content.split(' ')[1]) / 2), Math.floor(at / 2), `row ${at}`),
  );
});

When(
  '{int} usage records of {int} tasks are stored, then their groups read by pages of {int}',
  async function (count: number, tasks: number, limit: number) {
    const data = scenario(this);
    const kinds = [
      { layer: 'broker', model: 'm1' },
      { layer: 'client', model: 'm1' },
      { layer: 'broker' },
      { layer: 'broker', model: 'm1' },
    ];
    for (let at = 0; at < count; at += 1)
      await data.store.execute('usage.append', {
        at: '2026-12-23T10:00:00.000Z',
        task: `t${at % tasks}`,
        status: 200,
        input_tokens: 1,
        ...kinds[Math.floor(at / tasks)],
      });
    this.state['pages'] = await pagesOf(data, 'usage.aggregate', { limit });
    this.state['whole'] = await data.store.execute('usage.aggregate', { limit: 1000 });
  },
);

Then(
  'the pages held the {int} groups exactly once, in the order of one page of 1000',
  function (count: number) {
    const read = (this.state['pages'] as Page<unknown>[]).flatMap((page) => page.items);
    const whole = this.state['whole'] as Page<unknown>;
    assert.equal(read.length, count);
    assert.equal(whole.next, undefined);
    assert.deepEqual(read, whole.items);
  },
);

When(
  'a run holds {int} events, then they are read by pages of {int}',
  async function (count: number, limit: number) {
    const data = scenario(this);
    const run = (await data.store.execute('runs.create', { service: 's', tool: 't', input: {} })) as {
      id: string;
    };
    for (let at = 0; at < count; at += 1)
      await data.store.execute('runs.appendEvent', {
        run_id: run.id,
        type: 'worker.started',
        payload: { at },
      });
    this.state['pages'] = await pagesOf(data, 'runs.events', { run_id: run.id, limit });
  },
);

Then(
  'the pages held the events {int} to {int} in order, in {int} pages',
  function (first: number, last: number, pages: number) {
    const read = this.state['pages'] as Page<{ seq: number; payload: { at: number } }>[];
    assert.equal(read.length, pages);
    const seen = read.flatMap((page) => page.items);
    assert.deepEqual(
      seen.map((event) => event.seq),
      Array.from({ length: last - first + 1 }, (_, at) => first + at),
    );
    assert.ok(seen.every((event) => event.payload.at === event.seq));
  },
);

// --- what a page costs on Postgres: the records its scans read, whatever the table holds ---

const connectionOf = (state: Record<string, unknown>): SqlExecutor => {
  assert.ok(state['connection'], 'the postgres data store must be given first');
  return state['connection'] as SqlExecutor;
};

When(
  '{int} usage records of {int} tasks are in the table',
  { timeout: 60_000 },
  async function (count: number, tasks: number) {
    const sql = connectionOf(this.state);
    await sql.query(
      `INSERT INTO usage_records (at, layer, task, status, model, input_tokens)
       SELECT now(), 'broker', 't' || lpad((n % $2::int)::text, 5, '0'), 200, 'm1', 1 FROM generate_series(1, $1::int) n`,
      [count, tasks],
    );
    await sql.query('ANALYZE usage_records', []);
  },
);

When(
  '{int} memories are in the table, one of them with the word {string}',
  { timeout: 60_000 },
  async function (count: number, word: string) {
    const sql = connectionOf(this.state);
    await sql.query(
      `INSERT INTO memory.memories (content, created_at)
       SELECT 'memory ' || n || CASE WHEN n = 7 THEN ' ' || $2::text ELSE '' END, now() + n * interval '1 ms'
       FROM generate_series(1, $1::int) n`,
      [count, word],
    );
    // As autovacuum does: the rows of a trigram index wait in a list, read whole by each search, until a vacuum files them.
    await sql.query('VACUUM (ANALYZE) memory.memories', []);
  },
);

interface PlanNode {
  'Relation Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  'Rows Removed by Filter'?: number;
  'Rows Removed by Index Recheck'?: number;
  Plans?: PlanNode[];
}

Then(
  'the statement {string} with the parameters {string} reads fewer than {int} records of {string}',
  async function (file: string, params: string, bound: number, table: string) {
    const statement = readFileSync(join(SQL_DIR, file), 'utf8');
    const values = (JSON.parse(params) as unknown[]).map((value) =>
      typeof value === 'object' && value !== null ? JSON.stringify(value) : value,
    );
    const { rows } = await connectionOf(this.state).query(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`,
      values,
    );
    const plan = (rows[0]!['QUERY PLAN'] as { Plan: PlanNode }[])[0]!.Plan;
    const read = (node: PlanNode): number =>
      (node['Relation Name'] === table
        ? node['Actual Loops'] *
          (node['Actual Rows'] +
            (node['Rows Removed by Filter'] ?? 0) +
            (node['Rows Removed by Index Recheck'] ?? 0))
        : 0) + (node.Plans ?? []).reduce((sum, child) => sum + read(child), 0);
    assert.ok(read(plan) < bound, `it read ${read(plan)} records: ${JSON.stringify(plan, null, 1)}`);
  },
);
