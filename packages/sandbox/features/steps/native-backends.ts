import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { productionAdmissionHost } from '../../src/step-admission-issuer.js';
import { PassThrough } from 'node:stream';
import {
  buildOpenAIStep,
  reviewOpenAIStep,
  openaiReviewReady,
  selectedNativeBackend,
  nativeHostPolicy,
  replayHostContext,
  replayWitness,
  retainReplayObservation,
} from '../../src/openai-step.js';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { storedAccount } from '../../src/openai-keychain.js';
import { nativeSpecimenPorts, runNativeSpecimens } from '../../src/native-specimens.js';
import { nativeSpecimenFile } from '../../src/native-specimen-evidence.js';
import { OpenAIBuilder, OpenAIReviewer, type OpenAISettings } from '../../src/openai-builder.js';
import { dockerPolicySchema } from '../../src/docker-contract.js';
import { DockerInterrupted, type withDockerContainer } from '../../src/docker-runtime.js';
import { type DockerDelta } from '../../src/docker-worktree.js';
import { fixtureGuest } from './builder-container.js';
import { PKG, Then, type SandboxWorld } from './helpers.js';

const [ASTRA, SOL] = codexModels;

const config = { provider: 'openai', model: SOL, effort: 'high', limitSeconds: 31 } as const;
const budget = { requests: 2, bytes: 4096, tokens: 14 };
const registration = {
  issuer: 'https://auth.openai.com',
  client_id: 'oaiapp_fixture',
  accountHash: 'a'.repeat(64),
} as const;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const identity = 'urn:uuid:00000000-0000-4000-8000-000000000000';

export function fixture(world: SandboxWorld, backend?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'native-step-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'state/openai'),
    snapshot = join(root, 'launcher'),
    worktree = join(root, 'work');
  for (const path of [dir, join(snapshot, 'docker'), worktree])
    mkdirSync(path, { mode: 0o700, recursive: true });
  const put = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
  const pin = (name: string) => JSON.parse(readFileSync(join(PKG, name, 'isolation.json'), 'utf8'));
  const docker = dockerPolicySchema.parse(pin('docker'));
  put(join(dir, 'registration.json'), registration);
  put(join(dir, 'limits.json'), budget);
  if (backend) put(join(dir, 'backend.json'), { backend });
  put(join(snapshot, 'docker/isolation.json'), docker);
  const output: Buffer[] = [];
  const request = {
    config,
    worktree,
    systemPrompt: 'trusted',
    brief: 'bounded task',
    maxBytes: 4096,
    onOutput: (chunk: Uint8Array) => output.push(Buffer.from(chunk)),
  };
  return { root, dir, snapshot, docker, request, output };
}

Then(
  'the offline installation check verifies the pinned archive and daemon without opening any account',
  async function () {
    const { root, dir, docker } = fixture(this);
    rmSync(join(dir, 'registration.json'));
    rmSync(join(dir, 'limits.json'));
    const cache = join(root, 'cache', 'openai');
    mkdirSync(cache, { recursive: true });
    const archive = join(cache, docker.archive);
    const text = 'offline client fixture';
    const raw = JSON.stringify({
      ...docker,
      archiveSha512: createHash('sha512').update(text).digest('base64'),
    });
    let probes = 0;
    const check = async (result: string, verb = 'check-host', ...args: string[]) => {
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const refused = () => assert.fail('an offline check attempted qualification');
      const code = await runNativeSpecimens(
        {
          execPath: process.execPath,
          cwd: () => root,
          env: { ARCHITECT_OS_RUNTIME_ROOT: root },
          argv: ['node', 'native-specimens-cli.ts', verb, ...args],
          stdin: new PassThrough(),
          stdout,
          stderr,
        },
        {
          ...nativeSpecimenPorts(),
          prebuilt: false,
          dependencies: refused,
          replayHostContext: refused,
          ready: refused,
          replayModels: refused,
          reserve: refused,
          launcher(file, read) {
            assert.equal(file, 'docker/isolation.json');
            assert.equal(read(file), readFileSync(join(PKG, file), 'utf8'));
            return raw;
          },
          async inspectReplayHost(engine, files) {
            assert.equal(engine, 'docker');
            assert.deepEqual(files, { 'docker/isolation.json': raw });
            probes++;
            if (result === 'NATIVE_SPECIMEN_DOCKER_UNAVAILABLE') throw Error(result);
          },
        },
      );
      if (result === 'checked') {
        assert.equal(code, 0);
        assert.equal(stderr.read(), null);
        const reply = String(stdout.read());
        assert.ok(reply.endsWith('\n'));
        assert.deepEqual(JSON.parse(reply), {
          backend: 'docker',
          installation: 'checked',
          model_calls: 0,
        });
      } else {
        assert.equal(code, 2);
        assert.equal(stdout.read(), null);
        assert.equal(String(stderr.read()), 'architect-os native specimens: ' + result + '\n');
      }
      assert.deepEqual(readdirSync(dir), []);
    };
    await check('NATIVE_SPECIMEN_USAGE', 'check-host', 'extra');
    await check('NATIVE_SPECIMEN_USAGE', 'unknown');
    await check('OPENAI_ARCHIVE_REQUIRED');
    writeFileSync(archive, 'other');
    await check('OPENAI_ARCHIVE_DIGEST');
    assert.equal(probes, 0);
    writeFileSync(archive, text);
    await check('NATIVE_SPECIMEN_DOCKER_UNAVAILABLE');
    await check('checked');
    assert.equal(probes, 2);
  },
);

