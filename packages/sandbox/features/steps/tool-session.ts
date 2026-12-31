import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { PassThrough, Transform } from 'node:stream';
import { frames } from '../../src/frames.js';
import { SandboxError } from '../../src/port.js';
import { guestTools, PAGE, serveTools } from '../../src/tool-guest.js';
import { ToolsLost, withTools } from '../../src/tool-session.js';
import { Then, type SandboxWorld } from './helpers.js';
import { guestPlace, memoryPlace, sessionFolders } from './tool-fixture.js';

const going = () => new AbortController().signal;

function folders(world: SandboxWorld) {
  const made = sessionFolders();
  world.cleanups.push(() => rmSync(made.root, { recursive: true, force: true }));
  return made;
}

/** How a connection to a port of this host ends: the codes of the socket, without a byte from it. */
async function dial(port: string, host = '127.0.0.1') {
  const socket = connect(Number(port), host);
  let heard = '';
  socket.on('data', (bytes) => (heard += bytes));
  const refused = once(socket, 'error').then(([error]) => (error as NodeJS.ErrnoException).code);
  const closed = once(socket, 'close').then(() => 'closed' + heard);
  // A connection the host resets is one it took, then closed.
  const end = await Promise.race([refused, closed]);
  return end === 'ECONNRESET' ? 'closed' : end;
}

Then(
  'a session with tools starts one sandbox of its profile and ends it with its last call',
  async function () {
    const { root, worktree } = folders(this);
    writeFileSync(join(worktree, 'a.txt'), 'text');
    const { place, started } = memoryPlace(root);
    let port = '';
    const limit = new AbortController();
    const answer = await withTools(
      place,
      { profile: 'reviewer', cwd: worktree },
      limit.signal,
      async (call) => {
        port = started[0]!.variables['authProxyPort']!;
        // The one port the profile opens is held here, and gives nothing.
        assert.equal(await dial(port), 'closed');
        assert.notEqual(await dial(port, '::1'), 'closed');
        assert.equal(await call('read', '{"path":"a.txt","offset":null}'), 'text');
        assert.equal(await call('nothing', ''), 'Error: Unknown tool: nothing');
        assert.equal(started[0]!.stops, 0);
        return 'the answer';
      },
    );
    assert.equal(answer, 'the answer');
    const command = [place.node, place.guest];
    assert.deepEqual(started, [
      {
        request: { profile: 'reviewer', cwd: worktree, command },
        variables: { authProxyPort: port, sessionToken: '' },
        stops: 1,
      },
    ]);
    assert.equal(await dial(port), 'ECONNREFUSED');
    // A failure of the session ends the sandbox too.
    await assert.rejects(
      withTools(place, { profile: 'reviewer', cwd: worktree }, going(), () => Promise.reject(Error('own'))),
      { message: 'own' },
    );
    assert.equal(started[1]!.stops, 1);
    // The limit of a session that is over stops nothing: its process number can be another program by then.
    limit.abort();
    assert.equal(started[0]!.stops, 1);
  },
);

/** Gives each byte alone: a character of several bytes is then always cut. */
const byteByByte = () =>
  new Transform({
    transform(chunk: Buffer, _encoding, done) {
      for (const byte of chunk) this.push(Buffer.of(byte));
      done();
    },
  });

