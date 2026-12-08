// The replay of the frozen mutants of the verifier of the journal (bench/journal-mutants/README.md).
// Plain Node, no dependency: it reads mutants.json, writes one mutant at a time over the target, in the foreground,
// runs the feature with the Cucumber of the repository, and restores the target byte for byte at the end.
import '../../scripts/require-run.mjs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SET = join(ROOT, 'bench', 'journal-mutants', 'mutants.json');
const CUCUMBER = join(ROOT, 'node_modules', '@cucumber', 'cucumber', 'bin', 'cucumber.js');

/** Stops before any mutant is played: exit 2, the reason on stderr. */
function refuse(reason) {
  process.stderr.write(`refused: ${reason}\n`);
  process.exit(2);
}

const args = process.argv.slice(2);
const onlyAt = args.indexOf('--only');
const only = onlyAt === -1 ? null : new Set((args[onlyAt + 1] ?? '').split(',').filter(Boolean));
if (args.some((arg, index) => index !== onlyAt && !(onlyAt !== -1 && index === onlyAt + 1)))
  refuse('usage: replay.mjs [--only <id>,<id>...]');
if (onlyAt !== -1 && only.size === 0) refuse('--only names no mutant');

const set = JSON.parse(readFileSync(SET, 'utf8'));
const target = join(ROOT, set.target);
const feature = set.feature;
const original = readFileSync(target);
const digest = createHash('sha256').update(original).digest('hex');
if (digest !== set.targetSha256)
  refuse(`${set.target} is not the file the set was frozen on (sha256 ${digest}, the set names ${set.targetSha256})`);
if (!existsSync(CUCUMBER)) refuse(`no Cucumber at ${CUCUMBER}: install the dependencies first`);

// Every mutant is checked before any is played: one text, found exactly once, and an outcome with its reason.
const text = original.toString('utf8');
const ids = new Set();
const seen = new Map();
for (const m of set.mutants) {
  if (ids.has(m.id)) refuse(`${m.id} is named twice`);
  ids.add(m.id);
  const count = text.split(m.replaced).length - 1;
  if (count !== 1) refuse(`${m.id}: the text it replaces occurs ${count} times in ${set.target}`);
  if (m.replaced === m.replacement) refuse(`${m.id} changes nothing`);
  if (m.expected !== 'killed' && m.expected !== 'equivalent') refuse(`${m.id}: expected is ${m.expected}`);
  if (m.expected === 'equivalent' && !m.equivalence) refuse(`${m.id} is equivalent without its demonstration`);
  const mutated = text.replace(m.replaced, () => m.replacement);
  const key = createHash('sha256').update(mutated).digest('hex');
  if (seen.has(key)) refuse(`${m.id} gives the same file as ${seen.get(key)}`);
  seen.set(key, m.id);
}
for (const id of only ?? []) if (!ids.has(id)) refuse(`--only names ${id}, which the set does not hold`);

const work = mkdtempSync(join(tmpdir(), 'journal-mutants-'));
const backup = join(work, 'target.orig');
writeFileSync(backup, original);
const details = join(work, 'details.log');
writeFileSync(details, '');

function restore() {
  writeFileSync(target, original);
  return Buffer.compare(readFileSync(target), original) === 0;
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    const identical = restore();
    process.stderr.write(`${signal}: target restored, byte-equal: ${identical}\n`);
    process.exit(130);
  });

/** One run of the feature: its exit, and each failed or unfinished step with its scenario and message. */
function play() {
  const report = join(work, 'cucumber.json');
  writeFileSync(report, '');
  const run = spawnSync(
    process.execPath,
    [CUCUMBER, '--profile', 'replay', '--format', `json:${report}`, feature],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  let scenarios = null;
  try {
    scenarios = JSON.parse(readFileSync(report, 'utf8')).flatMap((f) => f.elements ?? []);
  } catch {
    scenarios = null;
  }
  const steps = (scenarios ?? []).flatMap((scenario) =>
    (scenario.steps ?? []).map((step) => ({ scenario: scenario.name, ...step })),
  );
  return {
    exit: run.status,
    output: `${run.stdout}${run.stderr}`,
    scenarios: scenarios?.length ?? null,
    failed: steps.filter((step) => step.result?.status === 'failed'),
    unfinished: steps.filter((step) => ['undefined', 'ambiguous', 'pending'].includes(step.result?.status)),
  };
}

/** killed: red on a verdict; survived: green; invalid: no report, an unfinished step, or red on a fixture alone. */
function outcomeOf(run) {
  if (run.scenarios === null || run.unfinished.length > 0) return 'invalid';
  if (run.exit === 0 && run.failed.length === 0) return 'survived';
  const verdicts = run.failed.filter(
    (step) => !set.fixtureMessages.some((message) => (step.result.error_message ?? '').includes(message)),
  );
  return run.exit !== 0 && verdicts.length > 0 ? 'killed' : 'invalid';
}

const counts = { killed: 0, equivalent: 0, survived: 0, 'equivalent-killed': 0, invalid: 0 };
let mismatches = 0;
let identical = false;
try {
  const baseline = play();
  if (baseline.exit !== 0 || baseline.scenarios === null || baseline.failed.length > 0 || baseline.unfinished.length > 0) {
    writeFileSync(details, baseline.output);
    refuse(`the baseline is not green: no mutant played (${details})`);
  }
  console.log(`baseline green: ${baseline.scenarios} scenarios of ${feature}; details in ${details}`);
  for (const m of set.mutants) {
    if (only && !only.has(m.id)) continue;
    writeFileSync(target, text.replace(m.replaced, () => m.replacement));
    const run = play();
    const observed = outcomeOf(run);
    const status =
      observed === 'invalid'
        ? 'invalid'
        : m.expected === 'equivalent'
          ? observed === 'survived'
            ? 'equivalent'
            : 'equivalent-killed'
          : observed;
    counts[status] += 1;
    const expected = status === 'killed' || status === 'equivalent';
    if (!expected) mismatches += 1;
    const red = [...new Set(run.failed.map((step) => step.scenario))];
    console.log(
      `${status.toUpperCase().padEnd(17)} ${m.id} ${red.length}/${run.scenarios ?? '?'} red | ${m.labels[0]}`,
    );
    writeFileSync(
      details,
      [
        `${status} ${m.id} exit=${run.exit} scenarios=${run.scenarios}`,
        ...m.labels.map((label) => `  label: ${label}`),
        ...red.slice(0, 5).map((name) => `  red: ${name}`),
        ...run.failed.slice(0, 2).map((step) => `  error: ${(step.result.error_message ?? '').split('\n').slice(0, 4).join(' / ')}`),
        ...(observed === 'invalid' ? [run.output.slice(-1500)] : []),
        '',
      ].join('\n'),
      { flag: 'a' },
    );
  }
} finally {
  identical = restore();
}
const played = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`target restored, byte-equal to the copy taken before the first mutant: ${identical}`);
console.log(
  `TOTAL ${played} played of ${set.mutants.length}: killed ${counts.killed}, equivalent ${counts.equivalent}, ` +
    `survived ${counts.survived}, equivalent but killed ${counts['equivalent-killed']}, invalid ${counts.invalid}`,
);
process.exitCode = identical && mismatches === 0 ? 0 : 1;
