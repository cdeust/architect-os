import assert from 'node:assert/strict';
import { join } from 'node:path';
import { EventEmitter, getEventListeners } from 'node:events';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { SbxInterrupted, type withSbxVm, type SbxPolicy, type SbxVm } from '../../src/sbx-vm.js';
import type { BuildRequest } from '../../src/builder.js';
import type { SbxReviewRequest } from '../../src/sbx-builder.js';
type Request = BuildRequest | SbxReviewRequest;
import { PKG } from '../../src/code-tool.js';

/** The pipes of one guest process, and what closes them once: the child the fixture VM hands to the builder. */
interface Wire {
  readonly stdin: PassThrough;
  readonly stdout: PassThrough;
  readonly stderr: PassThrough;
  readonly emitter: EventEmitter;
  close(code?: number): void;
  send(frame: unknown): void;
}

function openWire(kind: string): Wire {
  const stdin = new PassThrough(),
    stdout = new PassThrough(),
    stderr = new PassThrough(),
    emitter = new EventEmitter();
  if (kind === 'broken pipe') stdin.destroy();
  let closed = false;
  return {
    stdin,
    stdout,
    stderr,
    emitter,
    close: (code = 0) => {
      if (closed) return;
      closed = true;
      stdout.end();
      queueMicrotask(() => emitter.emit('close', code));
    },
    send: (frame) => stdout.write(JSON.stringify(frame) + '\n'),
  };
}

/** The copies and setups the builder asks of the VM before it opens the pipe, in order. */
function setupActions(policy: SbxPolicy, archive: string): unknown[] {
  return [
    [archive, '/tmp/aos-client.tgz'],
    [join(PKG, 'sbx/codex-guest.py'), '/tmp/aos-guest.py'],
    ['/usr/bin/python3', '-I', '/tmp/aos-guest.py', 'install', policy.archiveSha512],
    [
      '/usr/bin/install',
      '-o',
      '0',
      '-g',
      '0',
      '-m',
      '0444',
      '--',
      '/tmp/aos-guest.py',
      '/opt/aos-builder/guest.py',
    ],
  ];
}

const reportOf = (kind: string): string =>
  kind === 'long report' ? 'é'.repeat(600) : kind === 'boundary report' ? 'é'.repeat(512) : 'fixture report';

/** The result frame the guest answers for a session of this kind. */
function guestFrame(kind: string, policy: SbxPolicy, request: Request) {
  const review = 'reviewSchema' in request;
  return {
    kind: 'result',
    guest: {
      report:
        review && kind !== 'malformed report'
          ? ({ 'null verdict': 'null', 'array verdict': '[]', 'primitive verdict': '"approve"' }[kind] ??
            '{"verdict":"approve"}')
          : reportOf(kind),
      exitCode: kind === 'nonzero' ? 9 : 0,
      completed: kind !== 'no completion',
      version: kind === 'version' ? 'unexpected' : policy.clientVersion,
      uid: kind === 'root' ? 0 : kind === 'foreign uid' ? 1 : 65534,
      ...(review &&
        kind !== 'missing thread' && {
          threadId:
            kind === 'thread prefix'
              ? '!fixture'
              : kind === 'thread suffix'
                ? 'fixture!'
                : 'fixture-thread-42',
        }),
      ...(kind === 'unexpected delta' && { delta: { base_sha256: '0'.repeat(64), changes: [] } }),
    },
  };
}

/** What the builder wrote on the first line of the pipe. */
interface Hello {
  readonly host: string;
  readonly gateway: string;
  readonly token: string;
  readonly port: number;
}