Then(
  'native review preflight checks {string} on the selected backend before opening a grant',
  async function (kind: string) {
    const backend =
      kind === 'invalid backend' ? 'unknown' : kind === 'explicit docker' ? 'docker' : undefined;
    const { root, dir, snapshot } = fixture(this, backend);
    const identity = join(dir, 'host-id');
    if (kind !== 'missing host')
      writeFileSync(identity, 'urn:uuid:00000000-0000-4000-8000-000000000000', { mode: 0o600 });
    if (kind === 'no registration') rmSync(join(dir, 'registration.json'));
    if (kind === 'missing limits') rmSync(join(dir, 'limits.json'));
    if (kind === 'missing pin') rmSync(join(snapshot, 'docker/isolation.json'));
    const admitted =
      kind === 'default' ? undefined : kind === 'wrong admission' ? ('unknown' as 'docker') : 'docker';
    if (kind === 'invalid backend') assert.throws(() => selectedNativeBackend(root));
    else assert.equal(selectedNativeBackend(root), backend ?? 'docker');
    const opened = [
      'default',
      'explicit docker',
      'expected docker',
      'rejected grant',
      'unavailable keyring',
    ].includes(kind);
    const events: string[] = [];
    const timeout = mock.method(AbortSignal, 'timeout');
    try {
      const ready = await openaiReviewReady(
        config,
        snapshot,
        root,
        (host, model, directory) => {
          events.push('open');
          assert.deepEqual(host.previous, registration);
          assert.equal(host.consentPage, undefined);
          assert.equal(model, config.model);
          assert.equal(directory, dir);
          return {
            ready: async () => {
              events.push('ready');
              if (kind === 'unavailable keyring') throw Error('unavailable');
              return kind !== 'rejected grant';
            },
            close: () => {
              events.push('close');
            },
          };
        },
        admitted,
      );
      assert.equal(ready, ['default', 'explicit docker', 'expected docker'].includes(kind));
      assert.equal(existsSync(identity), kind !== 'missing host');
      assert.deepEqual(events, opened ? ['open', 'ready', 'close'] : []);
      // No duration is chosen here: the check ends with its answer or with the session.
      assert.equal(timeout.mock.callCount(), 0);
    } finally {
      timeout.mock.restore();
    }
  },
);

Then(
  'Docker refuses {string} without {string} before opening the account or the client',
  async function (role: 'build' | 'review', missing: string) {
    const { root, dir, snapshot, request } = fixture(this, 'docker');
    if (missing === 'registration.json') {
      writeFileSync(join(dir, 'host-id'), identity, { mode: 0o600 });
      rmSync(join(dir, missing));
    }
    const state = () =>
      readdirSync(dir)
        .sort()
        .map((name) => [name, readFileSync(join(dir, name), 'utf8')]);
    const before = state();
    const open = () => assert.fail('an incomplete Docker installation reached the credential store');
    const launch = () => assert.fail('an incomplete Docker installation reached the client');
    const result =
      role === 'build'
        ? buildOpenAIStep(request, snapshot, snapshot, root, open, launch, 'docker')
        : reviewOpenAIStep(
            { ...request, reviewSchema: '{}' },
            snapshot,
            snapshot,
            root,
            open,
            launch,
            'docker',
          );
    await assert.rejects(result, { message: 'OPENAI_SIGN_IN_REQUIRED' });
    assert.deepEqual(state(), before);
  },
);

