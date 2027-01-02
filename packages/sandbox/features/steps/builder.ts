import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  linkSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type { DockerPolicy } from '../../src/docker-contract.js';
import { OpenAIBuilder, OpenAIReviewer, type OpenAIReviewRequest } from '../../src/openai-builder.js';
import { PKG } from '../../src/code-tool.js';
import { After } from '@cucumber/cucumber';
import { Given, Then, type SandboxWorld } from './helpers.js';
import { fixtureContainer } from './builder-container.js';
import {
  ClaudeBuilder,
  InMemoryBuilder,
  type BuildRequest,
  type Builder,
  type BuildOutcome,
} from '../../src/builder.js';
import { measureSession } from '../../src/measure.js';

const [ASTRA, CODEX_MODEL] = codexModels;

interface Contract {
  builder: Builder;
  request: BuildRequest;
  output: Buffer[];
  stream: Buffer;
  expected: BuildOutcome;
}

const RECEIPT = {
  model: CODEX_MODEL,
  request: 1,
  terminal: 'completed',
  inputTokens: 5,
  outputTokens: 2,
} as const;

/** What an answer of the model takes on the clock of the builder: the only thing that moves it. */
const ANSWER_MS = 1_550;

/** The checkout and the client archive of a Codex session, with the faults of the kinds that spoil them. */
interface CodexFiles {
  readonly root: string;
  readonly worktree: string;
  readonly archive: string;
  readonly offered: string;
  readonly policy: DockerPolicy;
}

function codexFiles(world: SandboxWorld, session: string): CodexFiles {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'builder-contract-')));
  world.state['builderFixture'] = root;
  world.state['fixtureKind'] = session;
  const worktree = join(root, 'work'),
    archive = join(root, 'client');
  mkdirSync(worktree);
  writeFileSync(archive, 'fixture');
  const policy = JSON.parse(readFileSync(join(PKG, 'docker/isolation.json'), 'utf8'));
  policy.archiveSha512 = createHash('sha512').update('fixture').digest('base64');
  if (session === 'hardlink') linkSync(archive, join(worktree, 'alias'));
  if (session === 'hardlink and bad digest') {
    linkSync(archive, join(worktree, 'alias'));
    policy.archiveSha512 = '0'.repeat(88);
  }
  if (session === 'wrong digest') policy.archiveSha512 = '0'.repeat(88);
  if (session === 'archive symlink') symlinkSync(archive, join(root, 'alias'));
  if (session === 'archive inside') writeFileSync(join(worktree, 'archive'), 'fixture');
  const offered =
    session === 'archive symlink'
      ? join(root, 'alias')
      : session === 'archive inside'
        ? join(worktree, 'archive')
        : archive;
  return { root, worktree, archive, offered, policy };
}

function assets(files: CodexFiles) {
  return {
    policy: files.policy,
    archive: files.offered,
    guest: join(PKG, 'docker/codex-guest.py'),
    install: join(PKG, 'docker/install-kit.py'),
    delta: join(PKG, 'docker/delta.py'),
    bootstrap: join(PKG, 'docker/app-server.py'),
  };
}

/** The line the fixture container keeps of the session, and the request that produces it. */
function codexRequest(files: CodexFiles, stopped: boolean, limitSeconds: number, output: Buffer[]) {
  const { policy, worktree } = files;
  const guest = stopped
    ? undefined
    : { exitCode: 0, completed: true, version: policy.clientVersion, uid: 10001 as const };
  // Some refusal fixtures deliberately hold invalid entries. A successful turn starts from an empty tree.
  const base = createHash('sha256').update('[]').digest('hex');
  const changes = { base_sha256: base, changes: [] };
  const stream = Buffer.from(
    JSON.stringify({
      container: 'fixture-container',
      removed: true,
      model: CODEX_MODEL,
      clientVersion: policy.clientVersion,
      clientSha256: policy.clientSha256,
      backend: 'docker',
      ...(!stopped && {
        dockerDelta: {
          changes: 0,
          base_sha256: base,
          delta_sha256: createHash('sha256').update(JSON.stringify(changes)).digest('hex'),
        },
      }),
      requests: 1,
      inputTokens: 5,
      outputTokens: 2,
      guest,
    }) + '\n',
  );
  const request: BuildRequest = {
    config: { provider: 'openai', model: CODEX_MODEL, effort: 'high', limitSeconds },
    worktree,
    systemPrompt: 'trusted',
    brief: 'task',
    maxBytes: stream.length,
    onOutput: (b) => output.push(Buffer.from(b)),
  };
  return { request, stream };
}

