import assert from 'node:assert/strict';
import { DATA_OPS, type DataOpName } from '@architect-os/contracts';
import { DataOperations } from '../../src/application/operations.js';
import { InMemoryDataStore } from '../../src/infrastructure/in-memory.js';
import { migrate } from '../../src/infrastructure/migrate.js';
import { connectPostgres } from '../../src/infrastructure/pg-pool.js';
import { loadStatementTable, SqlDataStore } from '../../src/infrastructure/sql-store.js';
import { MIGRATIONS_DIR, SQL_DIR } from '../../src/main.js';
import { Given, Then, When, assertMatches, json, scenario, text, type DataWorld } from './helpers.js';

// --- the executor under test: a DataStore adapter or the DataOperations use cases (both expose execute) ---

Given('the {word} data store', async function (adapter: string) {
  const data = scenario(this);
  if (adapter === 'in-memory') {
    data.executor = new InMemoryDataStore();
  } else if (adapter === 'postgres') {
    // databaseUrl is a fresh database made by the @postgres Before hook (features/support/postgres.ts).
    assert.notEqual(this.databaseUrl, '', 'the @postgres hook must have created a database');
    const connection = connectPostgres(this.databaseUrl);
    this.cleanups.push(() => connection.end());
    await migrate(connection, MIGRATIONS_DIR);
    this.state['connection'] = connection;
    data.executor = new SqlDataStore(connection, loadStatementTable(SQL_DIR));
  } else {
    assert.fail(`unknown data store adapter: ${adapter}`);
  }
});

Given('data operations over an in-memory store', function () {
  const data = scenario(this);
  const operations = new DataOperations(new InMemoryDataStore());
  data.executor = operations;
  this.state['operations'] = operations;
});

Given('data operations over a store that always answers {string}', function (answer: string) {
  scenario(this).executor = new DataOperations({ execute: async () => JSON.parse(answer) });
});

Given('a unique tag', function () {
  scenario(this).vars['tag'] = `t${Date.now()}`;
});

// --- executing an operation ---

When('I execute {string} with the input {string}', async function (op: string, input: string) {
  const data = scenario(this);
  data.answer = await data.store.execute(op, json(data, input));
});

When('I execute {string} with:', async function (op: string, input: string) {
  const data = scenario(this);
  data.answer = await data.store.execute(op, json(data, input));
});

When(
  'I insert {int} memories {string} with the embedding {string}',
  async function (count: number, content: string, embedding: string) {
    const data = scenario(this);
    const input = json(data, JSON.stringify({ content, tags: [], embedding }));
    for (let at = 0; at < count; at += 1)
      data.inserted.push(((await data.store.execute('memory.insert', input)) as { id: string }).id);
  },
);

/** The items of an answer: a list given whole, or a page of one. */
const itemsOf = (answer: unknown): Record<string, unknown>[] =>
  (Array.isArray(answer) ? answer : (answer as { items: unknown }).items) as Record<string, unknown>[];

/** Reads a list to its end, each page after the `next` of the one before, and does `between` after each. */
async function readPages(
  world: DataWorld,
  op: string,
  input: string,
  between: () => Promise<unknown> = async () => undefined,
): Promise<void> {
  const data = scenario(world);
  data.pages = [];
  let place: { after?: string } | undefined = {};
  while (place !== undefined) {
    const page = (await data.store.execute(op, { ...(json(data, input) as object), ...place })) as {
      items: Record<string, unknown>[];
      next?: string;
    };
    data.pages.push(page.items);
    place = page.next === undefined ? undefined : { after: page.next };
    await between();
  }
}

When(
  'I read every page of {string} with the input {string}, storing a memory {string} after each',
  async function (op: string, input: string, content: string) {
    const data = scenario(this);
    const memory = json(data, JSON.stringify({ content, tags: [], embedding: '$axis1' }));
    await readPages(this, op, input, () => data.store.execute('memory.insert', memory));
  },
);

When('I read every page of {string} with the input {string}', async function (op: string, input: string) {
  await readPages(this, op, input);
});

const sizes = (world: DataWorld): string =>
  scenario(world)
    .pages.map((page) => page.length)
    .join(', ');
const idsRead = (world: DataWorld): unknown[] =>
  scenario(world)
    .pages.flat()
    .map(({ id }) => id);

Then('the pages hold {string} items', function (expected: string) {
  assert.equal(sizes(this), expected);
});

Then(
  'the pages hold {string} items: the {int} memories stored before, each once, the newest first',
  function (expected: string, count: number) {
    const { inserted } = scenario(this);
    assert.equal(inserted.length, count);
    assert.equal(sizes(this), expected);
    assert.deepEqual(idsRead(this), inserted.toReversed());
  },
);

Then(
  'the pages hold the {int} memories "near" then the {int} memories "far", each once',
  function (near: number, far: number) {
    const { inserted, pages } = scenario(this);
    // A memory stored while the pages are read is as far as the others: a later page can give it, once.
    const read = pages.flat();
    assert.equal(new Set(idsRead(this)).size, read.length);
    assert.deepEqual(
      read.filter(({ id }) => inserted.includes(id as string)).map(({ content }) => content),
      [...Array<string>(near).fill('near'), ...Array<string>(far).fill('far')],
    );
  },
);