Then(
  'Docker {string} reaches the relay with a {string} fixture only when the binding matches',
  async function (role: 'build' | 'review', grant: string) {
    const { root, dir, snapshot, request } = fixture(this, 'docker');
    writeFileSync(join(dir, 'host-id'), identity, { mode: 0o600 });
    // Installation checks can read the original policy before the first replay decision.
    assert.doesNotThrow(() => nativeHostPolicy(root));
    const events: string[] = [];
    const open: NonNullable<Parameters<typeof reviewOpenAIStep>[4]> = (host, model, directory) => {
      const session = storedAccount(
        host,
        model,
        directory,
        (id) => ({
          getPassword: () => {
            assert.equal(id, identity);
            events.push('read');
            if (grant === 'missing') return null;
            const scopes: Record<string, string> = {
              'identity only': 'openid profile email',
              'missing invoke': 'offline_access chatgpt.tokens.use.direct',
              'lookalike use': 'offline_access resource.invoke chatgpt.tokens.use.direct.extra',
              'no offline': 'resource.invoke chatgpt.tokens.use.direct',
              'scope changed':
                events.length === 1 ? 'resource.invoke chatgpt.tokens.use.direct offline_access' : 'openid',
            };
            return JSON.stringify({
              binding: {
                id: grant === 'other client' ? 'oaiapp_other' : registration.client_id,
                subject: grant === 'other account' ? 'b'.repeat(64) : registration.accountHash,
                nonce: 'fixture',
                iat: 1,
              },
              access: 'fixture-access',
              refresh: 'fixture-refresh',
              idToken: 'fixture-id',
              expires: Number.MAX_SAFE_INTEGER,
              scope: scopes[grant] ?? 'offline_access resource.invoke chatgpt.tokens.use.direct',
              verifiedModel: model,
            });
          },
          setPassword: () => assert.fail('unexpected credential write'),
          deletePassword: () => assert.fail('unexpected deletion'),
        }),
        async () => assert.fail('unexpected sign-in or refresh'),
      );
      return {
        ...session,
        close: () => {
          events.push('close');
          session.close();
        },
      };
    };
    const relay = async (settings: OpenAISettings): Promise<never> => {
      events.push('relay');
      assert.ok(settings.docker);
      assert.equal(await settings.access(new AbortController().signal), 'fixture-access');
      throw Error('fixture relay reached');
    };
    const attempt =
      role === 'build'
        ? buildOpenAIStep(
            request,
            snapshot,
            snapshot,
            root,
            open,
            (s) => ({ build: () => relay(s) }),
            'docker',
            nativeHostPolicy(root),
          )
        : reviewOpenAIStep(
            { ...request, reviewSchema: '{}' },
            snapshot,
            snapshot,
            root,
            open,
            (s) => ({ review: () => relay(s) }),
            'docker',
          );
    const matching = grant === 'matching';
    const changed = grant === 'scope changed';
    await assert.rejects(attempt, {
      message: matching
        ? 'fixture relay reached'
        : changed
          ? 'OPENAI_SIGN_IN_REQUIRED'
          : 'OPENAI_ACCOUNT_UNAVAILABLE',
    });
    assert.deepEqual(events, matching || changed ? ['read', 'relay', 'read', 'close'] : ['read', 'close']);
    assert.equal(existsSync(join(dir, 'usage.jsonl')), false);
  },
);

Then(
  'the Docker account fixture rotates its expired grant once and verifies the exact model',
  async function () {
    const { dir } = fixture(this, 'docker');
    const scope = 'offline_access resource.invoke chatgpt.tokens.use.direct';
    let saved = JSON.stringify({
      binding: { id: registration.client_id, subject: registration.accountHash, nonce: 'fixture', iat: 1 },
      access: 'old-access',
      refresh: 'old-refresh',
      idToken: 'fixture-id',
      expires: 1,
      scope,
      verifiedModel: config.model,
    });
    const calls: string[] = [];
    const session = storedAccount(
      { hostId: identity, previous: registration, registered: () => assert.fail('unexpected registration') },
      config.model,
      dir,
      () => ({
        getPassword: () => saved,
        setPassword: (value) => {
          saved = value;
        },
        deletePassword: () => assert.fail('unexpected revocation'),
      }),
      async (url, options) => {
        calls.push(String(url));
        if (options?.method === 'POST') {
          assert.equal((options.body as URLSearchParams).get('grant_type'), 'refresh_token');
          return Response.json({
            token_type: 'Bearer',
            access_token: 'new-access',
            refresh_token: 'new-refresh',
            expires_in: 3600,
            scope,
          });
        }
        assert.equal(options?.method, 'GET');
        return Response.json({ models: [{ slug: config.model, visibility: 'list' }] });
      },
    );
    try {
      const signal = new AbortController().signal;
      await assert.doesNotReject(async () => {
        assert.equal(await session.access(signal), 'new-access');
        assert.equal(await session.access(signal), 'new-access');
      });
      assert.deepEqual(calls, [
        'https://auth.openai.com/api/accounts/oauth/token',
        'https://api.openai.com/v1/models',
      ]);
      assert.equal(JSON.parse(saved).verifiedModel, config.model);
    } finally {
      session.close();
    }
  },
);

/** A host whose committed launcher may ask the operator for a first replay decision, and where it keeps them. */
export function replayHost(world: SandboxWorld, backend: 'docker' = 'docker') {
  const host = fixture(world, backend);
  writeFileSync(join(host.dir, 'host-id'), identity, { mode: 0o600 });
  gitInFixture(host.snapshot, ['init', '-q']);
  commitAllInFixture(host.snapshot, 'launcher');
  return { ...host, ledger: join(host.dir, backend + '-qualifications') };
}

