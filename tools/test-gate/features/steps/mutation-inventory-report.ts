import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  combineHostedNative,
  combineNative,
  projectNative,
  type NativeProof,
} from '../../src/infrastructure/mutation-shards.js';
import { requireCompleteMutationLots, type Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { requireNativeMutationReport } from '../../src/infrastructure/mutation-report.js';
import { readInventory, type Inventory } from './mutation-inventory.js';
import { FIXTURES, Then, When, repository } from './repository.js';

// The native report of a mutation lot as the gate receives it, each variant one fault, and the union of the native
// reports of the lanes, refused when a mutant, a scenario or a source copy differs.

type Repo = ReturnType<typeof repository>;
type InventoryLot = Inventory['lots'][number];
type Row = {
  id: string;
  status: string;
  statusReason?: string | undefined;
  replacement: string;
  mutatorName: string;
  location: { start: { line: number; column: number }; end: { line: number; column: number } };
};

const REPORT = 'reports/mutation/mutation.json';

/** The native rows of a lot: each mutant killed, or ignored with its reason. */
const rowsOf = (lot: InventoryLot): Row[] =>
  lot.mutants.map(({ start, end, mutatorName, replacement, ignored }, index) => ({
    id: String(index),
    status: ignored === null ? 'Killed' : 'Ignored',
    statusReason: ignored ?? undefined,
    replacement,
    mutatorName,
    location: { start, end },
  }));

/** A report of two files: the second under ids that collide with the first, or a configuration that omits it. */
function writeTwoFiles(repo: Repo, lots: InventoryLot[], collision: boolean): void {
  const [lot, other] = lots;
  assert.ok(other);
  const otherRows = other.mutants.map(({ start, end, mutatorName, replacement }, index) => ({
    id: collision ? String(index) : 'other-' + index,
    status: 'Killed',
    mutatorName,
    replacement,
    location: { start, end },
  }));
  const files = {
    [lot!.file]: { source: repo.read(lot!.file), mutants: rowsOf(lot!) },
    [other.file]: { source: repo.read(other.file), mutants: otherRows },
  };
  repo.write(
    REPORT,
    JSON.stringify({ files, config: { mutate: [lot!.file, collision ? other.file : lot!.file] } }),
  );
}

/** A mutant on the line no lot holds, killed or ignored without a reason. */
const outside = (status: string): Row => ({
  id: 'extra',
  status,
  statusReason: undefined,
  mutatorName: 'BooleanLiteral',
  replacement: 'false',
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
      id: 'extra',
      status: 'Ignored',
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

/** The inventory or the report, its first replacement character turned into a byte invalid in UTF-8. */
function corruptUtf8(repo: Repo, variant: string): void {
  const path = repo.path(variant === 'invalid UTF-8 report' ? REPORT : 'reports/mutation-inventory.json');
  const valid = readFileSync(path);
  const character = Buffer.from('�');
  const i = valid.indexOf(character);
  assert(i >= 0);
  writeFileSync(
    path,
    Buffer.concat([valid.subarray(0, i), Buffer.from([255]), valid.subarray(i + character.length)]),
  );
}

/** The report, its bytes behind a UTF-8 byte-order mark, which the check must read as bytes of the text, not drop. */
function withByteOrderMark(repo: Repo): void {
  const path = repo.path(REPORT);
  writeFileSync(path, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(path)]));
}

When('the gate receives a mutation lot report with {string}', function (variant: string) {
  const repo = repository(this);
  const { lots } = readInventory(this);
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
  if (variant === 'stale inventory') repo.write('reports/mutation-inventory.json', '{}');
  if (variant === 'absent inventory') repo.remove('reports/mutation-inventory.json');
  const source = repo.read(lot.file);
  const files: Record<string, { source: string; mutants: Row[] }> = {
    [lot.file]: { source: SOURCES[variant]?.(source) ?? source, mutants },
  };
  if (variant === 'unexpected report file') files['src/unplanned.mjs'] = { source: '', mutants: [] };
  const mutate = MUTATE[variant]?.(lot.file) ?? [lot.file];
  repo.write(REPORT, JSON.stringify({ files, config: { mutate } }));
  if (variant === 'invalid UTF-8 inventory' || variant === 'invalid UTF-8 report') corruptUtf8(repo, variant);
  if (variant === 'byte-order mark in report') withByteOrderMark(repo);
});

/** The proof of the survivor fixture, with its raw report and the copy of its one file. */
function survivorProof() {
  const bytes = readFileSync(join(FIXTURES, 'mutation/survivor.json'), 'utf8');
  const raw = JSON.parse(bytes) as NativeProof['raw'];
  const report = requireNativeMutationReport(bytes);
  const proof: NativeProof = { raw, report };
  const copy = raw.files['src/math.mjs'];
  assert.ok(copy !== undefined);
  return { bytes, raw, report, proof, copy };
}

/**
 * A file split among lanes, as every lane's canary is, keeps one source: its mutants are kept from every lane, each
 * under the number of its lane, and each test under the location of its scenario.
 */
async function assertSharedFileKept(
  root: string,
  proof: NativeProof,
  copy: NativeProof['raw']['files'][string],
) {
  const file = 'src/math.mjs';
  const shared = await combineNative(root, [proof, proof], []);
  const shuffled: NativeProof = {
    report: proof.report,
    raw: { ...proof.raw, files: { 'src/z.mjs': copy, 'src/a.mjs': copy } },
  };
  const sorted = await combineNative(root, [shuffled], []);
  assert.deepEqual(Object.keys(sorted.files), ['src/a.mjs', 'src/z.mjs']);
  assert.equal(shared.files[file]?.mutants.length, copy.mutants.length * 2);
  assert.deepEqual(
    shared.files[file]?.mutants
      .filter(({ id }) => id.endsWith('/0'))
      .map(({ id, coveredBy }) => [id, coveredBy]),
    [
      ['1/0', ['specs/green.feature:12', 'specs/green.feature:13', 'specs/second.feature:3']],
      ['2/0', ['specs/green.feature:12', 'specs/green.feature:13', 'specs/second.feature:3']],
    ],
  );
}

/** Each second lane that differs from the first, with the refusal it draws. */
function differingLanes(proof: NativeProof, copy: NativeProof['raw']['files'][string]) {
  const { raw, report } = proof;
  const file = 'src/math.mjs';
  const second = (edit: typeof copy): NativeProof => ({ report, raw: { ...raw, files: { [file]: edit } } });
  // A lane whose catalogue of scenarios is not the suite's: one missing, one at an unknown place, one twice.
  const catalogue = (edit: (tests: { id: string; location?: object }[]) => void): NativeProof => {
    const testFiles = structuredClone(raw.testFiles) as Record<string, { tests: { id: string }[] }>;
    edit(testFiles['specs/green.feature']!.tests);
    const text = JSON.stringify({ ...raw, testFiles });
    return { raw: JSON.parse(text), report: requireNativeMutationReport(text) };
  };
  return [
    [
      second({ ...copy, source: copy.source + '\n' }),
      /fichier de mutation répété entre lots : src\/math\.mjs/,
    ],
    [
      second({ ...copy, mutants: [{ id: 'original', killedBy: ['foreign-id'] }] }),
      /scénario de mutant absent du catalogue : foreign-id/,
    ],
    [
      catalogue((tests) => void tests.pop()),
      /catalogue des scénarios de mutation différent : specs\/green\.feature:/,
    ],
    [
      catalogue((tests) =>
        tests.push({ ...tests[0]!, id: 'extra-location', location: { start: { line: 999, column: 1 } } }),
      ),
      /catalogue des scénarios de mutation différent : specs\/green\.feature:999/,
    ],
    [
      catalogue((tests) => tests.push({ ...tests[0]!, id: 'duplicate-location' })),
      /scénario de mutation répété/,
    ],
  ] as const;
}

Then('the aggregate rejects empty proofs, foreign coverage and conflicting source copies', async function () {
  const repo = repository(this);
  const { proof, copy } = survivorProof();
  await assert.rejects(combineNative(repo.dir, [], []), /aucun producteur de mutation/);
  await assertSharedFileKept(repo.dir, proof, copy);
  for (const [other, message] of differingLanes(proof, copy)) {
    await assert.rejects(combineNative(repo.dir, [proof, other], []), message);
  }
  assert.throws(() => projectNative('not JSON', [], undefined), /JSON invalide/);
});

type Report = ReturnType<typeof requireNativeMutationReport>;
type ReportRow = NonNullable<ReturnType<Report['files']['get']>>['mutants'][number];

/** The one lot of `file` on lines 2 to 4, which plans the mutant `expected` alone of the `nativeMutants`. */
function plannedLot(file: string, source: string, expected: ReportRow, nativeMutants: number): Lot[] {
  const mutant = {
    start: { line: expected.startLine, column: expected.startColumn },
    end: { line: expected.endLine, column: expected.endColumn },
    mutatorName: expected.mutatorName,
    replacement: expected.replacement,
    ignored: null,
  };
  const sourceSha256 = createHash('sha256').update(source).digest('hex');
  return [{ file, whole: false, lines: [2, 3, 4], nativeMutants, sourceSha256, mutants: [mutant] }];
}

/** The union of the lots requires each planned mutant, and no ignored bookkeeping row the plan does not hold. */
function assertLotsComplete(report: Report, planned: Lot[]): void {
  const file = 'src/math.mjs';
  const rows = report.files.get(file)!;
  const [expected, extra] = rows.mutants;
  const withMutants = (mutants: typeof rows.mutants) => ({
    ...report,
    mutate: [file],
    files: new Map([[file, { ...rows, mutants }]]),
  });
  requireCompleteMutationLots(planned, withMutants([expected!]));
  assert.throws(() => requireCompleteMutationLots(planned, withMutants([])), /mutant\(s\) du lot absents/);
  const ghost = { ...extra!, status: 'Ignored', statusReason: 'native bookkeeping' };
  assert.throws(
    () => requireCompleteMutationLots(planned, withMutants([expected!, ghost])),
    /mutant ignoré hors projection finale : 1/,
  );
}

/** The hosted union keeps the planned mutant of its one producer, and refuses another count, a gap or a ghost. */
async function assertHostedUnion(root: string, survivor: ReturnType<typeof survivorProof>, planned: Lot[]) {
  const { raw, report } = survivor;
  const file = 'src/math.mjs';
  const native = raw.files[file];
  assert.ok(native !== undefined);
  const [selected, unplanned] = native.mutants;
  assert.ok(selected !== undefined && unplanned !== undefined);
  const valid = { ...raw, files: { [file]: { ...native, mutants: [selected] } } };
  const plan = (lanes: number) => ({ lots: planned, canary: file, lanes });
  const combined = await combineHostedNative(root, [{ raw: valid, report }], plan(1));
  assert.equal(requireNativeMutationReport(combined).files.get(file)?.mutants[0]?.id, '1/0');
  await assert.rejects(
    combineHostedNative(root, [{ raw: valid, report }], plan(2)),
    /nombre de producteurs différent du plan hébergé/,
  );
  const withNative = (mutants: typeof native.mutants): NativeProof => ({
    raw: { ...valid, files: { [file]: { ...native, mutants } } },
    report,
  });
  await assert.rejects(combineHostedNative(root, [withNative([])], plan(1)), /mutant\(s\) du lot absents/);
  const bookkeeping = { ...unplanned, status: 'Ignored', statusReason: 'native bookkeeping' };
  await assert.rejects(
    combineHostedNative(root, [withNative([selected, bookkeeping])], plan(1)),
    /mutant ignoré hors projection finale : 1\/1/,
  );
}

Then('the complete native union refuses missing identities and extra bookkeeping rows', async function () {
  const survivor = survivorProof();
  const file = 'src/math.mjs';
  const rows = survivor.report.files.get(file);
  assert.ok(rows !== undefined);
  const [expected, extra] = rows.mutants;
  assert.ok(expected !== undefined && extra !== undefined);
  const planned = plannedLot(file, rows.source, expected, rows.mutants.length);
  assertLotsComplete(survivor.report, planned);
  await assertHostedUnion(repository(this).dir, survivor, planned);
});
