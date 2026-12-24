import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linkSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mock } from 'node:test';
import type { SbxPolicy } from '../../src/sbx-vm.js';
import { SbxBuilder } from '../../src/sbx-builder.js';
import { PKG } from '../../src/package-root.js';
import { After } from '@cucumber/cucumber';
import { Given, Then, type SandboxWorld } from './helpers.js';
import { fixtureVm } from './builder-vm.js';
import {
  buildOutcomeSchema,
  ClaudeBuilder,
  InMemoryBuilder,
  type BuildRequest,
  type Builder,
  type BuildOutcome,
} from '../../src/builder.js';
import { measureSession } from '../../src/measure.js';

interface Contract {
  builder: Builder;
  request: BuildRequest;
  output: Buffer[];
  stream: Buffer;
  expected: BuildOutcome;
}

const CODEX_MODEL = 'gpt-6.2-sol';
const RECEIPT = {
  model: CODEX_MODEL,
  request: 1,
  terminal: 'completed',
  inputTokens: 5,
  outputTokens: 2,
} as const;

/** The checkout and the client archive of a Codex session, with the faults of the kinds that spoil them. */
interface CodexFiles {
  readonly root: string;
  readonly worktree: string;
  readonly archive: string;
  readonly offered: string;
  readonly policy: SbxPolicy;
}