/** An operator at a terminal who confirms the displayed decision, or fails to in the way `kind` names. */
export function approver({
  root,
  dir,
  snapshot,
}: Pick<ReturnType<typeof fixture>, 'root' | 'dir' | 'snapshot'>) {
  const commit = gitInFixture(snapshot, ['rev-parse', 'HEAD']).trim();
  const ports = nativeSpecimenPorts();
  return async (kind: string, previous: string | null, first: string = ASTRA, second: string = SOL) => {
    const stdin = Object.assign(new PassThrough(), { isTTY: kind !== 'pipe' });
    const stdout = Object.assign(new PassThrough(), { isTTY: kind !== 'redirect' });
    const { bytes, requests, tokens } = JSON.parse(readFileSync(join(dir, 'limits.json'), 'utf8'));
    const base = sha(JSON.stringify([identity, registration, { bytes, requests, tokens }]));
    const engine = JSON.parse(readFileSync(join(dir, 'backend.json'), 'utf8')).backend;
    let display = '';
    stdout.on('data', (data) => {
      display += String(data);
    });
    const candidate = {
      previous,
      launcher_commit: commit,
      host_policy_sha256: base,
      build: first,
      review: second,
    };
    const id = sha(JSON.stringify(candidate));
    if (kind === 'change') {
      stdout.once('data', () =>
        writeFileSync(join(dir, 'backend.json'), JSON.stringify({ backend: 'invalid' })),
      );
    }
    if (kind === 'limits')
      stdout.once('data', () =>
        writeFileSync(join(dir, 'limits.json'), JSON.stringify({ ...budget, bytes: 8192 })),
      );
    stdin.end((kind === 'decline' ? 'approve' : id) + '\n');
    try {
      await ports.approveReplayPair(root, snapshot, first, second, { stdin, stdout });
      assert.equal(
        display,
        JSON.stringify(candidate) +
          '\nConfirm included usage only. Type this digest to authorize a new replay series on ' +
          engine +
          ': ' +
          id +
          '\n',
      );
      return id;
    } finally {
      stdin.destroy();
      stdout.destroy();
    }
  };
}

