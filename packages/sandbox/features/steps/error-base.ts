import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import {
  baseDefects,
  owedChecks,
  readErrorBase,
  renderErrors,
  selectEntries,
  serializeErrorBase,
  type ErrorBase,
  type Phase,
} from '../../src/error-base.js';
import { quoted } from '../../src/quoted.js';
import { Given, Then, When, ROOT, stored } from './helpers.js';

/** A base as an object a scenario can break before it is written in the form of the host. */
type Raw = {
  version: number;
  reflected: string[];
  provenance: Record<string, unknown>[];
  entries: Record<string, unknown>[];
};

const provenanceOf = (steps: readonly string[]): Record<string, unknown>[] =>
  steps.map((step) => ({
    step,
    promptSha256: 'c'.repeat(64),
    model: 'claude-opus-5-5',
    costUsd: 0.25,
  }));

const technique = (n: number, seen: string[]): Record<string, unknown> => ({
  id: `E-${String(n).padStart(4, '0')}`,
  class: 'technique',
  phases: ['build'],
  tags: [],
  defect: `defect ${n}`,
  rule: `rule ${n}`,
  foundBy: 'a review',
  cause: 'a cause',
  seen,
});

/** The two-entry base the scenarios break: E-0001 understanding seen in a, E-0002 technique seen in a and b, its check. */
export const twoEntryBase = (): Raw => ({
  version: 1,
  reflected: ['a', 'b'],
  provenance: provenanceOf(['a', 'b']),
  entries: [
    {
      id: 'E-0001',
      class: 'understanding',
      phases: ['build', 'review'],
      tags: [],
      defect: 'the defect',
      rule: 'the rule',
      asked: 'the asked',
      correction: 'the correction',
      seen: ['a'],
    },
    {
      id: 'E-0002',
      class: 'technique',
      phases: ['build'],
      tags: ['gate'],
      defect: 'the defect',
      rule: 'the rule',
      foundBy: 'a review',
      cause: 'the cause',
      seen: ['a', 'b'],
      check: { name: 'e-0002', command: ['npx', 'cucumber-js', 'features/x.feature'], limitSeconds: 300 },
    },
  ],
});

/** The text of a raw base in the form the host writes. */
/** A base written as the host writes it (`serializeErrorBase`): `quoted`, two spaces, one line feed at the end. */
export const written = (raw: unknown): string => `${quoted(raw, 2)}\n`;

const rawOf = (world: Parameters<typeof stored>[0]) => stored<Raw>(world, 'rawBase');
const textOf = (world: Parameters<typeof stored>[0]): string =>
  (world.state['baseText'] as string | undefined) ?? written(rawOf(world));
const baseOf = (world: Parameters<typeof stored>[0]): ErrorBase => {
  const base = readErrorBase(textOf(world));
  assert.equal(typeof base, 'object', `the base is refused: ${String(base)}`);
  return base as ErrorBase;
};