Then('the pages hold {string} items, as one page of 1000 does', async function (expected: string) {
  const data = scenario(this);
  assert.equal(sizes(this), expected);
  assert.deepEqual(data.pages.flat(), itemsOf(await data.store.execute('usage.aggregate', { limit: 1000 })));
});

When('I append usage records for {int} tasks', async function (count: number) {
  const { store } = scenario(this);
  for (let at = 0; at < count; at += 1) {
    const record = { at: '2026-11-05T10:00:00.000Z', layer: 'broker', task: `t${at}`, status: 200 };
    await store.execute('usage.append', record);
  }
});

When(
  'I execute {string} with the input {string} and it is refused',
  async function (op: string, input: string) {
    const data = scenario(this);
    data.failure = await data.store.execute(op, json(data, input)).then(
      () => assert.fail(`${op} was expected to be refused`),
      (error: unknown) => error,
    );
  },
);

When(
  'I execute {string} with the input {string} after the place {string} and it is refused',
  async function (op: string, input: string, after: string) {
    const data = scenario(this);
    data.failure = await data.store.execute(op, { ...(json(data, input) as object), after }).then(
      () => assert.fail(`${op} was expected to be refused`),
      (error: unknown) => error,
    );
  },
);

When('I keep the answer id as {string}', function (name: string) {
  const data = scenario(this);
  data.vars[name] = (data.answer as { id: string }).id;
});

// --- the answer ---

Then('the answer matches {string}', function (expected: string) {
  const data = scenario(this);
  assertMatches(data.answer, json(data, expected));
});

Then('the answer matches:', function (expected: string) {
  const data = scenario(this);
  assertMatches(data.answer, json(data, expected));
});

Then('the answer has a string field {string}', function (field: string) {
  assert.equal(typeof (scenario(this).answer as Record<string, unknown>)[field], 'string');
});

Then('the answer has the field {string}', function (field: string) {
  assert.ok(Object.hasOwn(scenario(this).answer as object, field));
});

Then('the answer has no field {string}', function (field: string) {
  assert.equal(Object.hasOwn(scenario(this).answer as object, field), false);
});

Then('item {int} of the answer has no field {string}', function (index: number, field: string) {
  const item = itemsOf(scenario(this).answer)[index];
  assert.ok(item !== undefined, `no item ${index}`);
  assert.equal(Object.hasOwn(item, field), false, `item ${index} has ${field}`);
});

Then('the answer has {int} items', function (count: number) {
  assert.equal(itemsOf(scenario(this).answer).length, count);
});

Then('item {int} of the answer matches {string}', function (index: number, expected: string) {
  const data = scenario(this);
  assertMatches(itemsOf(data.answer)[index], json(data, expected));
});

Then('the answer ids are {string}', function (ids: string) {
  const data = scenario(this);
  assert.deepEqual(
    itemsOf(data.answer).map((m) => m['id']),
    text(data, ids).split(', '),
  );
});

Then('the answer lists events {string}', function (events: string) {
  const answer = scenario(this).answer as { seq: number; type: string }[];
  assert.deepEqual(
    answer.map((e) => `${e.seq} ${e.type}`),
    events.split(', '),
  );
});

Then('the answer holds to the output schema of {string}', function (op: string) {
  const parsed = DATA_OPS[op as DataOpName].output.safeParse(scenario(this).answer);
  assert.ok(parsed.success, parsed.success ? '' : parsed.error.message);
});

// --- a refused operation ---

Then('the failure code is {string}', function (code: string) {
  assertMatches(scenario(this).failure, { code });
});

Then('the failure matches {string}', function (expected: string) {
  assertMatches(scenario(this).failure, JSON.parse(expected));
});

Then('the failure message contains {string}', function (fragment: string) {
  const failure = scenario(this).failure;
  assert.ok(failure instanceof Error, 'the failure is an Error');
  assert.ok(failure.message.includes(fragment), `"${failure.message}" does not contain "${fragment}"`);
});

// --- DataOperations catalogue ---

Then('the operations know {string}', function (op: string) {
  assert.equal((this.state['operations'] as DataOperations).has(op), true);
});

Then('the operations do not know {string}', function (op: string) {
  assert.equal((this.state['operations'] as DataOperations).has(op), false);
});

Then(
  'item {int} of the answer field {string} has no field {string}',
  function (index: number, list: string, field: string) {
    const items = (scenario(this).answer as Record<string, Record<string, unknown>[]>)[list];
    const item = items?.[index];
    assert.ok(item !== undefined, `no item ${index} in ${list}`);
    assert.equal(Object.hasOwn(item, field), false, `item ${index} of ${list} has ${field}`);
  },
);

Given('the variable {string} holds {int} bytes in base64', function (name: string, bytes: number) {
  scenario(this).vars[name] = Buffer.alloc(bytes, 0x61).toString('base64');
});