Then(
  'a private replay approval on {string} names both roles and preserves every earlier slot',
  async function (engine: 'docker') {
    const { root, dir, snapshot, ledger } = replayHost(this, engine);
    const other = 'invalid';
    const ports = nativeSpecimenPorts();
    const build = ASTRA,
      review = SOL;
    const commit = gitInFixture(snapshot, ['rev-parse', 'HEAD']).trim();
    const policy = nativeHostPolicy(root);
    const approve = approver({ root, dir, snapshot });
    const missing = { message: 'NATIVE_SPECIMEN_APPROVAL_REQUIRED' };
    const changed = { message: 'NATIVE_SPECIMEN_CONTEXT_CHANGED' };
    assert.throws(() => ports.replayApproval(root), missing);
    for (const kind of ['pipe', 'redirect', 'decline']) await assert.rejects(approve(kind, null), missing);
    await assert.rejects(approve('yes', null, build, build));
    await assert.rejects(approve('yes', null, 'unknown', review));
    await assert.rejects(approve('yes', null, build, 'unknown'));
    await assert.rejects(approve('change', null), changed);
    writeFileSync(join(dir, 'backend.json'), JSON.stringify({ backend: engine }));
    await assert.rejects(approve('limits', null), changed);
    writeFileSync(join(dir, 'limits.json'), JSON.stringify(budget));
    assert.throws(() => ports.replayApproval(root), missing);
    const write = mock.method(fs, 'writeFileSync');
    syncBuiltinESMExports();
    let a: string;
    try {
      a = await approve('yes', null);
      assert.deepEqual(write.mock.calls.at(-1)!.arguments[2], { mode: 0o600, flag: 'wx', flush: true });
    } finally {
      write.mock.restore();
      syncBuiltinESMExports();
    }
    const environment = process.env.ARCHITECT_OS_RUNTIME_ROOT!;
    try {
      process.env.ARCHITECT_OS_RUNTIME_ROOT = root;
      assert.doesNotThrow(() => ports.replayApproval(root));
      assert.deepEqual(productionAdmissionHost(snapshot).replayApproval!(), {
        build,
        review,
        launcher_commit: commit,
        host_policy_sha256: a,
      });
    } finally {
      process.env.ARCHITECT_OS_RUNTIME_ROOT = environment;
    }
    assert.deepEqual(ports.replayApproval(root), {
      build,
      review,
      launcher_commit: commit,
      host_policy_sha256: a,
    });
    assert.equal(nativeHostPolicy(root), a);
    assert.notEqual(a, policy);
    assert.deepEqual(replayHostContext(engine, snapshot, root), {
      launcher_commit: commit,
      host_policy_sha256: a,
    });
    const filename = (scope: string) =>
      nativeSpecimenFile('build-anchor', build, engine, sha('test'), 1, undefined, scope);
    const subject = { run: 'r000001', attempt: 1, subject: sha('test') };
    ports.reserve(root, filename(a), subject);
    retainReplayObservation(root, filename(a), 'private');
    const earlier = { launcher_commit: commit, host_policy_sha256: a };
    assert.equal(replayWitness(root)(earlier, filename(a), 'private'), true);
    // The decision and its observation stay those of this engine.
    writeFileSync(join(dir, 'backend.json'), JSON.stringify({ backend: other }));
    assert.throws(() => ports.replayApproval(root), { name: 'ZodError' });
    assert.equal(replayWitness(root)(earlier, filename(a), 'private'), false);
    writeFileSync(join(dir, 'backend.json'), JSON.stringify({ backend: engine }));
    const original = join(ledger, 'first.json');
    const bytes = readFileSync(original, 'utf8');
    assert.equal(sha(JSON.stringify(JSON.parse(bytes).value)), a);
    assert.equal(JSON.parse(bytes).digest, a);
    assert.equal(bytes, JSON.stringify(JSON.parse(bytes)) + '\n');
    assert.equal(JSON.parse(bytes).value.host_policy_sha256, policy);
    const originalDecision = JSON.parse(bytes);
    for (const [field, valid] of [
      ['previous', a],
      ['launcher_commit', commit],
      ['host_policy_sha256', policy],
    ] as const) {
      for (const invalid of ['!' + valid, valid + '!']) {
        const value = { ...originalDecision.value, [field]: invalid };
        writeFileSync(original, JSON.stringify({ value, digest: sha(JSON.stringify(value)) }));
        assert.throws(() => ports.replayApproval(root), { name: 'ZodError' });
      }
    }
    const swapped = { ...originalDecision.value, previous: a };
    writeFileSync(original, JSON.stringify({ value: swapped, digest: sha(JSON.stringify(swapped)) }));
    assert.throws(() => ports.replayApproval(root), missing);
    writeFileSync(original, JSON.stringify({ ...originalDecision, digest: policy }));
    assert.throws(() => ports.replayApproval(root), missing);
    writeFileSync(original, bytes);
    writeFileSync(join(dir, 'limits.json'), JSON.stringify({ bytes: 8192, requests: 2, tokens: 14 }));
    assert.throws(() => ports.replayApproval(root), changed);
    assert.throws(() => nativeHostPolicy(root), changed);
    await assert.rejects(approve('stale', null), missing);
    const b = await approve('yes', a);
    assert.notEqual(a, b);
    assert.equal(JSON.parse(readFileSync(join(ledger, a + '.json'), 'utf8')).value.previous, a);
    assert.equal(ports.replayApproval(root).host_policy_sha256, b);
    assert.equal(replayWitness(root)(earlier, filename(a), 'private'), false);
    assert.notEqual(filename(a), filename(b));
    assert.equal(ports.reserved(root, filename(a)), true);
    assert.equal(ports.reserved(root, filename(b)), false);
    ports.reserve(root, filename(b), { ...subject, run: 'r000002' });
    assert.throws(() => ports.reserve(root, filename(b), subject), { code: 'EEXIST' });
    assert.equal(readFileSync(original, 'utf8'), bytes);
    assert.equal(readFileSync(join(dir, engine + '-observations', sha(filename(a))), 'utf8'), sha('private'));
    await assert.rejects(approve('stale', a), missing);
    const c = await approve('yes', b, review, build);
    assert.notEqual(c, b);
    assert.deepEqual(ports.replayApproval(root), {
      build: review,
      review: build,
      launcher_commit: commit,
      host_policy_sha256: c,
    });
    writeFileSync(original, JSON.stringify({ ...JSON.parse(bytes), digest: b }) + '\n');
    assert.throws(() => ports.replayApproval(root), missing);
    const wrong = { ...JSON.parse(bytes).value, previous: b };
    writeFileSync(original, JSON.stringify({ value: wrong, digest: sha(JSON.stringify(wrong)) }) + '\n');
    assert.throws(() => ports.replayApproval(root), missing);
    writeFileSync(original, bytes);
    rmSync(join(ledger, a + '.json'));
    assert.throws(() => ports.replayApproval(root), missing);
  },
);

Then('a Docker replay refuses unsafe mount roots before checking the local installation', function () {
  const { root, snapshot } = fixture(this, 'docker');
  for (const bad of [root + ',suffix', root + ':suffix', root + '/..', 'relative']) {
    assert.throws(() => replayHostContext('docker', snapshot, bad), {
      message: 'NATIVE_SPECIMEN_MOUNT_PATH',
    });
  }
});