function codexOutcome(policy: DockerPolicy, stopped: boolean): BuildOutcome {
  return {
    provider: 'openai',
    backend: 'docker',
    exitCode: stopped ? 1 : 0,
    stopped,
    client: { version: policy.clientVersion, sha256: policy.clientSha256 },
    receipts: [RECEIPT],
    measure: {
      ...measureSession(''),
      report: stopped ? '' : 'fixture report',
      completed: !stopped,
      durationSeconds: 2,
      answers: 1,
      turns: 1,
      models: [CODEX_MODEL],
      inputTokens: 5,
      outputTokens: 2,
    },
  };
}

/** The terminal event of the model's answer. */
const terminalEvent = (status: 'completed' | 'failed') => ({
  type: 'response.' + status,
  response: {
    model: CODEX_MODEL,
    status,
    usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
  },
});

/** The receipt the builder journals for the request number `request`, whose answer ended in `terminal`. */
const receiptOf = (request: number, terminal: 'completed' | 'failed') => ({ ...RECEIPT, request, terminal });

/** The answer of the fake upstream: one server-sent event. */
const eventStream = (event: unknown) =>
  new Response('data: ' + JSON.stringify(event) + '\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });

/** What the builder reached upstream with and what it journaled, which the run verifies once it is done. */
interface Witness {
  readonly observed: AbortSignal[];
  journalCount: number;
}

/** The builder of a Codex session over the fixture container, with a fake upstream whose terminal events follow the kind. */
function codexBuilder(files: CodexFiles, request: BuildRequest, session: string) {
  const witness: Witness = { observed: [], journalCount: 0 };
  const terminalStatus = ['failed terminal', 'mute after its right ended'].includes(session)
    ? 'failed'
    : 'completed';
  const mixed = session.startsWith('mixed terminals');
  let now = Date.UTC(2026, 11, 25);
  const builder = new OpenAIBuilder(
    {
      docker: assets(files),
      budget: { requests: 2, bytes: 4096, tokens: session === 'over budget' ? 6 : 14 },
      access: async (signal) => {
        witness.observed.push(signal);
        return 'fixture';
      },
      record: (r) => {
        witness.journalCount++;
        assert.deepEqual(r, receiptOf(r.request, mixed && r.request === 2 ? 'failed' : terminalStatus));
      },
      upstream: async () => {
        now += ANSWER_MS;
        const failed = mixed && witness.observed.length === 2;
        return eventStream(terminalEvent(failed ? 'failed' : terminalStatus));
      },
    },
    () => now,
    fixtureContainer(request, files.policy, files.archive, session),
  );
  return { builder, witness };
}

function codexFixture(world: SandboxWorld, session: string): void {
  const stopped = session === 'stopped';
  const late = session === 'right ended before its start';
  const files = codexFiles(world, session);
  const output: Buffer[] = [];
  const { request, stream } = codexRequest(files, stopped, late ? 1 : 31, output);
  const expected = codexOutcome(files.policy, stopped);
  const { builder, witness } = codexBuilder(files, request, session);
  world.state['builderContract'] = { builder, request, output, stream, expected } satisfies Contract;
  world.state['verifyRun'] = () => {
    assert.equal(witness.journalCount, witness.observed.length);
    assert.ok(witness.observed.every((s) => s.aborted));
    if (session === 'abort during run' || late) assert.equal(witness.observed.length, 0);
    if (session.startsWith('mixed terminals')) assert.equal(witness.journalCount, 2);
  };
}

/** The Claude builder, or the in-memory one, over the recorded stream of a session. */
function claudeFixture(world: SandboxWorld, adapter: string, stopped: boolean): void {
  const stream = readFileSync(
    new URL('../../fixtures/' + (stopped ? 'session-killed' : 'build-exact') + '.jsonl', import.meta.url),
  );
  const output: Buffer[] = [];
  const request: BuildRequest = {
    config: { model: 'example', effort: 'high', limitSeconds: 31 },
    worktree: '/work',
    systemPrompt: 'trusted',
    brief: 'task',
    maxBytes: stream.length,
    onOutput: (chunk) => output.push(Buffer.from(chunk)),
  };
  const expected: BuildOutcome = {
    provider: 'anthropic',
    exitCode: stopped ? 7 : 0,
    stopped,
    measure: measureSession(stream.toString()),
  };
  const builder =
    adapter === 'memory'
      ? new InMemoryBuilder(expected, stream)
      : new ClaudeBuilder(async (tool, argv, brief, limit, write) => {
          assert.equal(tool, 'code.json');
          assert.deepEqual(argv, [
            '-p',
            '--verbose',
            '--output-format',
            'stream-json',
            '--model',
            'example',
            '--effort',
            'high',
          ]);
          assert.equal(brief, 'task');
          assert.equal(limit, 31);
          write(stream.subarray(0, 1));
          write(stream.subarray(1));
          return { exitCode: expected.exitCode, stopped };
        });
  world.state['builderContract'] = { builder, request, output, stream, expected } satisfies Contract;
}

Given('the {string} builder receives a {string} native session', function (adapter: string, session: string) {
  if (adapter === 'Codex') codexFixture(this, session);
  else claudeFixture(this, adapter, session === 'stopped');
});
Then('the Builder port returns the native outcome and usage', async function () {
  const { builder, request, expected, output, stream } = this.state['builderContract'] as Contract;
  assert.deepEqual(await builder.build(request), expected);
  assert.deepEqual(Buffer.concat(output), stream);
  (this.state['verifyRun'] as (() => void) | undefined)?.();
});
Then('the Builder port refuses a stream one byte over its limit', async function () {
  const { builder, request, output, stream } = this.state['builderContract'] as Contract;
  output.length = 0;
  await assert.rejects(builder.build({ ...request, maxBytes: stream.length - 1 }), {
    message: 'BUILDER_OUTPUT_LIMIT',
  });
  assert.ok(Buffer.concat(output).length < stream.length);
});

After(function () {
  const root = this.state['builderFixture'];
  if (typeof root === 'string') rmSync(root, { recursive: true, force: true });
});
Then('a Claude Builder rejects a Codex session before launch', async function () {
  const builder = new ClaudeBuilder(async () => assert.fail('unadmitted provider started'));
  await assert.rejects(
    builder.build({
      config: { provider: 'openai', model: ASTRA, effort: 'high', limitSeconds: 1 },
      systemPrompt: '',
      brief: '',
      worktree: '/',
      maxBytes: 1,
      onOutput: () => {},
    }),
    { message: 'BUILDER_PROVIDER' },
  );
});

Then('the native builder run finishes with {string}', async function (outcome: string) {
  const { builder, request } = this.state['builderContract'] as Contract;
  const attempt = builder.build({
    ...request,
    ...(outcome === 'BUILDER_PROVIDER'
      ? { config: { model: 'claude-opus-5-5', effort: 'high' as const, limitSeconds: 10 } }
      : {}),
    maxBytes:
      outcome === 'BUILDER_OUTPUT_LIMIT' || this.state['fixtureKind'] === 'boundary report' ? 1024 : 8192,
  });
  if (outcome.startsWith('OPENAI_') || outcome.startsWith('BUILDER_') || outcome.startsWith('DOCKER_'))
    await assert.rejects(attempt, { message: outcome });
  else {
    const result = await attempt;
    assert.equal(result.measure.completed, outcome === 'accepted');
    assert.equal(result.stopped, outcome === 'stopped');
  }
  (this.state['verifyRun'] as () => void)();
});

Then(
  'the Codex reviewer preserves its native verdict and refuses case {string}',
  async function (this: SandboxWorld, kind: string) {
    const files = codexFiles(this, 'completed');
    const previous = process.env.ARCHITECT_OS_RUNTIME_ROOT;
    process.env.ARCHITECT_OS_RUNTIME_ROOT = files.root;
    const output: Buffer[] = [];
    const request: OpenAIReviewRequest = {
      config: { provider: 'openai', model: CODEX_MODEL, effort: 'high', limitSeconds: 31 },
      worktree: files.worktree,
      systemPrompt: 'trusted',
      brief: 'review task',
      maxBytes: kind === 'output limit' ? 1 : 4096,
      reviewSchema: JSON.stringify({ type: 'object' }),
      onOutput: (b) => output.push(Buffer.from(b)),
    };
    let journaled = 0;
    const reviewer = new OpenAIReviewer(
      {
        docker: assets(files),
        budget: { requests: 2, bytes: 4096, tokens: 14 },
        access: async () => 'fixture',
        record: () => {
          journaled++;
        },
        upstream: async () =>
          eventStream(terminalEvent(kind === 'mute after its right ended' ? 'failed' : 'completed')),
      },
      Date.now,
      fixtureContainer(request, files.policy, files.archive, kind),
    );
    try {
      if (kind.endsWith(' schema')) {
        const reviewSchema = { 'null schema': 'null', 'array schema': '[]', 'primitive schema': 'true' }[
          kind
        ];
        await assert.rejects(
          reviewer.review({ ...request, reviewSchema } as OpenAIReviewRequest),
          /OPENAI_REVIEW_SCHEMA/,
        );
        assert.equal(journaled, 0);
        return;
      }
      if (kind === 'output limit') {
        await assert.rejects(reviewer.review(request), { message: 'REVIEWER_OUTPUT_LIMIT' });
        assert.deepEqual(output, []);
        return;
      }
      if (['missing thread', 'thread prefix', 'thread suffix'].includes(kind)) {
        await assert.rejects(reviewer.review(request), /OPENAI_RESULT_INVALID/);
        assert.equal(journaled, 1);
        return;
      }
      const result = await reviewer.review(request);
      assert.equal(journaled, 1);
      assert.equal(result.provider, 'openai');
      if (kind === 'stopped' || kind === 'mute after its right ended') {
        assert.equal(result.stopped, true);
        assert.equal(result.measure.completed, false);
        assert.equal(result.sessionId, undefined);
        assert.equal(result.measure.structuredOutput, undefined);
        return;
      }
      assert.equal(result.sessionId, 'fixture-thread-42');
      assert.deepEqual(result.receipts, [RECEIPT]);
      assert.equal(result.measure.completed, kind === 'completed');
      assert.deepEqual(
        result.measure.structuredOutput,
        kind === 'completed' ? { verdict: 'approve' } : undefined,
      );
      const evidence = JSON.parse(Buffer.concat(output).toString());
      assert.equal(evidence.guest.threadId, 'fixture-thread-42');
      assert.equal(evidence.model, CODEX_MODEL);
      assert.equal(evidence.removed, true);
    } finally {
      if (previous === undefined) delete process.env.ARCHITECT_OS_RUNTIME_ROOT;
      else process.env.ARCHITECT_OS_RUNTIME_ROOT = previous;
    }
  },
);
