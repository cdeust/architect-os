import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { hash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApiPricing, parseModelPreset } from '@architect-os/contracts';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { ROOT, Then } from './helpers.js';

// Match only public fields. The private journal, proposal and provider payload must stay out of this file.
function readCost(work: string, stage: string, sha: string, attempt: string, step = 'demo') {
  const raw = readFileSync(join(work, 'hosted-cost.json'), 'utf8');
  assert.doesNotMatch(raw, /fixture|Extend clsx|Sets are ignored|Bearer|private_field|private upstream/);
  const bytes = readFileSync(join(ROOT, 'tools/define/pricing.json'));
  const { models, ...pricing } = parseApiPricing(JSON.parse(bytes.toString('utf8')));
  const { attempts, totals, outcome, duration_ms, ...metadata } = JSON.parse(raw);
  assert.ok(Number.isSafeInteger(duration_ms) && duration_ms >= 0);
  assert.deepEqual(metadata, {
    version: 1,
    repository: 'cdeust/architect-os',
    step,
    stage,
    execution_sha: sha,
    run_id: '307',
    run_attempt: attempt,
    pricing: { ...pricing, sha256: hash('sha256', bytes) },
    billing: 'unconfirmed',
    ci: { source: 'unknown' },
  });
  assert.ok(Array.isArray(attempts));
  return { attempts, totals, outcome, models };
}