Then(
  'a Docker catalogue fixture with {string} verifies the private host and closes its session',
  async function (kind: string) {
    const { root, dir } = fixture(this, 'docker');
    writeFileSync(join(dir, 'host-id'), identity, { mode: 0o600 });
    const policy = nativeHostPolicy(root);
    if (kind === 'changed policy')
      writeFileSync(join(dir, 'limits.json'), JSON.stringify({ ...budget, bytes: budget.bytes + 1 }));
    const events: string[] = [];
    const timeout = mock.method(AbortSignal, 'timeout');
    try {
      const result = nativeSpecimenPorts().replayModels(root, config, policy, (host, model, path) => {
        events.push('open');
        assert.equal(path, dir);
        assert.equal(model, config.model);
        assert.equal(host.hostId, identity);
        assert.deepEqual(host.previous, registration);
        const session = storedAccount(
          host,
          model,
          path,
          (id) => {
            assert.equal(id, identity);
            return {
              getPassword: () =>
                JSON.stringify({
                  binding: {
                    id: registration.client_id,
                    subject: registration.accountHash,
                    nonce: 'fixture',
                    iat: 1,
                  },
                  access: 'fixture-access',
                  refresh: 'fixture-refresh',
                  idToken: 'fixture-id',
                  expires: Number.MAX_SAFE_INTEGER,
                  scope: 'offline_access resource.invoke chatgpt.tokens.use.direct',
                  verifiedModel: model,
                }),
              setPassword: () => assert.fail('unexpected write'),
              deletePassword: () => assert.fail('unexpected revocation'),
            };
          },
          async (url, options) => {
            assert.equal(String(url), 'https://api.openai.com/v1/models');
            assert.equal(options?.method, 'GET');
            assert.equal(options?.cache, 'no-store');
            assert.equal(options?.redirect, 'error');
            assert.equal(options?.signal?.aborted, false);
            assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer fixture-access');
            events.push('read');
            if (kind === 'unavailable') throw Error('catalogue offline');
            return Response.json({
              models: [{ slug: model, visibility: kind === 'hidden' ? 'hide' : 'list' }],
            });
          },
        );
        return {
          catalogue: async () => {
            try {
              return await session.catalogue();
            } finally {
              events.push('done');
            }
          },
          close: () => {
            events.push('close');
            session.close();
          },
        };
      });
      if (kind === 'changed policy')
        await assert.rejects(result, { message: 'NATIVE_SPECIMEN_CONTEXT_CHANGED' });
      else if (kind === 'unavailable') await assert.rejects(result, { message: 'catalogue offline' });
      else assert.deepEqual(await result, kind === 'hidden' ? [] : [config.model]);
      assert.deepEqual(events, kind === 'changed policy' ? [] : ['open', 'read', 'done', 'close']);
      // No duration is chosen here: the request ends with its answer or its connection.
      assert.equal(timeout.mock.callCount(), 0);
      assert.equal(existsSync(join(dir, 'usage.jsonl')), false);
    } finally {
      timeout.mock.restore();
    }
  },
);

Then(
  'the Docker witness checks the Git commit, private account, budget and exact evidence bytes',
  function () {
    const { root, dir, snapshot } = fixture(this, 'docker');
    writeFileSync(join(dir, 'host-id'), identity, { mode: 0o600 });
    gitInFixture(snapshot, ['init', '-q']);
    assert.throws(
      () => replayHostContext('docker', snapshot, root),
      /Native qualification.*git rev-parse HEAD/,
    );
    commitAllInFixture(snapshot, 'launcher');
    const context = replayHostContext('docker', snapshot, root);
    assert.ok(context);
    const commit = gitInFixture(snapshot, ['rev-parse', 'HEAD']).trim();
    assert.deepEqual(context, {
      launcher_commit: commit,
      host_policy_sha256: sha(
        JSON.stringify([
          identity,
          registration,
          { bytes: budget.bytes, requests: budget.requests, tokens: budget.tokens },
        ]),
      ),
    });
    const holds = replayWitness(root);
    assert.equal(typeof holds, 'function');
    const slot = 'native-fixture.json',
      raw = JSON.stringify({ host: context, run: 'r000001' });
    assert.equal(holds(context, slot, raw), false);
    retainReplayObservation(root, slot, raw);
    const path = join(dir, 'docker-observations', sha(slot));
    assert.equal(readFileSync(path, 'utf8'), sha(raw));
    assert.equal(holds(context, slot, raw), true);
    assert.equal(holds(context, slot, raw + ' '), false);
    assert.equal(holds(context, 'another-slot', raw), false);
    assert.throws(() => retainReplayObservation(root, slot, raw + ' '), { code: 'EEXIST' });
    writeFileSync(join(dir, 'limits.json'), JSON.stringify({ ...budget, requests: budget.requests + 1 }));
    assert.equal(holds(context, slot, raw), false);
    writeFileSync(join(dir, 'limits.json'), JSON.stringify(budget));
    writeFileSync(
      join(dir, 'registration.json'),
      JSON.stringify({ ...registration, accountHash: 'f'.repeat(64) }),
    );
    assert.equal(holds(context, slot, raw), false);
  },
);

