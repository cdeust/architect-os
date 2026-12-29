import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseStepPolicy } from '@architect-os/sandbox';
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
    const grant = fault.startsWith('OpenAI ');
    const stage = fault === 'OpenAI unavailable panel' ? 'plan' : 'spec';
    const parent = privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['spec-planning']);
    const sha = randomBytes(20).toString('hex');
    const session = join(parent, (stage === 'plan' ? 'plan-' : 'define-') + sha);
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
        {
          encoding: 'utf8',
          cwd: ROOT,
          env: {
            ...process.env,
            RUNNER_TEMP: work,
            AOS_STAGE_PROVIDER: grant || fault === 'wrong provider' ? 'openai' : 'anthropic',
          },
        },
      );
      assert.ifError(run.error);
      assert.equal(run.status, 1, run.stderr);
      // The launcher checks the provider against the accepted Intent before creating a worktree.
      let selected = 'proposal\ntree\nintent\n';
      if (grant) {
        selected += 'checked policy\n';
        if (fault !== 'OpenAI mixed credentials')
          selected += 'Responses host\nprobe gpt-6.2-astra\nprobe gpt-6.2-sol\nprobe gpt-6.1-sol\n';
      }
      if (fault === 'wrong provider' || (grant && refusal !== 'none')) {
        assert.equal(run.stdout, selected);
        assert.equal(run.stderr, refusal + '\n');
        assert.deepEqual(readdirSync(session), []);
        assert.deepEqual(readdirSync(join(work, 'reviewed-' + stage)), []);
        assert.ok(!existsSync(join(work, 'refused-' + stage)));
        return;
      }
      const answered = refusal !== 'none';
      // Define verifies the same blob again against the selected routes and the original source digest.
      // One send, even after a 401: the subscription has no refresh, so a second would repeat the first.
      const request = grant
        ? 'intent\nResponses request\n'
        : 'worktree\nintent\n' + (answered ? 'messages\n' : '');
      assert.equal(run.stdout, selected + request, run.stderr);
      const [status, type] = refusal.split(' ');
      const activity = {
        last_batch: 'draft',
        reserved: 1,
        received: 0,
        account_refused: 0,
        last_batch_refused: 0,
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

interface Launcher {
  settings: Record<'drafter' | 'reviewer' | 'panel_reviewer', { account: string; quota: number }> & {
    session_limit_seconds: number;
    verdict_cap: number;
  };
  policy: Buffer;
}

async function launcherSettings(): Promise<Launcher> {
  const { settingsForLauncher } = (await import(
    pathToFileURL(join(ROOT, 'scripts/planning-launcher.mjs')).href
  )) as { settingsForLauncher(): Promise<Launcher> };
  return settingsForLauncher();
}

Then(
  'the planning roles of the launcher share one account without a count of turns, and one review asks for {int} verdicts at most',
  async (verdicts: number) => {
    const { settings } = await launcherSettings();
    const roles = [settings.drafter, settings.reviewer, settings.panel_reviewer];
    assert.equal(new Set(roles.map(({ account, quota }) => account + ' ' + quota)).size, 1);
    // The contract wants a count: the largest it admits stops no run.
    assert.equal(settings.drafter.quota, Number.MAX_SAFE_INTEGER);
    assert.equal(settings.verdict_cap, verdicts);
  },
);

Then(
  'every session of the launcher may last {int} seconds, and a Step admits no longer one',
  async (seconds: number) => {
    const { settings, policy } = await launcherSettings();
    const { step } = JSON.parse(policy.toString()) as {
      step: Pick<ReturnType<typeof parseStepPolicy>, 'build' | 'reviews'>;
    };
    const limits = [settings.session_limit_seconds, step.build.limitSeconds];
    limits.push(...step.reviews.map(({ limitSeconds }) => limitSeconds));
    assert.deepEqual(new Set(limits), new Set([seconds]));
    const longer = { ...step, build: { ...step.build, limitSeconds: seconds + 1 } };
    assert.throws(() => parseStepPolicy(longer));
  },
);

/** The sentence of docs/infrastructure.md on one pass of a hosted Build at its limits: its reviews run side by side. */
function timeOfOnePass(step: ReturnType<typeof parseStepPolicy>, stepTimeout: number): string {
  const minutes = (seconds: number) => seconds / 60;
  const build = minutes(step.build.limitSeconds);
  const review = minutes(Math.max(...step.reviews.map(({ limitSeconds }) => limitSeconds)));
  const checks = step.checks.map(({ limitSeconds }) => minutes(limitSeconds));
  const total = build + review + checks.reduce((sum, check) => sum + check, 0);
  assert.deepEqual(step.scouts, []);
  assert.ok(total < stepTimeout && 2 * total > stepTimeout, `${total} minutes`);
  return (
    `The step that plays the passes stops after ${stepTimeout} minutes. At its limits, one pass takes ${total}: ` +
    `${build} for the build, ${review} for its review, and ${checks.join(', ')} for its checks.`
  );
}

async function timesOfOnePass(added: number): Promise<{ sentence: string; written: string }> {
  const { policy } = await launcherSettings();
  const step = parseStepPolicy((JSON.parse(policy.toString()) as { step: unknown }).step);
  const checks = step.checks.map((check) => ({ ...check, limitSeconds: check.limitSeconds + added }));
  const workflow = readFileSync(join(ROOT, '.github/workflows/loop-stage.yml'), 'utf8');
  const played = workflow.slice(workflow.indexOf('scripts/run-hosted-build.mjs'));
  const timeout = Number(/^ {8}timeout-minutes: ([0-9]+)$/m.exec(played)?.[1]);
  return {
    sentence: timeOfOnePass({ ...step, checks }, timeout),
    written: readFileSync(join(ROOT, 'docs/infrastructure.md'), 'utf8'),
  };
}

Then(
  'the limits of the launcher and of the checks of the target add up to the time docs\\/infrastructure.md gives one pass',
  async () => {
    const { sentence, written } = await timesOfOnePass(0);
    assert.ok(written.includes(sentence), sentence);
  },
);

Then('a copy of the launcher whose checks have one more minute does not', async () => {
  const { sentence, written } = await timesOfOnePass(60);
  assert.ok(!written.includes(sentence), sentence);
});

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
          activity: {
            last_batch: 'judge',
            reserved: 4,
            received: 3,
            account_refused: 2,
            last_batch_refused: trial === 'route' ? 0 : 2,
            receipt_refused: 1,
          },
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

const sandboxFile = <T>(...path: string[]): T =>
  JSON.parse(readFileSync(join(ROOT, 'packages/sandbox', ...path), 'utf8')) as T;

Then(
  'the first request of {string} offers the tools {string} to the model',
  { timeout: 60_000 },
  async (tool: string, tools: string) => {
    const config = mkdtempSync(join(tmpdir(), 'aos-cli-'));
    let asked: { tools?: { name: string }[] } | undefined;
    const upstream = createServer((request, response) => {
      const body: Buffer[] = [];
      request.on('data', (chunk: Buffer) => body.push(chunk));
      request.on('end', () => {
        if (request.method === 'POST' && request.url?.startsWith('/v1/messages?'))
          asked ??= JSON.parse(Buffer.concat(body).toString('utf8')) as typeof asked;
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end('{"type":"error","error":{"type":"invalid_request_error","message":"fixture"}}');
      });
    });
    try {
      upstream.listen(0, '127.0.0.1');
      await once(upstream, 'listening');
      const { command } = sandboxFile<{ command: string[] }>(tool);
      const { files } = sandboxFile<{ files: Record<string, unknown> }>('profiles', 'reviewer.json');
      for (const [file, content] of Object.entries(files))
        writeFileSync(file.replace('${config}', config), JSON.stringify(content));
      const { executionPath } = (await import(
        pathToFileURL(join(ROOT, 'scripts/hosted-launcher.mjs')).href
      )) as { executionPath(): string };
      const [name, ...flags] = command.map((word) => word.replace('${config}', config));
      const session = spawn(
        name!,
        [...flags, '-p', '--verbose', '--output-format', 'stream-json', '--model', 'claude-opus-5-5'],
        {
          cwd: config,
          env: {
            PATH: executionPath(),
            HOME: config,
            CLAUDE_CONFIG_DIR: config,
            ANTHROPIC_BASE_URL: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
            ANTHROPIC_API_KEY: 'fixture-only',
          },
          stdio: ['pipe', 'pipe', 'inherit'],
          timeout: 50_000,
        },
      );
      let stream = '';
      session.stdout.on('data', (chunk: Buffer) => (stream += chunk.toString()));
      session.stdin.end('fixture');
      await once(session, 'close');
      const expected = tools === 'none' ? [] : tools.split(', ');
      const started = stream
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { subtype?: string; tools?: string[] })
        .find(({ subtype }) => subtype === 'init');
      assert.deepEqual(started?.tools, expected);
      assert.deepEqual(
        asked?.tools?.map(({ name }) => name),
        expected,
      );
    } finally {
      upstream.closeAllConnections();
      upstream.close();
      rmSync(config, { recursive: true, force: true });
    }
  },
);
