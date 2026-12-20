import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { readFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, Then } from './helpers.js';

const sha = '1'.repeat(40);
const step = 'audit-test';
const prices = readFileSync(join(ROOT, 'tools/define/pricing.json'));
const { version, source, read_on, unit } = JSON.parse(prices.toString());
const pricing = { version, source, read_on, unit, sha256: hash('sha256', prices) };

function example(trial: string) {
  const parent = mkdtempSync(join(tmpdir(), 'audit-example-'));
  const folders: string[] = [];
  try {
    for (const [i, stage] of ['intent', 'spec', 'plan', 'build'].entries()) {
      const dir = mkdtempSync(join(parent, stage));
      folders.push(dir);
      const n = i + 1;
      const attempt = stage === 'plan' && trial === 'prior attempt' ? 2 : 1;
      const intent = stage === 'intent';
      const build = stage === 'build';
      const change = stage === 'plan' && trial === 'different change' ? 'private' : step;
      const title = intent ? 'Intent delivery' : 'Loop stage step/' + change + ' ' + sha;
      const names = intent
        ? ['deliver-intent / prepare', 'deliver-intent / publish intent step/' + step]
        : build
          ? ['loop / build', 'loop / deliver build / gate', 'loop / deliver build / publish']
          : ['loop / generate and review ' + stage, 'deliver-spec / publish ' + stage + ' step/' + step];
      if (stage === 'plan' && trial === 'private job') names.push('private');
      if (stage === 'plan' && trial === 'partial jobs') names.splice(0, names.length, 'loop / decide');
      if (stage === 'plan' && trial === 'publication retry') names.pop();
      writeFileSync(
        join(dir, 'run.json'),
        JSON.stringify({
          databaseId: n,
          attempt,
          url: 'https://github.com/cdeust/architect-os/actions/runs/' + n + '/attempts/' + attempt,
          workflowName: intent ? 'Intent delivery' : 'Loop stage',
          event: intent ? 'workflow_dispatch' : 'workflow_run',
          displayTitle: title,
          status: 'completed',
          headBranch: 'main',
          headSha: sha,
          jobs: names.map((name) => ({
            name,
            conclusion: 'success',
            startedAt: '2026-12-20T10:00:00Z',
            completedAt: '2026-12-20T10:00:03Z',
          })),
        }),
      );
      if (intent || (stage === 'plan' && ['missing receipt', 'partial jobs'].includes(trial))) continue;
      if (stage === 'plan' && trial === 'publication retry') {
        const retry = mkdtempSync(join(parent, 'retry'));
        folders.push(retry);
        const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
        run.attempt = 2;
        run.url = run.url.slice(0, -1) + '2';
        run.jobs[0].name = 'deliver-spec / publish plan step/' + step;
        writeFileSync(join(retry, 'run.json'), JSON.stringify(run));
      }
      const unknown = stage === 'plan' && trial === 'unknown usage';
      const open = stage === 'plan' && trial === 'interruption';
      const attempts = (build ? ['build', 'review'] : ['generation']).map((role, index) => ({
        ordinal: trial === 'repeated ordinal' ? 1 : index + 1,
        role: trial === 'wrong role' && build ? 'generation' : role,
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        duration_ms: 10,
        ...(build ? {} : { batch: 0, index, purpose: 'draft' }),
        usage:
          unknown || trial === 'no counters'
            ? null
            : {
                input_tokens: 0,
                output_tokens: 100000,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
              },
        status: open || (stage === 'plan' && trial === 'premature close') ? 'received' : 'completed',
        amount: {
          source: unknown ? 'unknown' : build ? 'sdk' : 'estimate',
          currency: 'USD',
          low: unknown ? null : 1,
          high: unknown ? null : 1,
        },
      }));
      const low = build ? 2 : 1;
      const totals = {
        complete: !unknown && !open,
        currency: 'USD',
        unknown: unknown ? 1 : 0,
        low: unknown || open ? null : low,
        high: unknown || open ? null : low,
        known: { low: unknown ? 0 : low, high: unknown ? 0 : low },
      };
      const report = {
        version: 1,
        pricing:
          trial === 'old tariff' && stage === 'plan' ? { ...pricing, sha256: '0'.repeat(64) } : pricing,
        repository: 'cdeust/architect-os',
        step,
        stage,
        execution_sha: sha,
        run_id: String(trial === 'wrong run' ? 0 : n),
        run_attempt: String(attempt),
        outcome: open ? 'running' : 'success',
        attempts,
        totals,
      };
      if (stage === 'plan' && trial === 'duplicate slot') {
        attempts.push({ ...attempts[0]!, ordinal: 2 });
        Object.assign(totals, { low: 2, high: 2, known: { low: 2, high: 2 } });
      }
      if (stage === 'plan' && trial === 'empty success') {
        attempts.length = 0;
        Object.assign(totals, { low: 0, high: 0, known: { low: 0, high: 0 } });
      }
      if (trial === 'stale total') totals.high = 999;
      writeFileSync(join(dir, 'hosted-cost.json'), JSON.stringify(report));
      if (stage === 'spec') {
        const copy = join(parent, 'duplicate');
        cpSync(dir, copy, { recursive: true });
        folders.push(copy);
        if (trial === 'conflicting copy')
          writeFileSync(join(copy, 'hosted-cost.json'), JSON.stringify({ ...report, duration_ms: 99 }));
      }
    }
    const result = spawnSync(process.execPath, ['scripts/loop-cost.mjs', step, ...folders], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    return result;
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

Then('the cost reader counts the four supplied stages once and separates runner time', () => {
  const result = example('complete');
  assert.equal(result.status, 0, result.stderr);
  const { runs, delivered, model, ci, billing } = JSON.parse(result.stdout);
  assert.equal(runs.length, 4);
  assert.equal(delivered, true);
  assert.equal(billing, 'unconfirmed');
  assert.deepEqual(ci, { source: 'unknown' });
  assert.equal(runs[0].outcome, 'no_call');
  assert.equal(runs[3].ci.runner_ms, 9000);
  assert.deepEqual(
    runs[3].by_role.map((r: { role: string }) => r.role),
    ['build', 'review'],
  );
  assert.deepEqual(model, {
    complete: true,
    currency: 'USD',
    unknown: 0,
    low: 4,
    high: 4,
    known: { low: 4, high: 4 },
  });
});

Then('the cost reader keeps the subtotal for {string} without claiming full cost', (gap: string) => {
  const result = example(gap);
  assert.equal(result.status, 0, result.stderr);
  const { model, missing_attempts, missing_receipts } = JSON.parse(result.stdout);
  assert.equal(model.complete, false);
  assert.equal(model.low, null);
  assert.equal(model.high, null);
  assert.equal(missing_attempts, gap === 'prior attempt');
  assert.equal(missing_receipts, ['missing receipt', 'partial jobs'].includes(gap) ? 1 : 0);
  assert.deepEqual(
    model.known,
    ['missing receipt', 'unknown usage', 'partial jobs', 'old tariff'].includes(gap)
      ? { low: 3, high: 3 }
      : { low: 4, high: 4 },
  );
});

Then('the cost reader refuses {string} without printing any input', (invalid: string) => {
  const result = example(invalid);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'COST_INPUT_INVALID\n');
});

Then('a publication retry completes delivery without a second generation charge', () => {
  const result = example('publication retry');
  assert.equal(result.status, 0, result.stderr);
  const { runs, delivered, model } = JSON.parse(result.stdout);
  assert.equal(runs.length, 5);
  assert.equal(delivered, true);
  assert.equal(model.low, 4);
  assert.equal(runs[3].outcome, 'no_call');
  assert.equal(runs[3].stage, 'plan');
});
