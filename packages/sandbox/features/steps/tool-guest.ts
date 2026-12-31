import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { guestTools, PAGE, serveTools } from '../../src/tool-guest.js';
import { Then, type SandboxWorld } from './helpers.js';
import { guestPlace, sessionFolders } from './tool-fixture.js';

type Tool = keyof typeof guestTools;

/** The tools of one session, and what the model reads of each call. */
function session(world: SandboxWorld, profile = 'builder', unread?: string) {
  // A usual umask: the folder of the outputs is closed to others by its own mode.
  const umask = process.umask(0o022);
  world.cleanups.push(() => void process.umask(umask));
  const folders = sessionFolders();
  world.cleanups.push(() => rmSync(folders.root, { recursive: true, force: true }));
  const place = guestPlace(folders.root, profile, folders.worktree);
  if (unread !== undefined) {
    const { permissions } = JSON.parse(readFileSync(place.settings, 'utf8'));
    permissions.deny.push(`Read(/${join(folders.worktree, unread)})`);
    writeFileSync(place.settings, JSON.stringify({ permissions }));
  }
  const input = new PassThrough();
  const output = new PassThrough();
  const served = serveTools(input, output, place);
  const lines = createInterface({ input: output })[Symbol.asyncIterator]();
  let calls = 0;
  async function raw(name: string, given: string): Promise<string> {
    const id = 'call-' + ++calls;
    input.write(JSON.stringify({ id, name, given }) + '\n');
    const { id: answered, said } = JSON.parse((await lines.next()).value!);
    assert.equal(answered, id);
    return said;
  }
  return {
    ...folders,
    place,
    raw,
    call: (name: Tool, given: object) => raw(name, JSON.stringify(given)),
    bash: (command: string, wait_seconds: number | null = null) =>
      raw('bash', JSON.stringify({ command, wait_seconds })),
    read: (path: string, offset: number | null = null) => raw('read', JSON.stringify({ path, offset })),
    async end() {
      input.end();
      await served;
    },
  };
}

Then('the tools of a session run a command, its errors and its end included', async function () {
  const { bash, read, worktree, place, end } = session(this);
  assert.equal(await bash('pwd; echo wrong >&2; exit 3'), `[exit code 3]\n${worktree}\nwrong\n`);
  assert.equal(await bash('kill -9 $$'), '[SIGKILL]\n');
  // Nothing is typed to a command, and each one is a new shell.
  assert.equal(await bash('cat; cd /; X=1'), '[exit code 0]\n');
  assert.equal(await bash('echo "$PWD$X"'), `[exit code 0]\n${worktree}\n`);
  assert.deepEqual(
    readdirSync(place.outputs).sort(),
    [1, 2, 3, 4].map((n) => `command-${n}.txt`),
  );
  assert.equal(statSync(place.outputs).mode & 0o777, 0o700);
  assert.equal(statSync(join(place.outputs, 'command-1.txt')).mode & 0o777, 0o600);
  // A session of any length keeps no file open.
  const open = () => readdirSync('/dev/fd').length;
  for (const play of [() => bash('true'), () => read(join(place.outputs, 'command-1.txt'))]) {
    const before = open();
    for (let i = 0; i < 20; i++) await play();
    assert.ok(open() < before + 10);
  }
  await end();
});