function checkMessages(work: string, sha: string, trial: string, calls: number, refused: boolean) {
  const plan = trial === 'plan';
  const { attempts, totals, outcome, models } = plan
    ? readCost(work, 'plan', sha, '1', 'clsx-set')
    : readCost(work, 'spec', sha, '1');
  const preset = parseModelPreset(JSON.parse(readFileSync(join(ROOT, 'tools/plan/models.json'), 'utf8')));
  const known = { low: 0, high: 0 };
  const interrupted = trial === 'interruption';
  const absent = interrupted || trial === 'transport' || trial === 'rate limit';
  assert.equal(outcome, plan ? 'success' : interrupted ? 'running' : 'failed');
  assert.equal(attempts.length, calls);
  for (const [batch, turn] of attempts.entries()) {
    const ordinal = batch + 1;
    const partial = trial === 'partial retry' && ordinal === 2;
    const review = plan && ordinal === 2;
    const { provider, model } = review ? preset.planning.reviewer : preset.planning.drafter;
    const price = models[model]!;
    // Price each role's four counters directly against the committed tariff.
    const fixed = 1000 * price.input + 25 * price.output + 10 * price.cache_read;
    const low = ((fixed + 100 * price.cache_write_5m) / 1e6) * ordinal;
    const high = ((fixed + 100 * price.cache_write_1h) / 1e6) * ordinal;
    if (!absent && !partial) {
      known.low += low;
      known.high += high;
    }
    const { duration_ms, ...fields } = turn;
    assert.ok(Number.isSafeInteger(duration_ms) && duration_ms >= 0);
    assert.deepEqual(fields, {
      ordinal,
      batch,
      index: 0,
      purpose: review ? 'review' : 'draft',
      role: review ? 'review' : 'generation',
      provider,
      model,
      status: interrupted ? 'sent' : refused ? 'refused' : 'completed',
      usage: absent
        ? null
        : {
            input_tokens: 1000 * ordinal,
            output_tokens: 25 * ordinal,
            cache_creation_input_tokens: 100 * ordinal,
            cache_read_input_tokens: partial ? null : 10 * ordinal,
          },
      amount:
        absent || partial
          ? { source: 'unknown', currency: 'USD', low: null, high: null }
          : { source: 'estimate', currency: 'USD', low, high },
    });
  }
  const complete = !absent && trial !== 'partial retry';
  assert.deepEqual(totals, {
    complete,
    currency: 'USD',
    unknown: complete ? 0 : 1,
    low: complete ? known.low : null,
    high: complete ? known.high : null,
    known,
  });
  // Feed the actual producer snapshot to the reader, including the last write before a hard stop.
  const step = plan ? 'clsx-set' : 'demo';
  writeFileSync(
    join(work, 'run.json'),
    JSON.stringify({
      databaseId: 307,
      attempt: 1,
      url: 'https://github.com/cdeust/architect-os/actions/runs/307/attempts/1',
      event: 'workflow_run',
      workflowName: 'Loop stage',
      displayTitle: 'Loop stage step/' + step + ' ' + sha,
      status: 'completed',
      headBranch: 'main',
      headSha: 'a'.repeat(40),
      jobs: [
        {
          name: 'loop / generate and review ' + (plan ? 'plan' : 'spec'),
          conclusion: plan ? 'success' : 'failure',
          startedAt: '2026-12-20T10:00:00Z',
          completedAt: '2026-12-20T10:00:03Z',
        },
      ],
    }),
  );
  const summary = spawnSync(process.execPath, ['scripts/loop-cost.mjs', step, work], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(summary.status, 0, summary.stderr);
  const audit = JSON.parse(summary.stdout);
  assert.deepEqual(audit.model, totals);
  assert.equal(audit.runs[0].execution_sha, sha);
  assert.equal(audit.delivered, false);
}

function exercise(command: string, trial: string, output: string, expected: string) {
  const work = mkdtempSync(join(tmpdir(), 'spec-job-'));
  const producer = join(work, '.spec-producer');
  try {
    if (trial === 'occupied folder') mkdirSync(producer);
    // The test transport has no network fallback. Count every request, including attempted exchanges.
    const run = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'features/fixtures/hosted-spec.mjs', command, trial, work],
      {
        encoding: 'utf8',
        cwd: ROOT,
        env: {
          ...process.env,
          GITHUB_TOKEN: 'fixture-only',
          GITHUB_REPOSITORY: 'cdeust/architect-os',
          GITHUB_RUN_ID: '307',
          GITHUB_RUN_ATTEMPT: '2',
          STAGE: command === 'provision' ? 'spec' : command,
          STAGE_ATTEMPT: trial === 'a partial rerun' ? '1' : '2',
          STEP: 'demo',
          EXECUTION_SHA: trial === 'a moving reference' ? 'main' : 'a'.repeat(40),
          RUNNER_TEMP: work,
        },
      },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.stdout.trim(), output);
    assert.equal(run.stderr.trim(), expected);
    if (output === 'proposal') {
      const { attempts, totals, outcome } = readCost(work, command, 'a'.repeat(40), '2');
      assert.equal(outcome, 'failed');
      assert.deepEqual(attempts, []);
      assert.deepEqual(totals, {
        complete: true,
        currency: 'USD',
        unknown: 0,
        low: 0,
        high: 0,
        known: { low: 0, high: 0 },
      });
    }
    assert.ok(!existsSync(join(producer, 'mcp-server', 'index.js')));
    assert.ok(!existsSync(join(work, 'reviewed-spec')));
    assert.ok(!existsSync(join(work, 'reviewed-plan')));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function exerciseMessages(trial: string, code?: string) {
  const parent = privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['spec-planning']);
  const sha = randomBytes(20).toString('hex');
  const plan = trial === 'plan';
  let name = 'define-' + sha;
  if (plan) {
    const { settingsForLauncher } = await import(
      new URL('../../scripts/planning-launcher.mjs', import.meta.url).href
    );
    name = 'plan-' + sha + '-' + hash('sha256', settingsForLauncher().policy);
  }
  const session = join(parent, name);
  // Reserve the directory exclusively. The parent cleans it even if the child exits early.
  mkdirSync(session, { mode: 0o700 });
  let work: string | undefined;
  try {
    work = mkdtempSync(join(tmpdir(), 'spec-refusal-'));
    const run = spawnSync(
      process.execPath,
      [
        '--experimental-test-module-mocks',
        '--disable-warning=ExperimentalWarning',
        '--import',
        'tsx',
        'features/fixtures/hosted-message.mjs',
        trial,
        sha,
      ],
      { encoding: 'utf8', cwd: ROOT, env: { ...process.env, RUNNER_TEMP: work } },
    );
    assert.ifError(run.error);
    if (plan) {
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stderr, '');
      assert.equal(
        run.stdout,
        'proposal\ntree\nspec\nspec\nspec\nintent\nidentity\nexchange\nmessages\nmessages\n',
      );
      assert.deepEqual(readdirSync(join(work, 'reviewed-plan', 'steps', '_review', 'clsx-set')).sort(), [
        'plan.md',
        'policy.json',
        'reviewed-plan.json',
      ]);
      assert.ok(existsSync(join(session, '.lease-1.done')));
      checkMessages(work, sha, trial, 2, false);
      return;
    }
    const interrupted = trial === 'interruption';
    const calls = trial === 'revised draft' || trial === 'partial retry' ? 2 : 1;
    assert.equal(run.status, interrupted ? 2 : 1, run.stderr);
    assert.equal(run.stdout, 'proposal\ntree\nintent\nidentity\nexchange\n' + 'messages\n'.repeat(calls));
    assert.deepEqual(readdirSync(join(work, 'reviewed-spec')), []);
    checkMessages(work, sha, trial, calls, !!code);
    if (interrupted) {
      assert.equal(run.stderr, '');
      return;
    }
    const activity = {
      last_batch: 'draft',
      reserved: calls,
      received: code ? 0 : calls,
      account_refused: 0,
      receipt_refused: code ? 1 : 0,
    };
    assert.equal(
      run.stderr,
      [
        ...(code ? [JSON.stringify({ message_refusal: code })] : []),
        JSON.stringify({ activity, categories: [code ? 'model_route' : 'scope_review'] }),
        'SPEC_DEFINE_FAILED',
        '',
      ].join('\n'),
    );
    assert.ok(existsSync(join(session, '.lease-1.done')));
    const journal = readFileSync(join(session, '.host.json'), 'utf8');
    assert.match(journal, code ? /SPEC_NATIVE_RECEIPT_REFUSED/ : /fixture-model-answer/);
    assert.doesNotMatch(journal, /fixture-private-/);
  } finally {
    rmSync(session, { recursive: true, force: true });
    if (work) rmSync(work, { recursive: true, force: true });
  }
}

