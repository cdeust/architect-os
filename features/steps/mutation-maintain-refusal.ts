import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseIntent } from '@architect-os/contracts';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { fixtureGit, repository } from '../../tools/test-gate/features/steps/repository.js';
import { runHostedGate } from '../../tools/test-gate/src/infrastructure/hosted-gate.js';
import { ROOT, Then } from './helpers.js';
import { consume, hash, read, scope, source } from './mutation-maintain.js';

// A full pass its estimate refused (journal 272), from the claim the real `hosted-gate refused` writes to what
// Maintain holds: one intent while what decides the refusal is new, a record after, and no claim it cannot bind.

/** The steps of a judge whose plan its estimate refused: the refusal named, no replay, no comparison. */
const refusedSteps = {
  AOS_MUTATION_REFUSED: 'failure',
  AOS_MUTATION_REPLAY: 'skipped',
  AOS_MUTATION_COMPARE: 'skipped',
};
const THROUGHPUT = 'tools/test-gate/full-pass-throughput.json';
const RECORD = 'reports/mutation-full-refusal.json';
const DAY_S = 24 * 60 * 60;
const INTENT = 'mutation-full-refused.intent.md';

type Box = ReturnType<typeof repository>;
type Refusal = { lanes: number; estimateMs: number; lowerBounds: string[] };
type Judged = Awaited<ReturnType<typeof judgedRefusal>>;
type Claim = Record<string, unknown>;
type Inputs = NodeJS.ProcessEnv;

/** The reason `hosted-gate refused` names for a refusal: its lanes, its minutes, and the hour or the lower bounds. */
function reasonOf(refusal: Refusal): string {
  const minutes = Math.ceil(refusal.estimateMs / 60_000);
  return (
    `passage complet refusé : ${refusal.lanes} lot(s), ${minutes} min estimées` +
    (refusal.lowerBounds.length === 0
      ? ', au moins 60'
      : ' sur des bornes basses : ' + refusal.lowerBounds.join(', '))
  );
}

/**
 * The claim of a pass refused by its estimate, as the real `hosted-gate refused` writes it in a scheduled judge of a
 * checkout holding the committed throughput, `days` after the commit that changed it, from the record `lanes` left.
 */
async function judgedRefusal(box: Box, refusal: Refusal, days: number) {
  const throughput = read(THROUGHPUT);
  const reason = reasonOf(refusal);
  const { lanes, estimateMs, lowerBounds } = refusal;
  const fields = { reason, lanes, estimateMs, hourMs: 3_600_000, lowerBounds, throughput: hash(throughput) };
  const record = JSON.stringify(fields) + '\n';
  box.write(RECORD, record);
  const head = fixtureGit(box.dir, ['rev-parse', 'HEAD']).trim();
  const changed = Number(fixtureGit(box.dir, ['log', '-1', '--format=%ct', 'HEAD', '--', THROUGHPUT]).trim());
  box.write('reports/judge-output', '');
  const lines: string[] = [];
  const status = await runHostedGate(['refused'], {
    root: box.dir,
    out: { write: (line) => lines.push(line) },
    workspace: box.workspace(),
    env: { ...scope, GITHUB_SHA: head, GITHUB_OUTPUT: box.path('reports/judge-output') },
    now: new Date((changed + days * DAY_S) * 1000),
  });
  assert.equal(status, 1, lines.join(''));
  assert.deepEqual(lines, ['porte de test hébergée : ' + reason + '\n']);
  const body = box.read('reports/mutation-observation.json');
  assert.equal(box.read('reports/judge-output'), 'mutation_observation_sha256=' + hash(body) + '\n');
  return { head, record, body, wire: body.slice(0, -1), throughput: hash(throughput) };
}

/** The export of a scheduled judge, run through the launcher over the reports copied from `$EXAMPLE`. */
const PUBLISH = [
  '--',
  'bash',
  '-ec',
  'folder="$ARCHITECT_OS_RUN_DIR/reports"; mkdir -p "$folder"; cp "$EXAMPLE"/mutation-* "$folder/"; node tools/test-gate/report-files.mjs publish',
];

/** `report-files.mjs publish` in a scheduled judge of `sha` whose reports hold `files`: what it exports to Maintain. */
function exported(files: Record<string, string>, digest: string, sha: string): string[] {
  const scratch = mkdtempSync(join(tmpdir(), 'full-refusal-'));
  const output = join(scratch, 'out');
  const env = {
    ...process.env,
    ...scope,
    GITHUB_SHA: sha,
    EXAMPLE: scratch,
    GITHUB_OUTPUT: output,
    AOS_FULL_COMPARISON: digest,
  };
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(scratch, name), text);
    writeFileSync(output, '');
    const proc: SpawnSyncReturns<string> = spawnSync(join(ROOT, 'aos'), PUBLISH, {
      cwd: ROOT,
      encoding: 'utf8',
      env,
    });
    assert.equal(proc.status, 0, proc.stderr);
    return readFileSync(output, 'utf8').trimEnd().split('\n').slice(1);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The reports of a judge that holds the claim and the record of its plan. */