const entry = (raw: Raw, n: number) => raw.entries[n]!;
const BREAKS: Record<string, (raw: Raw) => void> = {
  'a rule of 401 characters': (raw) => void (entry(raw, 0)['rule'] = 'r'.repeat(401)),
  'a line break in a rule': (raw) => void (entry(raw, 0)['rule'] = 'one\ntwo'),
  'a carriage return in a defect': (raw) => void (entry(raw, 0)['defect'] = 'one\rtwo'),
  'a line separator in a cause': (raw) => void (entry(raw, 1)['cause'] = 'one two'),
  'a paragraph separator in a correction': (raw) => void (entry(raw, 0)['correction'] = 'one two'),
  'a NUL in an asked': (raw) => void (entry(raw, 0)['asked'] = 'one\0two'),
  'an empty rule': (raw) => void (entry(raw, 0)['rule'] = ''),
  'an empty defect and an empty rule': (raw) => {
    entry(raw, 0)['defect'] = '';
    entry(raw, 0)['rule'] = '';
  },
  'an unknown field in an entry': (raw) => void (entry(raw, 0)['note'] = 'x'),
  'an unknown field at the top': (raw) => void ((raw as unknown as Record<string, unknown>)['note'] = 'x'),
  'an unknown class': (raw) => void (entry(raw, 0)['class'] = 'style'),
  'a technique field in an understanding': (raw) => void (entry(raw, 0)['cause'] = 'x'),
  'version 2': (raw) => void (raw.version = 2),
  'ids out of order': (raw) => {
    entry(raw, 0)['id'] = 'E-0002';
    entry(raw, 1)['id'] = 'E-0001';
  },
  'an id of three digits': (raw) => void (entry(raw, 0)['id'] = 'E-001'),
  'no phase': (raw) => void (entry(raw, 0)['phases'] = []),
  'a phase twice': (raw) => void (entry(raw, 0)['phases'] = ['build', 'build']),
  'an unknown phase': (raw) => void (entry(raw, 0)['phases'] = ['deliver']),
  'a tag twice': (raw) => void (entry(raw, 0)['tags'] = ['gate', 'gate']),
  'a tag with an upper-case letter': (raw) => void (entry(raw, 0)['tags'] = ['Gate']),
  'an entry retired without a reason': (raw) => void (entry(raw, 0)['retired'] = ''),
  'an id of five digits that starts with 0': (raw) => void (entry(raw, 0)['id'] = 'E-00001'),
  'no step where it was seen': (raw) => void (entry(raw, 0)['seen'] = []),
  'a step seen twice in one entry': (raw) => void (entry(raw, 1)['seen'] = ['a', 'a']),
  'a step name refused': (raw) => void (entry(raw, 1)['seen'] = ['Bad', 'b']),
  'a seen step that no reflection read': (raw) => void (entry(raw, 0)['seen'] = ['c']),
  'a reflected step twice': (raw) => {
    raw.reflected = ['a', 'b', 'a'];
    raw.provenance = provenanceOf(['a', 'b', 'a']);
  },
  'provenance missing a reflected step': (raw) => void raw.provenance.pop(),
  'provenance step out of order': (raw) => void raw.provenance.reverse(),
  'provenance with a bad prompt hash': (raw) => void (raw.provenance[0]!['promptSha256'] = 'not-a-hash'),
  'provenance with a prompt hash with a prefix': (raw) =>
    void (raw.provenance[0]!['promptSha256'] = `x${'c'.repeat(64)}`),
  'provenance with a prompt hash with a suffix': (raw) =>
    void (raw.provenance[0]!['promptSha256'] = `${'c'.repeat(64)}x`),
  'provenance with a negative cost': (raw) => void (raw.provenance[0]!['costUsd'] = -0.1),
  'a check named twice': (raw) =>
    void (entry(raw, 0)['check'] = { name: 'e-0002', command: ['true'], limitSeconds: 1 }),
  'a check without a command': (raw) =>
    void (entry(raw, 1)['check'] = { name: 'e-0002', command: [], limitSeconds: 1 }),
  'no check on the entry seen twice': (raw) => void delete entry(raw, 1)['check'],
  'a rule of 400 characters': (raw) => void (entry(raw, 0)['rule'] = 'r'.repeat(400)),
};

Given('the committed base of errors', function () {
  this.state['baseText'] = readFileSync(join(ROOT, 'reflection', 'errors.json'), 'utf8');
});

Given(
  'a base of errors with an understanding entry and a technique entry seen in {string} with a check',
  function (_seen: string) {
    this.state['rawBase'] = twoEntryBase();
  },
);

Given('a base of errors with {int} technique entries', function (count: number) {
  this.state['rawBase'] = {
    version: 1,
    reflected: ['a'],
    provenance: provenanceOf(['a']),
    entries: Array.from({ length: count }, (_, i) => technique(i + 1, ['a'])),
  } satisfies Raw;
});

Given(
  'the first entry of the base of errors is seen in {int} steps and has {int} tags',
  function (seen: number, tags: number) {
    const raw = rawOf(this);
    const steps = Array.from({ length: seen }, (_, i) => `s${i}`);
    raw.reflected.push(...steps);
    raw.provenance = provenanceOf(raw.reflected);
    raw.entries[0]!['seen'] = steps;
    raw.entries[0]!['tags'] = Array.from({ length: tags }, (_, i) => `t${i}`);
  },
);

Given('a base of errors with one technique entry whose defect is {string}', function (defect: string) {
  this.state['rawBase'] = {
    version: 1,
    reflected: ['a'],
    provenance: provenanceOf(['a']),
    entries: [{ ...technique(1, ['a']), defect, rule: 'a rule' }],
  } satisfies Raw;
});

/** A base from the rows of a table (class, phases, tags, seen, and why it was retired), each text a single letter. */
export function baseFromRows(rows: Record<string, string>[]): Raw {
  const reflected = [...new Set(rows.flatMap((row) => row['seen']!.split(' ')))];
  return {
    version: 1,
    reflected,
    provenance: provenanceOf(reflected),
    entries: rows.map((row, i) => {
      const words = (cell: string) => (cell === '' ? [] : cell.split(' '));
      const common = {
        id: `E-${String(i + 1).padStart(4, '0')}`,
        class: row['class'],
        phases: words(row['phases']!),
        tags: words(row['tags']!),
        defect: 'd',
        rule: 'r',
      };
      const seen = {
        seen: words(row['seen']!),
        ...(row['retired'] === undefined || row['retired'] === '' ? {} : { retired: row['retired'] }),
      };
      return row['class'] === 'technique'
        ? { ...common, foundBy: 'f', cause: 'c', ...seen }
        : { ...common, asked: 'a', correction: 'c', ...seen };
    }),
  };
}