Then('the tools of a session show a long text by pages that hold all of it', async function () {
  const { bash, read, worktree, place, end } = session(this);
  const file = join(worktree, 'long.txt');
  /** The pages of a file, put back together from what the answers say. */
  async function whole(first: string, from: string) {
    let text = '';
    for (let page = first, next: string | undefined; ; page = await read(from, Number(next))) {
      const [, body, start, to, size, named, offset] =
        /^([^]*)\n\[Bytes (\d+) to (\d+) of (\d+)\. Use read on (.+) with offset (\d+) for the rest\.\]$/.exec(
          page,
        ) ?? [];
      if (body === undefined) return text + page;
      assert.deepEqual([start, to, named], [next ?? '0', offset, from]);
      assert.equal(size, String(statSync(from).size));
      assert.ok(Buffer.byteLength(body) <= PAGE);
      text += body;
      next = offset;
    }
  }
  // A character of one to four bytes at every place a page can end.
  for (const character of ['a', 'é', '読', '🙂'])
    for (const shift of [0, 1, 2, 3]) {
      const text = 'x'.repeat(shift) + character.repeat(PAGE);
      writeFileSync(file, text);
      assert.equal(await whole(await read(file), file), text);
    }
  // A page is full whenever its last character ends there, and says nothing when the file ends with it.
  writeFileSync(file, 'a'.repeat(PAGE));
  assert.equal(await read(file), 'a'.repeat(PAGE));
  writeFileSync(file, 'a'.repeat(PAGE) + 'b');
  assert.match(await read(file), new RegExp(`a\\n\\[Bytes 0 to ${PAGE} of ${PAGE + 1}\\.`));
  assert.equal(await read(file, PAGE), 'b');
  writeFileSync(file, 'a'.repeat(PAGE - 3) + '🙂' + 'b');
  assert.match(await read(file), new RegExp(`a\\n\\[Bytes 0 to ${PAGE - 3} of `));
  // What is not text is read too, and the reading always moves on.
  writeFileSync(file, Buffer.alloc(PAGE * 2, 0x80));
  assert.match(await read(file), new RegExp(`\\n\\[Bytes 0 to ${PAGE - 3} of ${PAGE * 2}\\.`));
  const said = await bash('for i in $(seq 1 20000); do echo "line $i"; done');
  assert.ok(said.startsWith('[exit code 0]\nline 1\n'));
  const kept = join(place.outputs, 'command-1.txt');
  const all = await whole(said.slice('[exit code 0]\n'.length), kept);
  assert.equal(all, readFileSync(kept, 'utf8'));
  assert.ok(all.endsWith('line 20000\n'));
  await end();
});