Then(
  'a changed Docker {string} blocks {string} before account access',
  async function (file: string, role: string) {
    const { root, dir, snapshot, request } = fixture(this, 'docker');
    writeFileSync(join(dir, 'host-id'), identity, { mode: 0o600 });
    const expected = nativeHostPolicy(root);
    let opened = 0;
    const probe = () =>
      openaiReviewReady(
        config,
        snapshot,
        root,
        () => {
          opened++;
          return { ready: async () => true, close: () => {} };
        },
        'docker',
        expected,
      );
    assert.equal(await probe(), true);
    const changed: Record<string, string> = {
      'limits.json': JSON.stringify({ ...budget, tokens: budget.tokens + 1 }),
      'registration.json': JSON.stringify({ ...registration, client_id: 'oaiapp_changed' }),
      'host-id': identity.slice(0, -1) + '1',
    };
    writeFileSync(join(dir, file), changed[file]!);
    assert.equal(await probe(), false);
    assert.equal(opened, 1);
    const open = () => assert.fail('stale policy reached credential store');
    const result =
      role === 'build'
        ? buildOpenAIStep(request, snapshot, snapshot, root, open, undefined, 'docker', expected)
        : reviewOpenAIStep(
            { ...request, reviewSchema: '{}' },
            snapshot,
            snapshot,
            root,
            open,
            undefined,
            'docker',
            expected,
          );
    await assert.rejects(result, { message: 'NATIVE_SPECIMEN_CONTEXT_CHANGED' });
  },
);

Then(
  'the Step launcher gives {string} its {string} settings and closes the account',
  async function (role: string, backend: 'docker') {
    const { root, dir, snapshot, docker, request } = fixture(this, backend);
    writeFileSync(join(dir, 'host-id'), identity, { mode: 0o600 });
    const halted = Error('reached the selected native client');
    let opened = 0,
      closed = 0,
      launched = 0;
    const open: NonNullable<Parameters<typeof reviewOpenAIStep>[4]> = (host, model, directory) => {
      opened++;
      assert.deepEqual(host.previous, registration);
      assert.equal(host.hostId, identity);
      assert.equal(host.consentPage, undefined);
      assert.throws(() => host.registered(registration), { message: 'OPENAI_ACCOUNT_CHANGED' });
      assert.equal(directory, dir);
      assert.equal(model, config.model);
      return {
        ready: async () => true,
        access: async () => assert.fail('unexpected credential request'),
        close: () => {
          closed++;
        },
      };
    };
    const expected = {
      policy: docker,
      archive: join(root, 'cache/openai', docker.archive),
      bootstrap: join(snapshot, 'docker/app-server.py'),
      guest: join(snapshot, 'docker/codex-guest.py'),
      install: join(snapshot, 'docker/install-kit.py'),
      delta: join(snapshot, 'docker/delta.py'),
    };
    const launch = (settings: OpenAISettings) => {
      launched++;
      assert.deepEqual(settings.budget, budget);
      assert.deepEqual(settings.docker, expected);
      throw halted;
    };
    if (role === 'build') {
      await assert.rejects(buildOpenAIStep(request, snapshot, snapshot, root, open, launch, backend), halted);
    } else {
      const review = { ...request, reviewSchema: '{}' };
      await assert.rejects(
        reviewOpenAIStep(
          review,
          snapshot,
          snapshot,
          root,
          open,
          (settings) => ({
            review: async (received) => {
              assert.equal(received, review);
              return launch(settings);
            },
          }),
          backend,
        ),
        halted,
      );
      // Let the real reviewer reject an invalid schema before any client or network access.
      await assert.rejects(
        reviewOpenAIStep(
          { ...review, reviewSchema: 'null' },
          snapshot,
          snapshot,
          root,
          open,
          undefined,
          backend,
        ),
        { message: 'OPENAI_REVIEW_SCHEMA' },
      );
    }
    assert.equal(launched, 1);
    assert.equal(opened, role === 'build' ? 1 : 2);
    assert.equal(closed, opened);
  },
);