Given('a base of errors whose entries are, in order:', function (table: DataTable) {
  this.state['rawBase'] = baseFromRows(table.hashes());
});

When('the base of errors is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `unknown defect ${defect}`);
  change(rawOf(this));
});

When('the step {string} is added to the reflected steps of the base of errors', function (name: string) {
  rawOf(this).reflected.push(name);
  rawOf(this).provenance.push(...provenanceOf([name]));
});

When('the base of errors is written with {string}', function (defect: string) {
  this.state['baseText'] =
    defect === 'a text that is not JSON'
      ? '{"version": 1,'
      : written(rawOf(this)).replace('{\n  "version"', '{ "version"');
});

Then('the base of errors is accepted', function () {
  const text = textOf(this);
  const base = readErrorBase(text);
  assert.equal(typeof base, 'object', `the base is refused: ${String(base)}`);
  assert.equal(serializeErrorBase(base as ErrorBase), text);
});

Then('the last entry of the base of errors is {string}', function (id: string) {
  assert.equal(baseOf(this).entries.at(-1)!.id, id);
});

Then('the base of errors is refused, because {string}', function (reason: string) {
  const base = readErrorBase(textOf(this));
  assert.equal(typeof base, 'string', 'the base is accepted');
  assert.ok((base as string).includes(reason), `the base is refused for another reason: ${String(base)}`);
});

const tagsOf = (cell: string) => (cell === '' ? [] : cell.split(' '));

Then(
  'the base of errors gives the phase {string} of a step tagged {string} the entries {string}',
  function (phase: string, tags: string, ids: string) {
    const selected = selectEntries(baseOf(this), phase as Phase, tagsOf(tags));
    assert.deepEqual(
      selected.map(({ id }) => id),
      tagsOf(ids),
    );
  },
);

Then('the base of errors gives the phase {string} no block', function (phase: string) {
  assert.equal(renderErrors(baseOf(this), phase as Phase, []), undefined);
});

const block = (world: Parameters<typeof stored>[0], phase: string, tags: string): string => {
  const rendered = renderErrors(baseOf(world), phase as Phase, tagsOf(tags));
  assert.ok(rendered !== undefined, 'the phase receives no block');
  return rendered;
};

Then(
  'the block of the phase {string} of a step tagged {string} names {int} entries, {string} first and {string} last',
  function (phase: string, tags: string, count: number, first: string, last: string) {
    const ids = [...block(this, phase, tags).matchAll(/^- (E-\d+) /gm)].map(([, id]) => id);
    assert.deepEqual([ids.length, ids[0], ids.at(-1)], [count, first, last]);
  },
);

Then(
  'the block of the phase {string} of a step tagged {string} is exactly:',
  function (phase: string, tags: string, expected: string) {
    assert.equal(block(this, phase, tags), `${expected}\n`);
  },
);

Then(
  'the block of the phase {string} of a step tagged {string} holds the line:',
  function (phase: string, tags: string, line: string) {
    assert.ok(block(this, phase, tags).split('\n').includes(line), block(this, phase, tags));
  },
);

const outcomes = (cell: string) =>
  new Map(
    cell.split(' ').map((pair) => {
      const [name, outcome] = pair.split('=');
      return [name!, outcome as 'passed' | 'refused'];
    }),
  );

Then(
  'against the outcomes {string} the base of errors has the defects:',
  function (cell: string, table: DataTable) {
    const known = outcomes(cell);
    assert.deepEqual(
      baseDefects(
        baseOf(this),
        (name) => known.get(name),
        () => true,
      ),
      table.raw().map(([line]) => line!.trim()),
    );
  },
);

Then('against the outcomes {string} the base of errors has no defect', function (cell: string) {
  const known = outcomes(cell);
  assert.deepEqual(
    baseDefects(
      baseOf(this),
      (name) => known.get(name),
      () => true,
    ),
    [],
  );
});

Then(
  'against the outcomes {string} with no matching step policy the base of errors has the defects:',
  function (cell: string, table: DataTable) {
    const known = outcomes(cell);
    assert.deepEqual(
      baseDefects(
        baseOf(this),
        (name) => known.get(name),
        () => false,
      ),
      table.raw().map(([line]) => line!.trim()),
    );
  },
);

Then('the base of errors owes checks for {string}', function (ids: string) {
  const base = readErrorBase(textOf(this));
  assert.ok(typeof base === 'object', String(base));
  assert.deepEqual(
    owedChecks(base).map(({ id }) => id),
    ids === '' ? [] : ids.split(' '),
  );
});
