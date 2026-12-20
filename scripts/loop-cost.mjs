// Read only the GitHub attempt metadata and the separate, public receipts. Never read a
// provider log, session journal, candidate bundle or credentials to compute the summary.
import './require-run.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { StepNameSchema, usageModelId } from '@architect-os/contracts';
import { costTotals, estimate, rateCard } from './hosted-cost.mjs';

const repository = 'cdeust/architect-os';
const sha = z.string().regex(/^[0-9a-f]{40}$/);
const positive = z.int().positive();
const job = z.object({
  name: z.string(),
  conclusion: z.string(),
  startedAt: z.string(),
  completedAt: z.string(),
});
const metadata = z.object({
  databaseId: positive,
  attempt: positive,
  url: z.string(),
  displayTitle: z.string(),
  workflowName: z.string(),
  event: z.string(),
  headBranch: z.literal('main'),
  headSha: sha,
  status: z.literal('completed'),
  jobs: z.array(job).nonempty(),
});
const dollars = z.number().finite().nonnegative().nullable();
const counter = z.int().nonnegative();
const counts = z.object({
  input_tokens: counter.nullable(),
  output_tokens: counter.nullable(),
  cache_creation_input_tokens: counter.nullable(),
  cache_read_input_tokens: counter.nullable(),
});
const line = z.object({
  provider: z.literal('anthropic'),
  model: z.string().regex(usageModelId),
  batch: counter.optional(),
  index: counter.optional(),
  purpose: z.enum(['draft', 'judge', 'review', 'probe']).optional(),
  duration_ms: counter.nullable(),
  usage: counts.nullable(),
  ordinal: positive,
  role: z.enum(['build', 'generation', 'panel', 'review', 'fresh', 'scout']),
  status: z.enum([
    'started',
    'sent',
    'received',
    'completed',
    'interrupted',
    'refused',
    'not_sent',
    'failed',
  ]),
  amount: z.object({
    source: z.enum(['estimate', 'unknown', 'sdk', 'no_call']),
    currency: z.literal('USD'),
    low: dollars,
    high: dollars,
  }),
});

function check(ok) {
  if (!ok) throw Error('COST_INPUT_INVALID');
}

function read(directory, name) {
  return JSON.parse(readFileSync(join(directory, name), 'utf8'));
}

function receiptFor(directory, run, stage, step) {
  const receipt = read(directory, 'hosted-cost.json');
  check(
    receipt.version === 1 &&
      receipt.step === step &&
      receipt.stage === stage &&
      receipt.repository === repository &&
      receipt.run_id === String(run.databaseId) &&
      receipt.run_attempt === String(run.attempt) &&
      ['running', 'success', 'failed'].includes(receipt.outcome),
  );
  const attempts = z.array(line).parse(receipt.attempts);
  const { prices, pricing } = rateCard();
  const slots = new Set();
  const build = stage === 'build';
  check(receipt.outcome !== 'success' || attempts.some((t) => t.status === 'completed'));
  for (const [i, turn] of attempts.entries()) {
    const { source, low, high } = turn.amount;
    check(turn.ordinal === i + 1);
    check(
      source === 'unknown' ? low === null && high === null : low !== null && high !== null && low <= high,
    );
    const { role, status, batch, index, purpose } = turn;
    if (build) {
      check(
        ['build', 'review', 'fresh', 'scout'].includes(role) &&
          batch === undefined &&
          index === undefined &&
          purpose === undefined,
      );
      check(['started', 'interrupted', 'completed', 'failed'].includes(status));
      check(
        source === 'unknown' ||
          (source === 'sdk' && low === high && ['completed', 'failed'].includes(status)),
      );
    } else {
      check(
        ['generation', 'review', 'panel'].includes(role) &&
          batch !== undefined &&
          index !== undefined &&
          purpose,
      );
      const slot = batch + '/' + index;
      check(!slots.has(slot));
      slots.add(slot);
      check(!['interrupted', 'failed'].includes(status));
      if (status === 'not_sent')
        check(source === 'no_call' && low === 0 && high === 0 && turn.usage === null);
      else if (source !== 'unknown') {
        check(source === 'estimate' && ['received', 'completed', 'refused'].includes(status));
        check(turn.usage && !Object.values(turn.usage).includes(null));
        if (isDeepStrictEqual(pricing, receipt.pricing))
          check(isDeepStrictEqual(turn.amount, estimate(prices, turn.model, turn.usage)));
      }
    }
  }
  check(isDeepStrictEqual(receipt.totals, costTotals(attempts, receipt.outcome !== 'running')));
  // A different checkout may carry a newer tariff. Keep the observations but do not silently reprice.
  const verified = isDeepStrictEqual(pricing, receipt.pricing);
  for (const turn of attempts) {
    if (!verified && turn.amount.source === 'estimate')
      turn.amount = { source: 'unknown', currency: 'USD', low: null, high: null };
  }
  return { execution_sha: sha.parse(receipt.execution_sha), attempts, outcome: receipt.outcome, receipt };
}

const generation = new Map([
  ['loop / generate and review spec', 'spec'],
  ['loop / generate and review plan', 'plan'],
  ['loop / build', 'build'],
]);