const reportsOf = (judged: Judged) => ({
  'mutation-observation.json': judged.body,
  'mutation-full-refusal.json': judged.record,
});

/** The scheduled judge exports the claim only while the record of the plan and the committed throughput match it. */
function assertExportBound(standing: Judged): void {
  const files = reportsOf(standing);
  assert.deepEqual(exported(files, hash(standing.body), standing.head), [
    'mutation_observation=' + standing.wire,
  ]);
  for (const [name, text] of [
    ['mutation-full-refusal.json', standing.record.replace('"lanes":12', '"lanes":11')],
    ['mutation-full-refusal.json', standing.record.replace('"hourMs":3600000', '"hourMs":3600001')],
    ['mutation-full-refusal.json', standing.record.replace('79248637', '79260001')],
    ['mutation-full-refusal.json', standing.record.replace('"lowerBounds":[]', '"lowerBounds":["judgeMs"]')],
    ['mutation-full-refusal.json', standing.record.replace(standing.throughput, hash('other'))],
    ['mutation-observation.json', standing.body.replace(standing.throughput, hash('other'))],
  ] as const) {
    const changed = { ...files, [name]: text };
    assert.deepEqual(exported(changed, hash(changed['mutation-observation.json']), standing.head), [], name);
  }
  const { ['mutation-full-refusal.json']: _record, ...unrecorded } = files;
  assert.deepEqual(exported(unrecorded, hash(standing.body), standing.head), []);
}

/** Maintain holds the one intent of the refusal, which names the estimate, the target and the levers, green. */
async function assertIntentHeld(standing: Judged, inputs: Inputs, day: string): Promise<void> {
  const held = await consume({ ...inputs, AOS_MUTATION_OBSERVATION: standing.wire });
  assert.equal(held.code, 0, held.lines.join(''));
  assert.deepEqual(held.names, [INTENT]);
  assert.deepEqual(held.lines, [
    `record mutation-full failure record ${day} run 500 attempt 4\n`,
    'finding mutation-full not confirmed; no intent\n',
    `record mutation-full-refused failure queue-eligible ${day} run 500 attempt 4\n`,
    `queue mutation-full-refused held for the operator's triage: ${INTENT}\n`,
  ]);
  assert.ok(held.text.startsWith('# Intent: Bring the full mutation pass under the hour\n'), held.text);
  const evidence = [
    `Detected by mutation-full.yml, job mutation-full, run 500, attempt 4, on ${day}.`,
    'Commit: ' +
      standing.head +
      '. Refused by its estimate: 12 lanes, 1321 minutes estimated, against a target under 60 minutes.',
    'Report archive 115 (SHA-256): ' + source.AOS_MUTATION_ARCHIVE,
    'Throughput SHA-256: ' + standing.throughput,
  ];
  assert.ok(held.text.includes(evidence.join('\n\n')), held.text);
  for (const lever of [
    'docs/design/journal/272.md',
    'a run of the whole suite at least three times faster',
    'Stryker workers per runner (journal 273)',
    'the replay of a lane in parallel processes',
    'more simultaneous jobs for the pass',
    'the judge measured instead of its lower bound',
  ])
    assert.ok(held.text.includes(lever), lever);
  const form = parseIntentForm(JSON.parse(read('tools/plan/intent-form.json')));
  assert.throws(() => parseIntent(form, held.text), /INTENT_FIELD_VALUE_NOT_ACCEPTED: Status/);
  assert.ok(parseIntent(form, held.text.replace('Status: draft', 'Status: ready')));
}

/** A plan under the hour refused on a lower bound is the same outcome, the bound named in its intent. */
async function assertBoundNamed(box: Box, inputs: Inputs): Promise<Claim> {
  const bounded = await judgedRefusal(box, { lanes: 1, estimateMs: 1_851_398, lowerBounds: ['judgeMs'] }, 0);
  assert.deepEqual(exported(reportsOf(bounded), hash(bounded.body), bounded.head), [
    'mutation_observation=' + bounded.wire,
  ]);
  const onBounds = await consume({ ...inputs, AOS_MUTATION_OBSERVATION: bounded.wire });
  assert.equal(onBounds.code, 0, onBounds.lines.join(''));
  assert.deepEqual(onBounds.names, [INTENT]);
  assert.ok(
    onBounds.text.includes(
      'Refused by its estimate: 1 lanes, 31 minutes estimated, against a target under 60 minutes, on the lower bounds judgeMs.',
    ),
    onBounds.text,
  );
  return JSON.parse(bounded.wire) as Claim;
}