Then('the tools of a session leave a slow command in the background and keep its end', async function () {
  const { bash, read, place, end } = session(this);
  const file = join(place.outputs, 'command-1.txt');
  const began = Date.now();
  const said = await bash('echo first; sleep 2; echo last; exit 4', 1);
  assert.ok(Date.now() - began < 1900);
  const [, pid] = /^\[Still running as process (\d+)\./.exec(said) ?? [];
  assert.equal(
    said,
    `[Still running as process ${pid}. Its output, then its exit code, go to ${file}]\nfirst\n`,
  );
  process.kill(Number(pid), 0);
  // The session answers meanwhile.
  assert.equal(await bash('echo other'), '[exit code 0]\nother\n');
  for (let tries = 0; tries < 100 && !(await read(file)).includes('exit code'); tries++) await delay(50);
  assert.equal(await read(file), 'first\nlast\n\n[exit code 4]\n');
  // A command that ends in its time says so at once, whatever wait was asked for.
  const quick = Date.now();
  assert.equal(await bash('true', 60), '[exit code 0]\n');
  assert.ok(Date.now() - quick < 5000);
  // Past the longest timer of Node, about 25 days, a wait would end at once.
  assert.equal(await bash('sleep 0.3; echo end', 3_000_000), '[exit code 0]\nend\n');
  await end();
});

Then(
  'the tools of a session read the files of the worktree, never those the profile closes',
  async function () {
    const { read, worktree, home, end } = session(this);
    writeFileSync(join(worktree, 'a.txt'), 'inside');
    assert.equal(await read('a.txt'), 'inside');
    assert.equal(await read(join(worktree, 'a.txt'), 2), 'side');
    const secret = join(home, '.ssh', 'id');
    writeFileSync(secret, 'closed');
    writeFileSync(join(home, '.netrc'), 'closed');
    writeFileSync(join(home, '.netrc-other'), 'open');
    symlinkSync(secret, join(worktree, 'link'));
    symlinkSync(join(home, '.ssh'), join(worktree, 'folder'));
    const refused = `Error: Read is not permitted on ${secret}`;
    for (const path of [secret, 'link', 'folder/id', '../../../../home/.ssh/id'])
      assert.equal(await read(path), refused);
    assert.equal(await read(join(home, '.netrc')), `Error: Read is not permitted on ${join(home, '.netrc')}`);
    assert.equal(await read(join(home, '.ssh')), `Error: Read is not permitted on ${join(home, '.ssh')}`);
    // A rule on one file names that file, and no other that starts like it.
    assert.equal(await read(join(home, '.netrc-other')), 'open');
    // What the session cannot change can still be read.
    mkdirSync(join(worktree, 'steps'));
    writeFileSync(join(worktree, 'steps', 'a.md'), 'read only');
    assert.equal(await read('steps/a.md'), 'read only');
    assert.match(await read('none.txt'), /^Error: ENOENT/);
    assert.match(await read('a.txt/under'), /^Error: ENOTDIR/);
    assert.equal(await read('.'), 'Error: Not a regular file: ' + worktree);
    // Nobody writes to this pipe: a reader that waited for a writer would hold the session.
    execFileSync('mkfifo', [join(worktree, 'pipe')]);
    assert.equal(await read('pipe'), 'Error: Not a regular file: ' + join(worktree, 'pipe'));
    await end();
  },
);

Then('the tools of a session edit an exact text and refuse a doubtful one', async function () {
  const { call, worktree, end } = session(this);
  const file = join(worktree, 'a.txt');
  const edit = (old_string: string, new_string: string, replace_all = false) =>
    call('edit', { path: 'a.txt', old_string, new_string, replace_all });
  writeFileSync(file, '\ufeffone two two');
  assert.equal(await edit('one', '$& é'), `Replaced 1 in ${file}`);
  assert.equal(readFileSync(file, 'utf8'), '\ufeff$& é two two');
  assert.equal(await edit('three', ''), `Error: old_string is not in ${file}`);
  assert.equal(await edit('two', 'three'), `Error: old_string is 2 times in ${file}`);
  assert.equal(readFileSync(file, 'utf8'), '\ufeff$& é two two');
  assert.equal(await edit('two', 'three', true), `Replaced 2 in ${file}`);
  assert.equal(readFileSync(file, 'utf8'), '\ufeff$& é three three');
  assert.match(await edit('', 'x'), /^Error: .*old_string/s);
  const bytes = Buffer.from([0x61, 0xff]);
  writeFileSync(file, bytes);
  assert.match(await edit('a', 'b'), /^Error: .*encod/i);
  assert.deepEqual(readFileSync(file), bytes);
  await end();
});

Then('the tools of a session write in the worktree of a Build, and nowhere else', async function () {
  const { call, bash, worktree, home, root, end } = session(this);
  const write = (path: string) => call('write', { path, content: 'new' });
  const refused = (path: string) => `Error: Edit is not permitted on ${path}`;
  assert.equal(await write('src/deep/a.ts'), 'Wrote ' + join(worktree, 'src/deep/a.ts'));
  assert.equal(await write('src/deep/a.ts'), 'Wrote ' + join(worktree, 'src/deep/a.ts'));
  assert.equal(readFileSync(join(worktree, 'src/deep/a.ts'), 'utf8'), 'new');
  symlinkSync(root, join(worktree, 'out'));
  symlinkSync(join(root, 'nothing'), join(worktree, 'nowhere'));
  mkdirSync(join(worktree, 'steps'));
  for (const [asked, path] of [
    ['steps/s/record.json', join(worktree, 'steps/s/record.json')],
    ['reflection/errors.json', join(worktree, 'reflection/errors.json')],
    ['.claude/settings.json', join(worktree, '.claude/settings.json')],
    ['src/../steps/x', join(worktree, 'steps/x')],
    ['../w-other/x', join(worktree, '..', 'w-other/x')],
    ['out/x', join(root, 'x')],
    ['out/new/folder/x', join(root, 'new/folder/x')],
    [join(home, '.ssh/id'), join(home, '.ssh/id')],
  ] as const) {
    assert.equal(await write(asked), refused(path));
    assert.equal(existsSync(path), false, path);
  }
  assert.match(await write('nowhere'), /^Error: ENOENT/);
  assert.equal(existsSync(join(root, 'nothing')), false);
  writeFileSync(join(worktree, 'steps/old'), 'old');
  const old = { path: 'steps/old', old_string: 'old', new_string: 'new', replace_all: false };
  assert.equal(await call('edit', old), refused(join(worktree, 'steps/old')));
  // The worktree itself is one of the paths of its rule, but it is not a file.
  assert.equal(await write('.'), 'Error: Not a regular file: ' + worktree);
  // Nobody holds the other end of this pipe: opening it would hold the session.
  const pipe = join(worktree, 'pipe');
  execFileSync('mkfifo', [pipe]);
  assert.equal(await write('pipe'), 'Error: Not a regular file: ' + pipe);
  const change = { path: 'pipe', old_string: 'a', new_string: 'b', replace_all: false };
  assert.equal(await call('edit', change), 'Error: Not a regular file: ' + pipe);
  assert.equal(await bash('cat src/deep/a.ts'), '[exit code 0]\nnew');
  await end();
  // What a session cannot read, it cannot change blindly.
  const closed = session(this, 'builder', 'private');
  const inside = join(closed.worktree, 'private/a.ts');
  assert.equal(await closed.call('write', { path: inside, content: '' }), refused(inside));
  await closed.end();
});

Then('the tools of a session refuse every change under the reviewer profile', async function () {
  const { call, read, worktree, end } = session(this, 'reviewer');
  const file = join(worktree, 'a.txt');
  writeFileSync(file, 'text');
  const refused = `Error: Edit is not permitted on ${file}`;
  assert.equal(await call('write', { path: 'a.txt', content: 'x' }), refused);
  const change = { path: 'a.txt', old_string: 'text', new_string: 'x', replace_all: false };
  assert.equal(await call('edit', change), refused);
  assert.equal(await read('a.txt'), 'text');
  await end();
});

Then('the tools of a session name what is wrong in a call and serve the next one', async function () {
  const { raw, read, worktree, end } = session(this);
  writeFileSync(join(worktree, 'a.txt'), 'text');
  for (const name of ['shell', 'toString', '__proto__'])
    assert.equal(await raw(name, '{}'), 'Error: Unknown tool: ' + name);
  assert.match(await raw('read', '{"path":'), /^Error: .*JSON/);
  for (const [name, given, field] of [
    ['read', { path: '', offset: null }, 'path'],
    ['read', { path: 'a.txt' }, 'offset'],
    ['read', { path: 'a.txt', offset: -1 }, 'offset'],
    ['read', { path: 'a.txt', offset: 0.5 }, 'offset'],
    ['read', { path: 'a.txt', offset: null, more: 1 }, 'more'],
    ['bash', { command: '', wait_seconds: null }, 'command'],
    ['bash', { command: 'true' }, 'wait_seconds'],
    ['bash', { command: 'true', wait_seconds: 0 }, 'wait_seconds'],
    ['bash', { command: 'true', wait_seconds: null, more: 1 }, 'more'],
    ['write', { path: 'b.txt', content: 1 }, 'content'],
    ['write', { path: 'b.txt', content: '', more: 1 }, 'more'],
    ['edit', { path: 'a.txt', old_string: 'text', new_string: '' }, 'replace_all'],
    ['edit', { path: 'a.txt', old_string: 'text', new_string: '', replace_all: true, more: 1 }, 'more'],
  ] as const) {
    const said = await raw(name, JSON.stringify(given));
    assert.ok(said.startsWith('Error: ✖ ') && said.includes(field), said);
  }
  assert.equal(await read('a.txt'), 'text');
  await end();
});

Then('the tools of a session refuse a profile whose path rules they do not know', async function () {
  const { root, worktree } = sessionFolders();
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const place = guestPlace(root, 'builder', worktree);
  const given = JSON.parse(readFileSync(place.settings, 'utf8'));
  const serve = async (list: 'allow' | 'deny', rule: string) => {
    const permissions = { ...given.permissions, [list]: [...given.permissions[list], rule] };
    writeFileSync(place.settings, JSON.stringify({ permissions }));
    rmSync(place.outputs, { recursive: true, force: true });
    const input = new PassThrough();
    input.end();
    await serveTools(input, new PassThrough(), place);
  };
  for (const rule of ['Bash(rm *)', 'Read', 'Edit', 'Edit(//a)', 'Read(//a/b c/**)'])
    await serve('deny', rule);
  for (const list of ['allow', 'deny'] as const)
    for (const rule of [
      'Read(~/.ssh/**)',
      'Read(/a/**)',
      'Edit(//a/*)',
      'Edit(//a/*/b)',
      'Edit(//a/**/b)',
      'Edit(//)',
      'Read(//a',
      'Read()',
      'Write',
      'Reader',
      'xRead',
      '',
    ])
      await assert.rejects(serve(list, rule), { message: 'TOOL_GUEST_RULE' }, rule);
});