Then(
  'a session with tools writes, reads, edits and prints a text that holds every line end of Unicode, byte by byte',
  async function () {
    const { root, worktree } = folders(this);
    const cut = (stdin: PassThrough, stdout: PassThrough) => {
      const answers = byteByByte();
      answers.pipe(stdout);
      return serveTools(frames(stdin.pipe(byteByByte())), answers, guestPlace(root, 'builder', worktree));
    };
    const file = join(worktree, 'a.txt');
    const ends = ['\u2028', '\u2029', '\u0085', '\r', '\r\n', '\n', '\v', '\f'];
    const text = ends.map((end) => `é${end}読🙂`).join('');
    const play = (guest?: typeof cut) =>
      withTools(
        memoryPlace(root, guest).place,
        { profile: 'builder', cwd: worktree },
        going(),
        async (call) => {
          const ask = (name: keyof typeof guestTools, given: object) => call(name, JSON.stringify(given));
          const read = () => ask('read', { path: 'a.txt', offset: null });
          assert.equal(await ask('write', { path: 'a.txt', content: text }), 'Wrote ' + file);
          assert.equal(readFileSync(file, 'utf8'), text);
          assert.equal(await read(), text);
          for (const end of ends.slice(0, 2)) {
            const change = { old_string: `é${end}`, new_string: `${end}${end}`, replace_all: false };
            assert.equal(await ask('edit', { path: 'a.txt', ...change }), `Replaced 1 in ${file}`);
          }
          const changed = text.replace('é\u2028', '\u2028\u2028').replace('é\u2029', '\u2029\u2029');
          assert.equal(await read(), changed);
          const command = `printf %s '\u2028\u2029🙂'`;
          assert.equal(await ask('bash', { command, wait_seconds: null }), '[exit code 0]\n\u2028\u2029🙂');
          // The answers have a bound, which a page of what JSON writes the longest respects; the calls have none.
          if (guest) return;
          const long = '\u0001'.repeat(PAGE);
          await ask('write', { path: 'a.txt', content: long });
          assert.equal(await read(), long);
          const large = 'x'.repeat(2 * 1024 * 1024);
          await ask('write', { path: 'a.txt', content: large });
          assert.equal(readFileSync(file, 'utf8'), large);
        },
      );
    await play();
    await play(cut);
  },
);

Then('a session with tools is lost when its sandbox {string}', async function (event: string) {
  const { root, worktree } = folders(this);
  const limit = new AbortController();
  const guest = async (stdin: PassThrough, stdout: PassThrough, _request: object, stderr: PassThrough) => {
    // What the sandbox says of itself is not read, and never holds it.
    if (!stderr.write(Buffer.alloc(1024 * 1024))) await once(stderr, 'drain');
    let served = 0;
    for await (const { id } of frames(stdin)) {
      const good = JSON.stringify({ id, said: 'good' }) + '\n';
      // The first call is served, so that what follows is the loss of a session that works.
      if (served++ === 0) stdout.write(event === 'answers twice' ? good + good : good);
      else if (event === 'ends') stdout.end();
      else if (event === 'answers another call') stdout.write(good.replace(id, 'other'));
      else if (event === 'answers twice') stdout.write(good);
      else if (event === 'adds a field') stdout.write(JSON.stringify({ id, said: 'x', ok: true }) + '\n');
      else if (event === 'writes what is no JSON') stdout.write('good\n');
      else if (event === 'writes a line past its bound')
        stdout.write(JSON.stringify({ id, said: 'x'.repeat(place.lineBytes) }) + '\n');
      else limit.abort();
    }
  };
  const { place, started } = memoryPlace(root, guest);
  const session = (signal: AbortSignal, seen: string[]) =>
    withTools(place, { profile: 'builder', cwd: worktree }, signal, async (call) => {
      seen.push(await call('bash', '{}'));
      seen.push(await call('bash', '{}'));
    });
  const seen: string[] = [];
  await assert.rejects(session(limit.signal, seen), (error) => {
    assert.ok(error instanceof ToolsLost);
    assert.equal(error.message, 'SESSION_TOOLS_LOST');
    return true;
  });
  assert.deepEqual(seen, ['good']);
  assert.ok(started[0]!.stops > 0);
  if (!limit.signal.aborted) return;
  // A session whose time is over before its sandbox is ready plays nothing.
  await assert.rejects(session(limit.signal, seen), ToolsLost);
  assert.deepEqual(seen, ['good']);
  assert.ok(started[1]!.stops > 0);
});

Then(
  'a session with tools gives the refusal of a sandbox that does not start, and plays nothing',
  async function () {
    const { root, worktree } = folders(this);
    let port = '';
    const refusal = new SandboxError('ISOLATION_UNAVAILABLE', 'fixture');
    const place = {
      ...memoryPlace(root).place,
      runner: ({ authProxyPort }: Readonly<Record<string, string>>) => ({
        start: async () => {
          port = authProxyPort!;
          throw refusal;
        },
      }),
    };
    const session = withTools(place, { profile: 'builder', cwd: worktree }, going(), async () =>
      assert.fail('no sandbox'),
    );
    await assert.rejects(session, refusal);
    assert.equal(await dial(port), 'ECONNREFUSED');
  },
);
