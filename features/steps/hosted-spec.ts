import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { ROOT, Then } from './helpers.js';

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
    assert.ok(!existsSync(join(producer, 'mcp-server', 'index.js')));
    assert.ok(!existsSync(join(work, 'reviewed-spec')));
    assert.ok(!existsSync(join(work, 'reviewed-plan')));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

Then(
  'the generation entry point reports {string} for {string} and leaves no proposal',
  (refusal: string, fault: string) => {
    const parent = privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['spec-planning']);
    const sha = randomBytes(20).toString('hex');
    const session = join(parent, 'define-' + sha);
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
          fault,
          sha,
        ],
        { encoding: 'utf8', cwd: ROOT, env: { ...process.env, RUNNER_TEMP: work } },
      );
      assert.ifError(run.error);
      assert.equal(run.status, 1, run.stderr);
      const answered = refusal !== 'none';
      // One send, even after a 401: the subscription has no refresh, so a second would repeat the first.
      assert.equal(run.stdout, 'proposal\nworktree\ntree\nintent\n' + (answered ? 'messages\n' : ''));
      const [status, type] = refusal.split(' ');
      const activity = {
        last_batch: 'draft',
        reserved: 1,
        received: 0,
        account_refused: 0,
        receipt_refused: 1,
      };
      assert.equal(
        run.stderr,
        [
          ...(answered ? [JSON.stringify({ message_refusal: { status: Number(status), type } })] : []),
          JSON.stringify({ evidence: ['refusal.json'] }),
          JSON.stringify({ activity, categories: ['model_route'] }),
          'SPEC_DEFINE_FAILED',
          '',
        ].join('\n'),
      );
      assert.deepEqual(readdirSync(join(work, 'reviewed-spec')), []);
      assert.deepEqual(JSON.parse(readFileSync(join(work, 'refused-spec', 'refusal.json'), 'utf8')), {
        status: 'failed',
        step: 'draft',
        reasons: ['route_refused (reply_error): fixture-detail'],
        activity,
      });
      assert.ok(existsSync(join(session, '.lease-1.done')));
      const journal = readFileSync(join(session, '.host.json'), 'utf8');
      assert.match(journal, /SPEC_NATIVE_RECEIPT_REFUSED/);
      assert.doesNotMatch(journal, /fixture-private-/);
    } finally {
      rmSync(session, { recursive: true, force: true });
      if (work) rmSync(work, { recursive: true, force: true });
    }
  },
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
          define_refusal_v1:
            trial === 'blocked claims'
              ? {
                  blocked_claims: [
                    {
                      claim_type: 'acceptance_criteria_completeness',
                      claim_id: 'AC-002',
                      ordinal: 2,
                      verdict: 'FAIL',
                    },
                    { claim_type: 'test_coverage', claim_id: null, ordinal: 3, verdict: 'FAIL' },
                  ],
                }
              : undefined,
        }),
      );
    if (!published) lines.push(code);
    assert.equal(run.stderr, lines.map((line) => line + '\n').join(''));
  },
);