/** The first line the builder writes is exactly the closed set of fields, with a fresh token and the host's port. */
function checkHello(
  buf: Buffer,
  wire: Wire,
  expect: Readonly<{ request: Request; policy: SbxPolicy; port: number }>,
): Hello {
  const f = JSON.parse(buf.toString());
  assert.equal(buf.at(-1), 10);
  assert.ok(wire.stderr.readableFlowing);
  assert.ok(wire.stdin.listenerCount('error') > 0);
  assert.match(f.token, /^[a-zA-Z0-9_-]{43}$/);
  assert.equal(f.port, expect.port);
  assert.equal(f.host.split('.')[0], 'host');
  assert.equal(f.gateway.split('.')[0], 'gateway');
  assert.deepEqual(f, {
    host: f.host,
    gateway: f.gateway,
    model: expect.request.config.model,
    effort: expect.request.config.effort,
    brief: expect.request.brief,
    systemPrompt: expect.request.systemPrompt,
    ...('reviewSchema' in expect.request && { schema: expect.request.reviewSchema }),
    version: expect.policy.clientVersion,
    digest: expect.policy.clientSha256,
    token: f.token,
    port: expect.port,
  });
  return f;
}

/**
 * The kinds whose answer is a malformed or early frame, and never reaches the relay of the model. True once answered.
 */
function answersWithoutRelay(kind: string, wire: Wire, guest: ReturnType<typeof guestFrame>): boolean {
  switch (kind) {
    case 'empty':
      wire.close();
      return true;
    case 'oversize':
      wire.stdout.write('x'.repeat(4097));
      wire.close();
      return true;
    case 'invalid UTF8': {
      const frame = Buffer.from(JSON.stringify(guest) + '\n');
      frame[frame.indexOf('fixture report')] = 255;
      wire.stdout.write(frame);
      wire.close();
      return true;
    }
    case 'null frame':
      wire.send(null);
      return true;
    case 'invalid JSON':
      wire.stdout.write('bad\n');
      return true;
    case 'cut frame':
      wire.stdout.write('{');
      wire.close();
      return true;
    case 'extra field':
      wire.send({ ...guest, removed: true });
      return true;
    case 'bad request':
      wire.send({ kind: 'request' });
      return true;
    case 'no requests':
      wire.send(guest);
      wire.close();
      return true;
    default:
      return false;
  }
}

/** One session: the requests the guest sends to the relay, then its result frame. */
async function relay(kind: string, request: Request, hello: Hello, wire: Wire): Promise<void> {
  const body = JSON.stringify({ model: request.config.model, stream: true, store: false, input: [] });
  const url = 'http://127.0.0.1:' + hello.port + '/v1/responses';
  for (let i = 0; i < (kind === 'mixed terminals' ? 2 : 1); i++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + (kind === 'bad token' ? 'wrong' : hello.token) },
      body,
    });
    if (kind === 'over budget') {
      await assert.rejects(res.text(), TypeError);
      continue;
    }
    const text = await res.text();
    assert.equal(res.status, ['bad token', 'abort during run'].includes(kind) ? 401 : 200);
    if (res.status === 200) assert.ok(text.includes('response.'));
  }
}

/** What the guest does once the builder has written its first line. */
interface Session {
  readonly kind: string;
  readonly request: Request;
  readonly policy: SbxPolicy;
  readonly controller: AbortController;
}

async function answer(session: Session, hello: Hello, wire: Wire, guest: ReturnType<typeof guestFrame>) {
  const { kind, request } = session;
  await relay(kind, request, hello, wire);
  // The provider refused, so no answer of this guest can be accepted. It says nothing and keeps its pipes open.
  if (kind === 'mute after its right ended') return;
  if (kind === 'frame boundary') wire.stdout.write(JSON.stringify(guest).padEnd(4096, ' ') + '\n');
  else wire.send(guest);
  if (kind === 'extra frame') wire.send(guest);
  wire.close(kind === 'bad child exit' ? 1 : 0);
}

function onFirstLine(session: Session, wire: Wire, port: number, fields?: { uid: number; delta?: unknown }) {
  return (buf: Buffer) => {
    const { kind, request, policy, controller } = session;
    const hello = checkHello(buf, wire, { request, policy, port });
    const guest = guestFrame(kind, policy, request);
    if (fields) Object.assign(guest.guest, fields);
    if (answersWithoutRelay(kind, wire, guest)) return;
    if (kind === 'abort during run') controller.abort();
    void answer(session, hello, wire, guest).catch((error: Error) => {
      wire.stdout.destroy(error);
      wire.close(2);
    });
  };
}

