// The report is a replacement snapshot of this job, never a stream of additive deltas.
// Keep only typed counters and host-selected labels. No provider text or private journal is exported.
import { hash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseApiPricing, StepNameSchema, usageModelId } from '@architect-os/contracts';
import { defaultPricingPath } from '../tools/define/dist/src/infrastructure/pricing.js';
import { planningCost } from '../tools/define/dist/src/domain/planning-cost.js';

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const amount = (source, low = null, high = low) => ({ source, currency: 'USD', low, high });
const unknown = () => amount('unknown');

function counters(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return {
    input_tokens: count(raw.input_tokens),
    output_tokens: count(raw.output_tokens),
    cache_creation_input_tokens: count(raw.cache_creation_input_tokens),
    cache_read_input_tokens: count(raw.cache_read_input_tokens),
  };
}

// planningCost expects a complete usage line. Missing fields are not evidence of zero spend.
export function estimate(prices, model, usage) {
  if (!usage || Object.values(usage).includes(null) || !Object.hasOwn(prices.models, model)) return unknown();
  const { low, high } = planningCost([JSON.stringify({ model, ...usage })], prices);
  return amount('estimate', low, high);
}

export function costTotals(attempts, closed) {
  let low = 0,
    high = 0,
    missing = 0;
  for (const turn of attempts) {
    if (turn.amount.source === 'unknown') missing++;
    else {
      low += turn.amount.low;
      high += turn.amount.high;
    }
  }
  const finite = Number.isFinite(low) && Number.isFinite(high);
  const complete =
    closed &&
    finite &&
    !missing &&
    attempts.every((turn) => !['started', 'sent', 'received'].includes(turn.status));
  return {
    complete,
    currency: 'USD',
    unknown: missing,
    low: complete ? low : null,
    high: complete ? high : null,
    known: finite ? { low, high } : null,
  };
}

function context(env) {
  const {
    GITHUB_REPOSITORY: repository,
    GITHUB_RUN_ID: run_id,
    GITHUB_RUN_ATTEMPT: run_attempt,
    STAGE: stage,
    STEP: step,
    EXECUTION_SHA: execution_sha,
  } = env;
  if (
    repository !== 'cdeust/architect-os' ||
    ![run_id, run_attempt].every((id) => typeof id === 'string' && /^[1-9][0-9]*$/.test(id)) ||
    !['spec', 'plan', 'build'].includes(stage) ||
    !StepNameSchema.safeParse(step).success ||
    !/^[0-9a-f]{40}$/.test(execution_sha)
  )
    throw Error('COST_CONTEXT_INVALID');
  return { version: 1, repository, step, stage, execution_sha, run_id, run_attempt };
}

export function rateCard() {
  const bytes = readFileSync(defaultPricingPath());
  const prices = parseApiPricing(JSON.parse(bytes.toString('utf8')));
  const { version, source, read_on, unit } = prices;
  const pricing = { version, source, read_on, unit, sha256: hash('sha256', bytes) };
  return { prices, pricing };
}

export function startHostedCost(env) {
  const identity = context(env);
  const target = join(env.RUNNER_TEMP, 'hosted-cost.json');
  const { prices, pricing } = rateCard();
  const attempts = [];
  const started = performance.now();
  let outcome = 'running';

  function save(first = false) {
    const report = {
      ...identity,
      outcome,
      duration_ms: Math.round(performance.now() - started),
      pricing,
      attempts,
      totals: costTotals(attempts, outcome !== 'running'),
      ci: { source: 'unknown' },
      billing: 'unconfirmed',
    };
    // A hard stop after dispatch must leave at least the last complete pre-dispatch observation.
    const file = first ? target : target + '.pending';
    writeFileSync(file, JSON.stringify(report) + '\n', { flag: 'wx', mode: 0o600 });
    if (!first) renameSync(file, target);
  }
  save(true);

  function open(role, model, fields) {
    if (outcome !== 'running' || typeof model !== 'string' || !usageModelId.test(model))
      throw Error('COST_ATTEMPT_INVALID');
    const began = performance.now();
    const turn = {
      ordinal: attempts.length + 1,
      role,
      provider: 'anthropic',
      model,
      ...fields,
      status: 'started',
      duration_ms: null,
      usage: null,
      amount: unknown(),
    };
    attempts.push(turn);
    save();
    let done = false;
    return (status, changes = {}, final = false) => {
      if (done || outcome !== 'running') throw Error('COST_ATTEMPT_CLOSED');
      done = final;
      Object.assign(turn, changes, { status, duration_ms: Math.round(performance.now() - began) });
      save();
    };
  }

  return {
    beginTurn({ role, model, purpose, batch, index }) {
      if (
        identity.stage === 'build' ||
        !['generation', 'review', 'panel'].includes(role) ||
        !['draft', 'judge', 'review', 'probe'].includes(purpose) ||
        count(batch) === null ||
        count(index) === null
      )
        throw Error('COST_TURN_INVALID');
      const update = open(role, model, { purpose, batch, index });
      let sent = false;
      return {
        sent() {
          sent = true;
          update('sent');
        },
        usage(decoded) {
          const usage = counters(decoded?.usage);
          const cost = decoded?.model === model ? estimate(prices, model, usage) : unknown();
          update('received', { usage, amount: cost });
        },
        finish(reason) {
          if (!sent) update('not_sent', { amount: amount('no_call', 0) }, true);
          else update(reason === undefined ? 'completed' : 'refused', {}, true);
        },
      };
    },
    beginSession({ role, model }) {
      if (identity.stage !== 'build' || !['build', 'review', 'fresh', 'scout'].includes(role))
        throw Error('COST_SESSION_INVALID');
      const update = open(role, model, { usage_scope: 'main_agent_loop', amount_scope: 'session' });
      return (measure) => {
        if (measure?.resultRead !== true) return update('interrupted', {}, true);
        const usage = counters({
          input_tokens: measure.inputTokens,
          output_tokens: measure.outputTokens,
          cache_creation_input_tokens: measure.cacheWriteTokens,
          cache_read_input_tokens: measure.cacheReadTokens,
        });
        // The SDK total already includes per-model costs and retries. Never add those components again.
        const cost =
          Number.isFinite(measure.costUsd) && measure.costUsd >= 0
            ? amount('sdk', measure.costUsd)
            : unknown();
        update(
          measure.completed ? 'completed' : 'failed',
          {
            usage,
            amount: cost,
            cost_by_model_usd: measure.costByModel,
            tokens_by_model: measure.tokensByModel,
          },
          true,
        );
      };
    },
    finish(result) {
      if (!['success', 'failed'].includes(result) || outcome !== 'running')
        throw Error('COST_RESULT_INVALID');
      outcome = result;
      save();
    },
  };
}