function codexFiles(world: SandboxWorld, session: string): CodexFiles {
  const root = mkdtempSync(join(tmpdir(), 'builder-contract-'));
  world.state['builderFixture'] = root;
  const worktree = join(root, 'work'),
    archive = join(root, 'client');
  mkdirSync(worktree);
  writeFileSync(archive, 'fixture');
  const policy = JSON.parse(readFileSync(join(PKG, 'sbx/isolation.json'), 'utf8'));
  policy.archiveSha512 = createHash('sha512').update('fixture').digest('base64');
  if (session === 'hardlink') linkSync(archive, join(worktree, 'alias'));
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

/** The line the fixture VM keeps of the session, and the request that produces it. */
function codexRequest(files: CodexFiles, stopped: boolean, output: Buffer[]) {
  const { policy, worktree } = files;
  const guest = stopped
    ? undefined
    : { exitCode: 0, completed: true, version: policy.clientVersion, uid: 65534 as const };
  const stream = Buffer.from(
    JSON.stringify({
      vm: 'fixture-vm',
      removed: true,
      model: CODEX_MODEL,
      clientVersion: policy.clientVersion,
      clientSha256: policy.clientSha256,
      requests: 1,
      inputTokens: 5,
      outputTokens: 2,
      guest,
    }) + '\n',
  );
  const request: BuildRequest = {
    config: { provider: 'openai', model: CODEX_MODEL, effort: 'high', limitSeconds: 31 },
    worktree,
    systemPrompt: 'trusted',
    brief: 'task',
    onOutput: (b) => output.push(Buffer.from(b)),
  };
  return { request, stream };
}

function codexOutcome(policy: SbxPolicy, stopped: boolean): BuildOutcome {
  return {
    provider: 'openai',
    exitCode: stopped ? 1 : 0,
    stopped,
    client: { version: policy.clientVersion, sha256: policy.clientSha256 },
    receipts: [RECEIPT],
    measure: {
      ...measureSession(''),
      report: stopped ? '' : 'fixture report',
      completed: !stopped,
      durationSeconds: 0,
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

/** The builder of a Codex session over the fixture VM, with a fake upstream whose terminal events follow the kind. */
function codexBuilder(world: SandboxWorld, files: CodexFiles, request: BuildRequest, session: string) {
  const witness: Witness = { observed: [], journalCount: 0 };
  const terminalStatus = session === 'failed terminal' ? 'failed' : 'completed';
  const mixed = session === 'mixed terminals';
  let now = Date.now();
  if (session === 'elapsed') world.state['fixtureClock'] = () => now;
  const builder = new SbxBuilder(
    {
      allowRegistry: true,
      policy: files.policy,
      archive: files.offered,
      guestSource: join(PKG, 'sbx/codex-guest.py'),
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
        now += 550;
        const failed = mixed && witness.observed.length === 2;
        return eventStream(terminalEvent(failed ? 'failed' : terminalStatus));
      },
    },
    fixtureVm(request, files.policy, files.archive, session),
  );
  return { builder, witness };
}

function codexFixture(world: SandboxWorld, session: string): void {
  const stopped = session === 'stopped';
  const files = codexFiles(world, session);
  const output: Buffer[] = [];
  const { request, stream } = codexRequest(files, stopped, output);
  const expected = codexOutcome(files.policy, stopped);
  const { builder, witness } = codexBuilder(world, files, request, session);
  world.state['builderContract'] = { builder, request, output, stream, expected } satisfies Contract;
  world.state['verifyRun'] = () => {
    assert.equal(witness.journalCount, witness.observed.length);
    assert.ok(witness.observed.every((s) => s.aborted));
    if (session === 'abort during run') assert.equal(witness.observed.length, 0);
    if (session === 'mixed terminals') assert.equal(witness.journalCount, 2);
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
/** The outcome of the builder as the journal of a pass keeps it, with a measure that knows the tokens of its models. */
const written = async (world: SandboxWorld): Promise<Record<string, unknown>> => {
  const { builder, request } = world.state['builderContract'] as Contract;
  const recorded = readFileSync(join(PKG, 'fixtures', 'cache-hit-two-models.jsonl'), 'utf8');
  const outcome = { ...(await builder.build(request)), measure: measureSession(recorded) };
  return JSON.parse(JSON.stringify(outcome)) as Record<string, unknown>;
};
Then('the outcome of the builder, written as JSON, is read again whole', async function () {
  const outcome = await written(this);
  assert.deepEqual(buildOutcomeSchema().parse(outcome), outcome);
  const { tokensByModel } = outcome['measure'] as { tokensByModel: Record<string, unknown> };
  assert.equal(Object.values(tokensByModel).filter((one) => one !== null).length, 2);
});
Then('an outcome with one more field, or of another provider, is not read', async function () {
  const outcome = await written(this);
  for (const other of [
    { ...outcome, more: 1 },
    { ...outcome, provider: '' },
  ])
    assert.equal(buildOutcomeSchema().safeParse(other).success, false);
});
After(function () {
  const root = this.state['builderFixture'];
  if (typeof root === 'string') rmSync(root, { recursive: true, force: true });
});
Then('a Claude Builder rejects a Codex session before launch', async function () {
  const builder = new ClaudeBuilder(async () => assert.fail('unadmitted provider started'));
  await assert.rejects(
    builder.build({
      config: { provider: 'openai', model: 'gpt-6.2-astra', effort: 'high', limitSeconds: 1 },
      systemPrompt: '',
      brief: '',
      worktree: '/',
      onOutput: () => {},
    }),
    { message: 'BUILDER_PROVIDER' },
  );
});

Then('the native builder run finishes with {string}', async function (outcome: string) {
  const { builder, request } = this.state['builderContract'] as Contract;
  const clock = this.state['fixtureClock'] as (() => number) | undefined;
  const patch = clock ? mock.method(Date, 'now', clock) : undefined;
  try {
    const attempt = builder.build({
      ...request,
      ...(outcome === 'BUILDER_PROVIDER'
        ? { config: { model: 'claude-opus-5-5', effort: 'high' as const, limitSeconds: 10 } }
        : {}),
    });
    if (outcome.startsWith('SBX_') || outcome.startsWith('BUILDER_'))
      await assert.rejects(attempt, { message: outcome });
    else {
      const result = await attempt;
      assert.equal(result.measure.completed, ['accepted', 'elapsed'].includes(outcome));
      assert.equal(result.stopped, outcome === 'stopped');
      if (outcome === 'elapsed') assert.equal(result.measure.durationSeconds, 1);
    }
    (this.state['verifyRun'] as () => void)();
  } finally {
    patch?.mock.restore();
  }
});