/** Reuse the native protocol and real loopback relay with the other backend's uid and optional changes. */
export function fixtureGuest(session: Session, port: number, fields: { uid: number; delta?: unknown }) {
  const wire = openWire(session.kind);
  wire.stdin.once('data', onFirstLine(session, wire, port, fields));
  return childOf(wire, () => {});
}

/** The child the builder gets: the pipes of the wire, and a kill that must follow the closing of its input. */
function childOf(wire: Wire, onKill: () => void): ChildProcessWithoutNullStreams {
  return Object.assign(wire.emitter, {
    stdin: wire.stdin,
    stdout: wire.stdout,
    stderr: wire.stderr,
    kill: (sig: string) => {
      assert.ok(wire.stdin.destroyed);
      assert.equal(sig, 'SIGKILL');
      onKill();
      wire.close();
      return true;
    },
  }) as unknown as ChildProcessWithoutNullStreams;
}

/** What the fixture VM remembers of the session, for the checks once the builder is done with it. */
interface Track {
  closedInput?: PassThrough;
  killed: boolean;
}

/** The VM the builder is given: it records the copies and setups, then opens the pipe of the guest. */
function vmOf(session: Session, archive: string, port: number, track: Track): SbxVm {
  const actions: unknown[] = [];
  const { kind, request, policy, controller } = session;
  return {
    name: FIXTURE_VM,
    signal: controller.signal,
    stop: () => controller.abort(),
    copy: async (...args) => {
      // The real VM refuses each operation once it is stopped.
      if (controller.signal.aborted) throw Error('SBX_COMMAND_FAILED');
      actions.push(args);
    },
    setup: async (args) => {
      actions.push(args);
    },
    pipes: (args) => {
      assert.deepEqual(actions, setupActions(policy, archive));
      assert.deepEqual(args, [
        '/usr/bin/python3',
        '-I',
        '/opt/aos-builder/guest.py',
        'reviewSchema' in request ? 'review' : 'build',
      ]);
      const wire = openWire(kind);
      track.closedInput = wire.stdin;
      wire.stdin.once('data', onFirstLine({ kind, request, policy, controller }, wire, port));
      // As the real client does, the process attached to the VM ends when the host stops it.
      if (kind === 'mute after its right ended')
        controller.signal.addEventListener('abort', () => wire.stdout.destroy(Error('stopped')), {
          once: true,
        });
      return childOf(wire, () => (track.killed = true));
    },
  };
}

const FIXTURE_VM = 'fixture-vm';

/** A guest that says nothing more is not waited for: nothing would end this scenario otherwise. */
async function abandoned(kind: string): Promise<never> {
  if (kind !== 'mute after its right ended') return new Promise(() => {});
  await delay(2000, undefined, { ref: false });
  throw Error('the host still waits for a guest it no longer serves');
}

export function fixtureVm(
  request: Request,
  policy: SbxPolicy,
  archive: string,
  kind: string,
): typeof withSbxVm {
  return async (work, pins, deadline, network, use) => {
    assert.equal(work, request.worktree);
    assert.equal(network.allowRegistry, !('reviewSchema' in request));
    assert.deepEqual(pins, policy);
    assert.equal(deadline, request.config.limitSeconds);
    const controller = new AbortController();
    const track: Track = { killed: false };
    // The VM took longer to prepare than the session has.
    if (kind === 'right ended before its start') await delay(1100);
    const turn = use(vmOf({ kind, request, policy, controller }, archive, network.port, track));
    const result = await Promise.race([turn, abandoned(kind)]).catch((error: Error) => {
      // The real launcher names the interruption, whatever the closing pipes said.
      throw controller.signal.aborted ? new SbxInterrupted(FIXTURE_VM) : error;
    });
    assert.ok(track.killed);
    assert.ok(track.closedInput?.destroyed);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    if (kind === 'completed' || kind === 'stopped') assert.ok(track.closedInput.writableEnded);
    if (kind === 'stopped' || controller.signal.aborted) throw new SbxInterrupted(FIXTURE_VM);
    return { name: FIXTURE_VM, result };
  };
}
