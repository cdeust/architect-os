import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After, Given, Then, When, type IWorld } from '@cucumber/cucumber';
import type { ApiPricing } from '@architect-os/contracts';
import { StateJournal } from '@architect-os/sandbox/state-journal';
import { costLine, planningCost, type PlanningCost } from '../../src/domain/planning-cost.js';
import type { CostLedger } from '../../src/domain/cost-ledger.js';
import { recordedCosts } from '../../src/infrastructure/in-memory-cost-ledger.js';
import { journalCostLedger } from '../../src/infrastructure/journal-cost-ledger.js';
import type { UsageMeter } from '../../src/domain/usage-meter.js';
import { recordedUsage } from '../../src/infrastructure/in-memory-usage-meter.js';
import { journalUsageMeter } from '../../src/infrastructure/journal-usage-meter.js';
import { defaultPricingPath, loadPricing } from '../../src/infrastructure/pricing.js';

interface Costing {
  pricing?: ApiPricing;
  copy?: string | Buffer;
  refused?: unknown;
  cost?: PlanningCost;
  meter?: UsageMeter;
  append?: (line: string) => void;
  journal?: StateJournal;
  read?: () => readonly string[];
  root?: string;
  ledger?: CostLedger;
  totals?: PlanningCost[];
  ledgerRefused?: unknown;
}
type World = IWorld & { state: Record<string, unknown> };
const costing = (world: World): Costing => (world.state['planning cost'] ??= {}) as Costing;

After(function (this: World) {
  const root = costing(this).root;
  if (root) rmSync(root, { recursive: true, force: true });
});

When('the committed pricing is loaded', function (this: World) {
  costing(this).pricing = loadPricing();
});

Then(
  'it prices {string} at {float}, {float}, {float}, {float} and {float} USD per million tokens',
  function (this: World, model: string, input: number, w5: number, w1: number, read: number, output: number) {
    assert.deepEqual(costing(this).pricing!.models[model], {
      input,
      cache_write_5m: w5,
      cache_write_1h: w1,
      cache_read: read,
      output,
    });
  },
);

Then('it holds no other model', function (this: World) {
  assert.deepEqual(Object.keys(costing(this).pricing!.models).sort(), [
    'claude-fable-5-2',
    'claude-opus-5-5',
    'claude-sonnet-5-5',
  ]);
});

Given('a copy of the committed pricing where the text is {string}', function (this: World, text: string) {
  costing(this).copy = text;
});

Given('a copy of the committed pricing preceded by a byte order mark', function (this: World) {
  costing(this).copy = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(defaultPricingPath())]);
});

Given('a copy of the committed pricing whose source ends with the byte FF', function (this: World) {
  // The byte inside the URL: read leniently it would be U+FFFD, a URL still valid, so only the strict read refuses it.
  const [before, after] = readFileSync(defaultPricingPath(), 'utf8').split('/pricing"');
  costing(this).copy = Buffer.concat([
    Buffer.from(before + '/pricing'),
    Buffer.from([0xff]),
    Buffer.from('"' + after),
  ]);
});

Given(
  'a copy of the committed pricing where {string} is {}',
  function (this: World, key: string, value: string) {
    const raw = JSON.parse(readFileSync(defaultPricingPath(), 'utf8')) as Record<string, unknown>;
    raw[key] = JSON.parse(value);
    costing(this).copy = JSON.stringify(raw);
  },
);