function fromRun(step, directory) {
  const run = metadata.parse(read(directory, 'run.json'));
  const root = 'https://github.com/' + repository + '/actions/runs/' + run.databaseId;
  check(run.url === root + '/attempts/' + run.attempt);
  const intent = run.workflowName === 'Intent delivery' && run.event === 'workflow_dispatch';
  if (!intent) {
    const prefix = 'Loop stage step/' + step + ' ';
    check(
      run.workflowName === 'Loop stage' &&
        run.event === 'workflow_run' &&
        run.displayTitle.startsWith(prefix) &&
        sha.safeParse(run.displayTitle.slice(prefix.length)).success,
    );
  }
  const active = run.jobs.filter((j) => j.conclusion !== 'skipped');
  const publishers = new Map([
    ['deliver-intent / publish intent step/' + step, 'intent'],
    ['deliver-spec / publish spec step/' + step, 'spec'],
    ['deliver-spec / publish plan step/' + step, 'plan'],
    ['loop / deliver build / publish', 'build'],
  ]);
  const delivery = active.filter((j) => publishers.has(j.name));
  const paid = active.filter((j) => generation.has(j.name));
  const publishing = publishers.get(delivery[0]?.name);
  const generating = generation.get(paid[0]?.name);
  check(active.length && paid.length <= 1 && delivery.length <= 1);
  check(!generating || !publishing || generating === publishing);
  check(new Set(run.jobs.map((j) => j.name)).size === run.jobs.length);
  check(
    active.every(
      (j) =>
        j.conclusion &&
        (intent
          ? j.name === 'deliver-intent / prepare' || publishers.get(j.name) === 'intent'
          : generation.has(j.name) ||
            (publishers.has(j.name) && publishers.get(j.name) !== 'intent') ||
            [
              'loop / decide',
              'loop / verify Spec identity',
              'loop / inspect main gate',
              'deliver-spec / prepare',
              'loop / deliver build / gate',
            ].includes(j.name)),
    ),
  );
  if (intent) check(publishing === 'intent');
  const stage = generating ?? publishing ?? 'control';
  const suppressed =
    run.jobs.some((j) => j.name === 'loop / build' && j.conclusion === 'skipped') &&
    run.jobs.some((j) => j.name.startsWith('loop / generate and review') && j.conclusion === 'skipped');
  const noCall =
    intent ||
    (!generating && suppressed) ||
    (run.attempt > 1 &&
      publishing &&
      !generating &&
      active.every(
        (j) =>
          publishers.has(j.name) ||
          ['deliver-spec / prepare', 'loop / deliver build / gate'].includes(j.name),
      ));
  const report = existsSync(join(directory, 'hosted-cost.json'));
  check(!report || paid.length === 1);
  // A checkout failure and a hard stop can both leave no report. Never infer zero from an absent receipt.
  const source = report
    ? receiptFor(directory, run, stage, step)
    : {
        execution_sha: intent ? run.headSha : null,
        attempts: [],
        outcome: noCall ? 'no_call' : 'missing',
      };
  const time = active.map((j) => Date.parse(j.completedAt) - Date.parse(j.startedAt));
  const runner_ms = time.every((ms) => Number.isFinite(ms) && ms >= 0)
    ? time.reduce((a, b) => a + b, 0)
    : null;
  return {
    run_id: run.databaseId,
    run_attempt: run.attempt,
    launcher_sha: run.headSha,
    stage,
    ...source,
    trigger_sha: intent ? run.headSha : run.displayTitle.slice(-40),
    publication: !delivery.length ? 'not_run' : delivery[0].conclusion === 'success' ? 'success' : 'failed',
    ci: { runner_ms, source: 'unknown' },
  };
}

export function summarize(step, directories) {
  StepNameSchema.parse(step);
  check(directories.length);
  const unique = new Map();
  for (const directory of directories) {
    const record = fromRun(step, directory);
    const key = record.run_id + '/' + record.run_attempt;
    check(!unique.has(key) || isDeepStrictEqual(record, unique.get(key)));
    unique.set(key, record);
  }
  const runs = [...unique.values()].sort((a, b) => a.run_id - b.run_id || a.run_attempt - b.run_attempt);
  const gaps = runs.some((r) => r.run_attempt > 1 && !unique.has(r.run_id + '/' + (r.run_attempt - 1)));
  const closed = (r) => r.outcome !== 'missing' && r.outcome !== 'running';
  const model = costTotals(
    runs.flatMap((r) => r.attempts),
    !gaps && runs.every(closed),
  );
  const published = (stage) =>
    runs.some(
      (r) =>
        r.stage === stage &&
        r.publication === 'success' &&
        (stage === 'intent' ||
          runs.some(
            (prev) =>
              prev.run_id === r.run_id &&
              prev.run_attempt <= r.run_attempt &&
              prev.trigger_sha === r.trigger_sha &&
              prev.stage === stage &&
              prev.outcome === 'success',
          )),
    );
  return {
    step,
    scope: 'supplied_attempts',
    billing: 'unconfirmed',
    missing_attempts: gaps,
    missing_receipts: runs.filter((r) => r.outcome === 'missing').length,
    delivered: ['intent', 'spec', 'plan', 'build'].every(published),
    model,
    ci: { source: 'unknown' },
    runs: runs.map(({ attempts, receipt: _receipt, ...r }) => ({
      ...r,
      model: costTotals(attempts, closed(r)),
      by_role: [...new Set(attempts.map((t) => t.role))].map((role) => ({
        role,
        ...costTotals(
          attempts.filter((t) => t.role === role),
          closed(r),
        ),
      })),
    })),
  };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(summarize(process.argv[2], process.argv.slice(3)), null, 2));
  } catch {
    console.error('COST_INPUT_INVALID');
    process.exitCode = 1;
  }
}