Then(
  'the native Docker {string} turn handles {string} as {string}',
  async function (role: string, kind: string, expected: string) {
    const { root, docker, output, ...prepared } = fixture(this, 'docker');
    const request =
      kind === 'right ended before its start'
        ? { ...prepared.request, config: { ...prepared.request.config, limitSeconds: 1 } }
        : prepared.request;
    const review = role === 'review',
      name = 'fixture-container';
    const reviewRequest = { ...request, reviewSchema: '{"type":"object"}' };
    const archive = join(root, 'archive');
    writeFileSync(archive, 'fixture');
    const policy = { ...docker, archiveSha512: createHash('sha512').update('fixture').digest('base64') };
    const assets = {
      archive,
      policy,
      guest: join(PKG, 'docker/codex-guest.py'),
      delta: join(PKG, 'docker/delta.py'),
      install: join(PKG, 'docker/install-kit.py'),
      bootstrap: join(PKG, 'docker/app-server.py'),
    };
    const base = sha('[]'),
      file = join(request.worktree, 'result.txt');
    const delta: DockerDelta = {
      base_sha256: kind === 'wrong base' ? '0'.repeat(64) : base,
      changes: [
        {
          op: 'write',
          path: 'result.txt',
          content: Buffer.from('new').toString('base64'),
          sha256: sha('new'),
          executable: false,
        },
      ],
    };
    const controller = new AbortController();
    const runner: typeof withDockerContainer = async (work, requestedRole, pins, port, use) => {
      assert.equal(work, request.worktree);
      assert.equal(requestedRole, role);
      assert.equal(pins, assets);
      if (kind === 'launch failed') throw Error('DOCKER_LAUNCH_FAILED');
      // The container took longer to prepare than the session has.
      if (kind === 'right ended before its start') await delay(1100);
      const session = {
        kind,
        request: review ? reviewRequest : request,
        controller,
        policy,
      };
      const result = await use({
        signal: controller.signal,
        uid: 10001,
        name,
        stop: () => controller.abort(),
        pipes: () => {
          if (kind === 'right ended before its start') {
            assert.ok(controller.signal.aborted, 'the container starts although its session is over');
            throw Error('stopped');
          }
          const child = fixtureGuest(session, port, {
            uid: kind === 'wrong uid' ? 65534 : 10001,
            ...((review ? kind === 'review delta' : kind !== 'missing delta') && { delta }),
          });
          // As the real client does, the process attached to the container ends when the host stops it.
          if (kind === 'mute after its right ended')
            controller.signal.addEventListener('abort', () => child.stdout.destroy(Error('stopped')), {
              once: true,
            });
          return child;
        },
      }).catch((error: Error) => {
        // The real launcher names the interruption, whatever the closing pipes said.
        throw controller.signal.aborted ? new DockerInterrupted(name) : error;
      });
      assert.equal(existsSync(file), false);
      if (controller.signal.aborted) throw new DockerInterrupted(name);
      return { name, result, base: kind === 'missing base' ? '' : base };
    };
    let requests = 0;
    const settings: OpenAISettings = {
      budget,
      docker: assets,
      access: async () => 'fixture',
      record: (receipt) => {
        requests++;
        assert.equal(receipt.terminal, kind === 'mute after its right ended' ? 'failed' : 'completed');
      },
      upstream: async () =>
        new Response(
          'data: ' +
            JSON.stringify({
              type: kind === 'mute after its right ended' ? 'response.failed' : 'response.completed',
              response: {
                model: config.model,
                status: kind === 'mute after its right ended' ? 'failed' : 'completed',
                usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
              },
            }) +
            '\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    };
    if (kind === 'output limit') request.maxBytes = 1;
    if (kind === 'output refused')
      request.onOutput = () => {
        throw Error('BUILDER_OUTPUT_REFUSED');
      };
    const attempt = review
      ? new OpenAIReviewer(settings, Date.now, runner).review(reviewRequest)
      : new OpenAIBuilder(settings, Date.now, runner).build(request);
    if (expected.startsWith('DOCKER_') || expected.startsWith('OPENAI_') || expected.startsWith('BUILDER_')) {
      await assert.rejects(attempt, { message: expected });
      assert.deepEqual(output, []);
    } else {
      const result = await attempt;
      assert.equal(result.provider, 'openai');
      assert.equal(result.backend, 'docker');
      assert.equal(result.measure.completed, expected === 'accepted');
      assert.equal(result.stopped, expected === 'stopped');
      assert.equal(result.exitCode, expected === 'stopped' ? 1 : 0);
      assert.deepEqual(result.client, { version: policy.clientVersion, sha256: policy.clientSha256 });
      const recorded = JSON.parse(Buffer.concat(output).toString('utf8'));
      assert.equal(recorded.container, name);
      assert.equal(recorded.backend, 'docker');
      assert.equal(recorded.removed, true);
      assert.equal(recorded.requests, requests);
      assert.deepEqual(
        recorded.dockerDelta,
        !review && expected === 'accepted'
          ? { changes: 1, base_sha256: base, delta_sha256: sha(JSON.stringify(delta)) }
          : undefined,
      );
    }
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    // The proxy is revoked after each turn: a container whose turn has ended is not stopped by it.
    assert.equal(controller.signal.aborted, expected === 'stopped');
    assert.equal(
      requests,
      ['launch failed', 'abort during run', 'no requests', 'right ended before its start'].includes(kind)
        ? 0
        : 1,
    );
    if (!review && expected === 'accepted') assert.equal(readFileSync(file, 'utf8'), 'new');
    else assert.equal(existsSync(file), false);
  },
);
