import assert from 'node:assert/strict';
import { EventEmitter, getEventListeners } from 'node:events';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  DockerInterrupted,
  type withDockerContainer,
  type DockerContainer,
} from '../../src/docker-runtime.js';
import type { DockerPolicy } from '../../src/docker-contract.js';
import { deltaBase } from '../../src/docker-worktree.js';
import type { BuildRequest } from '../../src/builder.js';
import type { OpenAIReviewRequest } from '../../src/openai-builder.js';
type Request = BuildRequest | OpenAIReviewRequest;

/** The pipes of one guest process, and what closes them once: the child the fixture container hands to the builder. */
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

const reportOf = (kind: string): string =>
  kind === 'long report' ? 'é'.repeat(600) : kind === 'boundary report' ? 'é'.repeat(512) : 'fixture report';

/** The result frame the guest answers for a session of this kind. */
function guestFrame(kind: string, policy: DockerPolicy, request: Request) {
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
      uid: kind === 'root' ? 0 : kind === 'foreign uid' ? 1 : 10001,
      ...(review &&
        kind !== 'missing thread' && {
          threadId:
            kind === 'thread prefix'
              ? '!fixture'
              : kind === 'thread suffix'
                ? 'fixture!'
                : 'fixture-thread-42',
        }),
    },
  };
}

/** What the builder wrote on the first line of the pipe. */
interface Hello {
  readonly token: string;
}

/** The guest receives a fresh proxy token and no address or port of the host. */
function checkHello(
  buf: Buffer,
  wire: Wire,
  expect: Readonly<{ request: Request; policy: DockerPolicy }>,
): Hello {
  const f = JSON.parse(buf.toString());
  assert.equal(buf.at(-1), 10);
  assert.ok(wire.stderr.readableFlowing);
  assert.ok(wire.stdin.listenerCount('error') > 0);
  assert.match(f.token, /^[a-zA-Z0-9_-]{43}$/);
  assert.deepEqual(f, {
    model: expect.request.config.model,
    effort: expect.request.config.effort,
    brief: expect.request.brief,
    systemPrompt: expect.request.systemPrompt,
    ...('reviewSchema' in expect.request && { schema: expect.request.reviewSchema }),
    version: expect.policy.clientVersion,
    digest: expect.policy.clientSha256,
    token: f.token,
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
async function relay(kind: string, request: Request, hello: Hello, wire: Wire, port: number): Promise<void> {
  const body = JSON.stringify({ model: request.config.model, stream: true, store: false, input: [] });
  const url = 'http://127.0.0.1:' + port + '/v1/responses';
  for (let i = 0; i < (kind.startsWith('mixed terminals') ? 2 : 1); i++) {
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
  readonly policy: DockerPolicy;
  readonly controller: AbortController;
}

async function answer(
  session: Session,
  hello: Hello,
  wire: Wire,
  guest: ReturnType<typeof guestFrame>,
  port: number,
) {
  const { kind, request } = session;
  await relay(kind, request, hello, wire, port);
  // The provider refused, so no answer of this guest can be accepted. It says nothing and keeps its pipes open.
  if (kind === 'mute after its right ended') return;
  if (kind === 'frame boundary') wire.stdout.write(JSON.stringify(guest).padEnd(4096, ' ') + '\n');
  else wire.send(guest);
  if (kind === 'extra frame') wire.send(guest);
  wire.close(kind === 'bad child exit' ? 1 : 0);
}

function onFirstLine(session: Session, wire: Wire, port: number, fields: { uid?: number; delta?: unknown }) {
  return (buf: Buffer) => {
    const { kind, request, policy, controller } = session;
    const hello = checkHello(buf, wire, { request, policy });
    const guest = guestFrame(kind, policy, request);
    Object.assign(guest.guest, fields);
    if (answersWithoutRelay(kind, wire, guest)) return;
    if (kind === 'abort during run') controller.abort();
    void answer(session, hello, wire, guest, port).catch((error: Error) => {
      wire.stdout.destroy(error);
      wire.close(2);
    });
  };
}

/** Exercise the Docker protocol and the real loopback relay with a controlled guest. */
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

/** What the fixture container remembers of the session, for the checks once the builder is done with it. */
interface Track {
  closedInput?: PassThrough;
  killed: boolean;
}

const FIXTURE = 'fixture-container';

/** A guest that says nothing more is not waited for: nothing would end this scenario otherwise. */
async function abandoned(kind: string): Promise<never> {
  if (kind !== 'mute after its right ended') return new Promise(() => {});
  await delay(2000, undefined, { ref: false });
  throw Error('the host still waits for a guest it no longer serves');
}

export function fixtureContainer(
  request: Request,
  policy: DockerPolicy,
  archive: string,
  kind: string,
): typeof withDockerContainer {
  return async (work, role, pins, port, use) => {
    assert.equal(work, request.worktree);
    assert.equal(role, 'reviewSchema' in request ? 'review' : 'build');
    assert.deepEqual(pins.policy, policy);
    assert.equal(pins.archive, archive);
    const controller = new AbortController();
    const track: Track = { killed: false };
    const base = deltaBase(work);
    const container: DockerContainer = {
      name: FIXTURE,
      uid: 10001,
      signal: controller.signal,
      stop: () => {
        // A guest can finish before the stop request takes effect. Its own success cannot replace the receipts.
        if (kind !== 'mixed terminals before stop') controller.abort();
      },
      pipes: () => {
        if (controller.signal.aborted) throw Error('DOCKER_COMMAND_FAILED');
        const wire = openWire(kind);
        track.closedInput = wire.stdin;
        const fields = role === 'build' ? { delta: { base_sha256: base, changes: [] } } : {};
        wire.stdin.once('data', onFirstLine({ kind, request, policy, controller }, wire, port, fields));
        if (kind === 'mute after its right ended')
          controller.signal.addEventListener('abort', () => wire.stdout.destroy(Error('stopped')), {
            once: true,
          });
        return childOf(wire, () => (track.killed = true));
      },
    };
    if (kind === 'right ended before its start') await delay(1100);
    const result = await Promise.race([use(container), abandoned(kind)]).catch((error: Error) => {
      throw controller.signal.aborted ? new DockerInterrupted(FIXTURE) : error;
    });
    assert.ok(track.killed);
    assert.ok(track.closedInput?.destroyed);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    if (kind === 'completed' || kind === 'stopped') assert.ok(track.closedInput.writableEnded);
    if (kind === 'stopped' || controller.signal.aborted) throw new DockerInterrupted(FIXTURE);
    return { name: FIXTURE, result, base };
  };
}
