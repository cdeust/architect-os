import assert from 'node:assert/strict';
import { verifyMutationLots, type Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { requireNativeMutationReport } from '../../src/infrastructure/mutation-report.js';
import { inventoryOf } from './mutation-inventory.js';
import { Then, When, repository } from './repository.js';

// A mutation report beside the inventory it answers for, each variant one fault: the report Stryker leaves of a first
// run, checked against the lots of the plan, and the one `check` reads, checked against lots discovered again.

type Repo = ReturnType<typeof repository>;
type Row = {
  id: string;
  status: string;
  statusReason?: string | undefined;
  replacement: string;
  mutatorName: string;
  static: boolean;
  location: { start: { line: number; column: number }; end: { line: number; column: number } };
};

const REPORT = 'reports/mutation/mutation.json';

/** The native rows of a lot: each mutant killed, or ignored with its reason. */
const rowsOf = (lot: Lot, prefix = ''): Row[] =>
  lot.mutants.map(({ start, end, mutatorName, replacement, ignored }, index) => ({
    id: prefix + String(index),
    status: ignored === null ? 'Killed' : 'Ignored',
    statusReason: ignored ?? undefined,
    replacement,
    mutatorName,
    static: false,
    location: { start, end },
  }));

/** A report of two files: the second under ids that collide with the first, or a configuration that omits it. */
function writeTwoFiles(repo: Repo, lots: Lot[], collision: boolean): void {
  const [lot, other] = lots;
  assert.ok(lot && other);
  const files = {
    [lot.file]: { source: repo.read(lot.file), mutants: rowsOf(lot) },
    [other.file]: { source: repo.read(other.file), mutants: rowsOf(other, collision ? '' : 'other-') },
  };
  const mutate = [lot.file, collision ? other.file : lot.file];
  repo.write(REPORT, JSON.stringify({ files, config: { mutate } }));
}

/** A mutant on the line no lot holds, killed or ignored without a reason. */
const outside = (status: string): Row => ({
  id: 'extra',
  status,
  statusReason: undefined,
  mutatorName: 'BooleanLiteral',
  replacement: 'false',
  static: false,
  location: { start: { line: 5, column: 26 }, end: { line: 5, column: 30 } },
});

/** Each variant that edits the rows of the lot: `first` is the first row, taken before any edit. */
const ROW_EDITS: Record<string, (rows: Row[], first: Row) => void> = {
  'missing mutant': (rows) => void rows.shift(),
  'duplicate identity': (rows, first) => void rows.push({ ...first, id: 'duplicate' }),
  'outside active': (rows) => void rows.push(outside('Killed')),
  'outside ignored': (rows) => void rows.push(outside('Ignored')),
  // On the changed line, with a replacement the instrumenter never gives: no lot holds it.
  'ignored outside the lots': (rows) =>
    void rows.push({
      ...outside('Ignored'),
      statusReason: 'fixture reason',
      mutatorName: 'StringLiteral',
      replacement: '"fixture"',
      location: { start: { line: 1, column: 1 }, end: { line: 1, column: 7 } },
    }),
  'ignored without reason': (_rows, first) => {
    first.status = 'Ignored';
    delete first.statusReason;
  },
  'active with a diagnostic': (_rows, first) => {
    first.status = 'RuntimeError';
    first.statusReason = 'fixture execution failed';
  },
  'native ignore drift': (_rows, first) => {
    assert.equal(first.status, 'Ignored');
    first.statusReason = 'a different reason';
  },
  'contained mutants only': (rows) => {
    const contained = rows.filter(({ location }) => location.start.line === 3);
    assert.ok(contained.length < rows.length);
    rows.splice(0, rows.length, ...contained);
  },
};

/** The files the configuration of the report names, by variant; the lot's file alone otherwise. */
const MUTATE: Record<string, (file: string) => string[]> = {
  'different file list': () => [],
  'substituted file list': () => ['src/unplanned.mjs'],
  'duplicated file list': (file) => [file, file],
};

/** The source the report claims for the lot's file, by variant; its bytes otherwise. */
const SOURCES: Record<string, (source: string) => string> = {
  'wrong source': (source) => source + '\n',
  'lone surrogate in source': (source) => source.replace('�', '\ud800'),
};

When('the gate receives a mutation lot report with {string}', function (variant: string) {
  const repo = repository(this);
  const lots = inventoryOf(this);
  const [lot] = lots;
  assert.ok(lot);
  if (variant === 'omitted native file') {
    repo.write(REPORT, JSON.stringify({ files: {}, config: { mutate: [lot.file] } }));
    return;
  }
  if (variant === 'cross-file id collision' || variant === 'repeated configuration omits another file')
    return writeTwoFiles(repo, lots, variant === 'cross-file id collision');
  const mutants = rowsOf(lot);
  const first = mutants[0];
  assert.ok(first);
  ROW_EDITS[variant]?.(mutants, first);
  const source = repo.read(lot.file);
  const files: Record<string, { source: string; mutants: Row[] }> = {
    [lot.file]: { source: SOURCES[variant]?.(source) ?? source, mutants },
  };
  if (variant === 'unexpected report file') files['src/unplanned.mjs'] = { source: '', mutants: [] };
  const mutate = MUTATE[variant]?.(lot.file) ?? [lot.file];
  repo.write(REPORT, JSON.stringify({ files, config: { mutate } }));
});

Then('that report proves its lots: {string}', function (expected: string) {
  const report = requireNativeMutationReport(repository(this).read(REPORT));
  const failure = verifyMutationLots(inventoryOf(this), report, () => undefined);
  if (expected === 'yes') assert.equal(failure, null);
  else assert.ok(failure?.failure.includes(expected), JSON.stringify(failure));
});
