import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  cpSync,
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
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { ROOT, Then } from './helpers.js';

function exercise(command: string, trial: string, output: string, expected: string) {
  const work = mkdtempSync(join(tmpdir(), 'spec-job-'));
  const producer = join(work, '.spec-producer');
  try {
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
          GITHUB_REPOSITORY: 'o/r',
          GITHUB_RUN_ID: '900',
          GITHUB_TRIGGERING_ACTOR: 'github-actions[bot]',
          STAGE_ATTEMPT: trial.startsWith('a rerun') ? '1' : '2',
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

/** One attempt of the job, before an API, a session and a producer that are simulated. */
const message = (fault: string, sha: string, env: Record<string, string>) =>
  spawnSync(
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
    { encoding: 'utf8', cwd: ROOT, env: { ...process.env, ...env } },
  );

Then(
  'a job stopped by {string} keeps its session with {string}, says {string} for {string}, and the job run again ends it by one turn',
  (fault: string, refusal: string, word: string, code: string) => {
    const parent = privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['spec-planning']);
    const sha = randomBytes(20).toString('hex');
    const session = join(parent, 'define-' + sha);
    const [first, second] = [1, 2].map(() => mkdtempSync(join(tmpdir(), 'spec-pause-'))) as [string, string];
    try {
      mkdirSync(session, { mode: 0o700 });
      const stopped = message(fault, sha, { RUNNER_TEMP: first });
      assert.equal(stopped.status, 1, stopped.stderr);
      assert.equal(
        stopped.stdout,
        `proposal\nworktree\ntree\nintent\nmessages\n::notice title=Claude session failure::${word}\n`,
      );
      const [status, type] = refusal.split(' ');
      assert.deepEqual(stopped.stderr.trimEnd().split('\n'), [
        JSON.stringify({ message_refusal: { status: Number(status), type } }),
        JSON.stringify({ paused: 'define-' + sha }),
        code,
      ]);
      assert.ok(!existsSync(join(first, 'refused-spec')));
      // Another runner: nothing of the first is there but the artifact.
      rmSync(session, { recursive: true });
      mkdirSync(session, { mode: 0o700 });
      cpSync(join(first, 'pause'), join(second, 'paused-session'), { recursive: true });
      const ended = message('answered', sha, {
        RUNNER_TEMP: second,
        GITHUB_RUN_ATTEMPT: '2',
        GITHUB_TRIGGERING_ACTOR: 'github-actions[bot]',
      });
      assert.equal(
        ended.stdout,
        'proposal\njobs of the run\nworktree\ntree\nintent\nanswered\n',
        ended.stderr,
      );
      assert.match(ended.stderr, /SPEC_DEFINE_FAILED\n$/);
      const { history } = JSON.parse(readFileSync(join(session, '.host.json'), 'utf8')) as {
        history: { action: { kind: string }; receipts: object[]; waiting?: unknown }[];
      };
      // The batch of the first attempt, answered, then what the producer said of it.
      assert.deepEqual(
        history.map(({ action, receipts, waiting }) => [action.kind, receipts.length, waiting]),
        [
          ['spawn_subagents', 1, undefined],
          ['failed', 0, undefined],
        ],
      );
    } finally {
      for (const folder of [session, first, second]) rmSync(folder, { recursive: true, force: true });
    }
  },
);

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
      const run = message(fault, sha, { RUNNER_TEMP: work });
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
  exercise('provision', trial, 'bundle', 'SPEC_PROVISION_FAILED');
});
Then('the hosted producer finds {string}, writes no bundle and its job starts again', (trial: string) => {
  exercise('provision', trial, 'bundle\n::notice title=No answer::GITHUB', 'SPEC_PROVISION_FAILED');
});

Then(
  'the hosted {string} job with {string} reports {string} before inference',
  (stage: string, trial: string, expected: string) => {
    exercise(
      stage,
      trial,
      stage === 'build' || trial === 'a moving reference'
        ? ''
        : 'proposal' + (trial.startsWith('a rerun') ? '\njobs of the run' : ''),
      expected,
    );
  },
);

const launcher = async () =>
  (await import(pathToFileURL(join(ROOT, 'scripts/planning-launcher.mjs')).href)) as {
    sessionsSeconds: number;
    settingsForLauncher(): { settings: Record<string, { account: string; quota?: number }> };
  };
Then(
  'the planning roles of the launcher share one account, with no quota and no cap of verdicts',
  async () => {
    const { settings } = (await launcher()).settingsForLauncher();
    const roles = ['drafter', 'reviewer', 'panel_reviewer'].map((role) => settings[role]!);
    assert.equal(new Set(roles.map(({ account }) => account)).size, 1);
    assert.ok(roles.every((role) => !('quota' in role)) && !('verdict_cap' in settings));
  },
);
Then('the sessions of the launcher end a quarter of an hour before the six hours of a job', async () =>
  assert.equal((await launcher()).sessionsSeconds, 6 * 3600 - 15 * 60),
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
          activity: {
            last_batch: 'judge',
            reserved: 4,
            received: 3,
            account_refused: trial === 'route' ? 0 : 2,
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