When('the copy is loaded', function (this: World) {
  const state = costing(this);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-pricing-')));
  try {
    const path = join(dir, 'pricing.json');
    writeFileSync(path, state.copy!);
    loadPricing(path);
  } catch (error) {
    state.refused = error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then('the copy is refused', function (this: World) {
  assert.ok(costing(this).refused instanceof Error);
});

When('the answers {} are priced at the committed pricing', function (this: World, lines: string) {
  const state = costing(this);
  state.pricing = loadPricing();
  state.cost = planningCost(lines.split(' ++ '), state.pricing);
});

Then(
  'the estimate is {float} to {float} USD over {int} answers, unpriced {string}, {int} unreadable',
  function (this: World, low: number, high: number, answers: number, unpriced: string, unreadable: number) {
    const cost = costing(this).cost!;
    // To a millionth of a cent: the sum of floating-point products, not an exact decimal.
    assert.ok(Math.abs(cost.low - low) < 1e-8, `low ${cost.low}`);
    assert.ok(Math.abs(cost.high - high) < 1e-8, `high ${cost.high}`);
    const shown = Object.entries(cost.unpriced).map(([model, count]) => `${model} x${count}`);
    assert.deepEqual(
      { answers: cost.answers, unpriced: shown.join(', '), unreadable: cost.unreadable },
      { answers, unpriced, unreadable },
    );
  },
);

Then(
  'the operator reads {string} for the host billed {string}, the command alone so far',
  function (this: World, line: string, billing: string) {
    const state = costing(this);
    assert.equal(costLine(state.cost!, state.cost!, state.pricing!, billing), line);
  },
);

/** A runtime root of its own, private as the journal requires, removed after the scenario. */
function journalIn(world: World): StateJournal {
  const state = costing(world);
  state.root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-usage-')));
  mkdirSync(join(state.root, 'state'), { mode: 0o700 });
  state.journal = new StateJournal(state.root, '${state}/usage.jsonl');
  return state.journal;
}

Given(
  'a {word} usage meter holding the line {string}',
  function (this: World, adapter: string, line: string) {
    const state = costing(this);
    if (adapter === 'memory') {
      const memory = recordedUsage([line]);
      state.meter = memory;
      state.append = (text) => memory.append(text);
      return;
    }
    const journal = journalIn(this);
    journal.appendLine(line);
    state.meter = journalUsageMeter(journal);
    state.append = (text) => journal.appendLine(text);
  },
);

Given('a usage journal that does not exist yet', function (this: World) {
  const journal = journalIn(this);
  costing(this).meter = journalUsageMeter(journal);
  costing(this).append = (text) => journal.appendLine(text);
});

When(
  'the mark is taken, then the lines {string} and {string} are appended',
  function (this: World, first: string, second: string) {
    const state = costing(this);
    state.read = state.meter!.begin();
    state.append!(first);
    state.append!(second);
  },
);

When('the mark is taken and nothing is appended', function (this: World) {
  const state = costing(this);
  state.read = state.meter!.begin();
});

Then(
  'the meter reads {string} and {string} from the mark, and nothing before it',
  function (this: World, first: string, second: string) {
    assert.deepEqual(costing(this).read!(), [first, second]);
  },
);

Then('the meter reads no line', function (this: World) {
  assert.deepEqual(costing(this).read!(), []);
});

Given(
  'a usage journal whose last line a write left incomplete when the mark is taken',
  function (this: World) {
    const journal = journalIn(this);
    journal.appendLine('{"a":1}');
    journal.append('{"b"');
    costing(this).read = journalUsageMeter(journal).begin();
  },
);

When(
  'the proxy appends a whole line, then the start of another, as it writes, by an append that cuts nothing',
  function (this: World) {
    const journal = costing(this).journal!;
    // As the proxy writes its usage (auth-proxy.ts, onUsage): `append`, which cuts no byte a write left incomplete.
    journal.append('{"c":3}\n');
    journal.append('{"d"');
  },
);

Then(
  'the meter reads the incomplete line joined to the whole one, which the estimate counts unreadable',
  function (this: World) {
    const lines = costing(this).read!();
    assert.deepEqual(lines, ['{"b"{"c":3}']);
    assert.equal(planningCost(lines, loadPricing()).unreadable, 1);
  },
);

Given('an empty {word} cost ledger', function (this: World, adapter: string) {
  const state = costing(this);
  state.totals = [];
  if (adapter === 'memory') {
    state.ledger = recordedCosts();
    return;
  }
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-cost-')));
  state.root = root;
  mkdirSync(join(root, 'state'), { mode: 0o700 });
  state.journal = new StateJournal(root, '${state}/spec-planning/stand-in/cost.jsonl');
  state.ledger = journalCostLedger(state.journal);
});

Given('the cost journal holds the line {}', function (this: World, line: string) {
  costing(this).journal!.appendLine(line);
});

When('a command that cost {} is added', function (this: World, cost: string) {
  const state = costing(this);
  try {
    state.totals!.push(state.ledger!.add(JSON.parse(cost) as PlanningCost));
  } catch (error) {
    state.ledgerRefused = error;
  }
});

Then('the ledger gave {} then {}', function (this: World, first: string, second: string) {
  assert.deepEqual(costing(this).totals, [JSON.parse(first), JSON.parse(second)]);
});

Then('the ledger refuses the total with {string}', function (this: World, code: string) {
  const refused = costing(this).ledgerRefused;
  assert.ok(refused instanceof Error && refused.message === code, String(refused));
});

Then(
  'the ledger refused the first with {string} and gave {}',
  function (this: World, code: string, total: string) {
    const state = costing(this);
    const refused = state.ledgerRefused;
    assert.ok(refused instanceof Error && refused.message === code, String(refused));
    assert.deepEqual(state.totals, [JSON.parse(total)]);
  },
);