/** At the hour exactly the estimate refuses on its own; under it, the bounds are named, each one. */
async function assertEdgesNamed(claim: Claim, boundedClaim: Claim, inputs: Inputs): Promise<void> {
  for (const [changes, said] of [
    [{ estimateMs: 3_600_000 }, 'against a target under 60 minutes.'],
    [{ lowerBounds: ['judgeMs', 'j'] }, 'against a target under 60 minutes, on the lower bounds judgeMs, j.'],
  ] as const) {
    const base = 'estimateMs' in changes ? claim : boundedClaim;
    const edge = await consume({
      ...inputs,
      AOS_MUTATION_OBSERVATION: JSON.stringify({ ...base, ...changes }),
    });
    assert.equal(edge.code, 0, edge.lines.join(''));
    assert.deepEqual(edge.names, [INTENT]);
    assert.ok(edge.text.includes(said), edge.text);
  }
}

/** The scheduled pass a week later, nothing changed: the refusal is recorded and dated, green, no second intent. */
async function assertRecordedAfter(box: Box, refused: Refusal, inputs: Inputs): Promise<void> {
  const unchanged = await judgedRefusal(box, refused, 7);
  assert.equal((JSON.parse(unchanged.wire) as { standing: boolean }).standing, false);
  const later = (JSON.parse(unchanged.wire) as { observedUtcDay: string }).observedUtcDay;
  const again = await consume({ ...inputs, AOS_MUTATION_OBSERVATION: unchanged.wire });
  assert.equal(again.code, 0, again.lines.join(''));
  assert.deepEqual(again.names, []);
  assert.deepEqual(again.lines, [
    `record mutation-full failure record ${later} run 500 attempt 4\n`,
    'finding mutation-full not confirmed; no intent\n',
    `record mutation-full-refused failure record ${later} run 500 attempt 4\n`,
    'finding mutation-full-refused held already, unchanged since the run that held it; no intent\n',
  ]);
}

/** Every step of the judge but the refusal, each changed alone: joined to the refusal, it is no claim. */
const OTHER_STEPS = {
  AOS_MUTATION_REFUSED: 'success',
  AOS_MUTATION_REPLAY: 'success',
  AOS_MUTATION_COMPARE: 'failure',
  AOS_MUTATION_EXPORT: 'failure',
  AOS_MUTATION_UPLOAD: 'failure',
};

/** Each claim outside its schema, on the hour (`claim`) or on a lower bound (`bounded`). */
const BROKEN_CLAIMS = [
  ['claim', 'lanes', 0],
  ['claim', 'estimateMs', 0],
  ['claim', 'hourMs', 3_600_001],
  ['claim', 'lowerBounds', ['judgeMs']],
  ['bounded', 'lowerBounds', []],
  ['bounded', 'estimateMs', 3_600_000],
  ['bounded', 'lowerBounds', ['JudgeMs']],
  ['bounded', 'lowerBounds', ['judgeMs!']],
  ['bounded', 'lowerBounds', ['']],
  ['claim', 'throughput', 'a'],
  ['claim', 'standing', 'yes'],
  ['claim', 'kind', 'refused'],
  ['claim', 'added', 1],
] as const;

/** A refusal joined to any other step of its judge, or outside its schema, is no claim: red, by name, no intent. */
async function assertUnboundRefused(
  standing: Judged,
  claims: Record<'claim' | 'bounded', Claim>,
  inputs: Inputs,
) {
  const reject = async (changes: NodeJS.ProcessEnv) => {
    const checked = await consume({ ...inputs, AOS_MUTATION_OBSERVATION: standing.wire, ...changes });
    assert.equal(checked.code, 2, JSON.stringify(changes));
    assert.equal(
      checked.lines.at(-1),
      'architect-os watch: MAINTAIN_DATE_UNAVAILABLE\n',
      JSON.stringify(changes),
    );
    assert.deepEqual(checked.names, [], JSON.stringify(changes));
  };
  for (const [key, value] of Object.entries(OTHER_STEPS)) {
    await reject({ [key]: value });
    await reject({ [key]: undefined });
  }
  for (const [base, key, value] of BROKEN_CLAIMS)
    await reject({ AOS_MUTATION_OBSERVATION: JSON.stringify({ ...claims[base], [key]: value }) });
}

Then(
  'a pass refused by its estimate holds one intent while what decides it is new, and records the refusal after',
  async function () {
    const box = repository(this);
    box.write(THROUGHPUT, read(THROUGHPUT));
    box.commit('the committed throughput');
    const refused = { lanes: 12, estimateMs: 79_248_637, lowerBounds: [] };
    const standing = await judgedRefusal(box, refused, 0);
    const claim = JSON.parse(standing.wire) as Claim;
    assert.equal(claim['standing'], true);
    const inputs = { ...source, ...refusedSteps, GITHUB_SHA: standing.head };
    assertExportBound(standing);
    await assertIntentHeld(standing, inputs, claim['observedUtcDay'] as string);
    const boundedClaim = await assertBoundNamed(box, inputs);
    await assertEdgesNamed(claim, boundedClaim, inputs);
    await assertRecordedAfter(box, refused, inputs);
    await assertUnboundRefused(standing, { claim, bounded: boundedClaim }, inputs);
  },
);