Then(
  'the generation entry point reports {string} for {string} and leaves no proposal',
  (code: string, fault: string) => exerciseMessages(fault, code),
);

Then('the Define job preserves the cost of {string} without publishing', (trial: string) =>
  exerciseMessages(trial),
);

Then('the Plan job packages its proposal and prices drafting and review separately', () =>
  exerciseMessages('plan'),
);

Then('the hosted producer refuses {string} without writing a bundle', (trial: string) => {
  exercise('provision', trial, trial === 'occupied folder' ? '' : 'bundle', 'SPEC_PROVISION_FAILED');
});

Then(
  'the hosted {string} job with {string} reports {string} before inference',
  (stage: string, trial: string, expected: string) => {
    exercise(
      stage,
      trial,
      stage === 'build' || trial === 'a moving reference' || trial === 'a partial rerun' ? '' : 'proposal',
      expected,
    );
  },
);

Then(
  'the hosted Define outcome {string} emits only {string} and {string}',
  (trial: string, code: string, categories: string) => {
    const run = spawnSync(process.execPath, ['features/fixtures/define-refusal.mjs', trial], {
      encoding: 'utf8',
      cwd: ROOT,
    });
    assert.ifError(run.error);
    const published = code === 'publish';
    assert.equal(run.status, published ? 0 : 1, run.stderr);
    assert.equal(run.stdout, published ? 'publish\n' : '');
    const lines = [];
    if (code.startsWith('SPEC_DEFINE_'))
      lines.push(
        JSON.stringify({
          activity: { last_batch: 'judge', reserved: 4, received: 3, account_refused: 2, receipt_refused: 1 },
          categories: categories === 'none' ? [] : categories.split(','),
        }),
      );
    if (!published) lines.push(code);
    assert.equal(run.stderr, lines.map((line) => line + '\n').join(''));
  },
);
