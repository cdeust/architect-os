import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  ftruncateSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { Writable } from 'node:stream';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import {
  CREDENTIAL_COMMAND_ENVIRONMENT,
  commandCredential,
  credentialCommandOutput,
  startAuthProxy,
  type CredentialSource,
} from '../../src/auth-proxy.js';
import {
  failureReporter,
  processDependencies,
  runCodeTool,
  srtOptions,
  type CodeProcess,
  type CodeToolDependencies,
} from '../../src/code-tool.js';
import {
  ApiKeyCommandSchema,
  apiKeyCommandCredential,
  apiKeyCommandFile,
  hostBilling,
  hostCredential,
  programRefusal,
  readApiKeyCommand,
  type ProgramIo,
} from '../../src/host-credential.js';
import { processRunnerOptions } from '../../src/process-options.js';
import { specimenDependencies } from '../../src/specimen-tool.js';
import { stepNextDependencies } from '../../src/step-next-tool.js';
import { closedEnv, loadTemplate, resolveProfile, type ResolvedProfile } from '../../src/profile.js';
import { stepAdmissionAuthority } from '../../src/step-admission.js';
import { Given, PKG, Then, When, messageMatches, stored, type SandboxWorld } from './helpers.js';

// packages/sandbox/features/host-credential.feature: the operator file of the API key command, the source it gives,
// its selection by hostCredential, and a session through the real auth proxy. Each folder is the scenario's own, made
// private as the host authority is; each key is fake, printed by a command of that folder.

const EXAMPLE = join(PKG, 'examples', 'api-key-command.json');

/** The scenario's root folder, created on first use and removed by the After hook. */
function rootOf(world: SandboxWorld): string {
  let root = world.state['keyRoot'] as string | undefined;
  if (root === undefined) {
    const made = realpathSync(mkdtempSync(join(tmpdir(), 'aos-key-')));
    world.cleanups.push(() => rmSync(made, { recursive: true, force: true }));
    world.state['keyRoot'] = root = made;
  }
  return root;
}

/** `<root>/architect-os`, 0700, as the host authority folder is. */
function authorityOf(world: SandboxWorld): string {
  const authority = join(rootOf(world), 'architect-os');
  mkdirSync(authority, { recursive: true, mode: 0o700 });
  chmodSync(authority, 0o700);
  return authority;
}

const fileOf = (world: SandboxWorld): string => stored<string>(world, 'apiKeyFile');

/** Writes the operator file, 0600, in the authority folder of the scenario. */
function writeOperatorFile(world: SandboxWorld, text: string): string {
  const file = join(authorityOf(world), 'api-key-command.json');
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600);
  world.state['apiKeyFile'] = file;
  return file;
}

/** A digest no file of a scenario has: the pin of a program that cannot be read. */
const NO_DIGEST = '0'.repeat(64);

/** The SHA-256 of the bytes of `file` at this moment, read in pieces, or `NO_DIGEST` when it is no readable file. */
function digestOf(file: string): string {
  let fd: number;
  try {
    if (!statSync(file).isFile()) return NO_DIGEST;
    fd = openSync(file, 'r');
  } catch {
    return NO_DIGEST;
  }
  try {
    const hash = createHash('sha256');
    const piece = Buffer.alloc(1024 * 1024);
    for (let read = readSync(fd, piece); read > 0; read = readSync(fd, piece))
      hash.update(piece.subarray(0, read));
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

/** The text of an operator file that runs `argv`, its program pinned to the digest of its bytes at this moment. */
const pinned = (argv: readonly string[], sha256: string = digestOf(argv[0]!)): string =>
  JSON.stringify({ argv, sha256 });

/** A `/bin/sh` script of the scenario's root, 0700, under `name`: the OAuth command, and the script the key refuses. */
function shellScript(world: SandboxWorld, name: string, body: string): string {
  const file = join(rootOf(world), name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  chmodSync(file, 0o700);
  return file;
}

/** The shell of the scenario's commands that count their runs, named by its real path: a binary, never a script. */
const SHELL = realpathSync.native('/bin/sh');

/** The body of a command that counts its runs in the scenario's counter, prints `first`, then `later` at every other. */
function countingBody(world: SandboxWorld, first: string, later: string): string {
  const counter = (world.state['counter'] = join(rootOf(world), 'count'));
  writeFileSync(counter, '');
  return (
    `printf x >> '${counter}'\n` +
    `if [ "$(cat '${counter}')" = x ]; then printf '%s\\n' '${first}'; else printf '%s\\n' '${later}'; fi`
  );
}

/** The OAuth command that counts its runs: a script of the scenario's folder. */
const countingScript = (world: SandboxWorld, name: string, first: string, later: string): string =>
  shellScript(world, name, countingBody(world, first, later));

/** The API key command that counts its runs: the system shell, a binary, given the body with `-c`. */
const countingCommand = (world: SandboxWorld, first: string, later: string): string[] => [
  SHELL,
  '-c',
  countingBody(world, first, later),
];

/** A copy of `/usr/bin/printf`, a binary, at `folder/name`, of this account, with `mode`. */
function printfCopy(folder: string, name: string, mode: number): string {
  const program = join(folder, name);
  copyFileSync('/usr/bin/printf', program);
  chmodSync(program, mode);
  return program;
}

type Parsed = ReturnType<typeof ApiKeyCommandSchema.safeParse>;

When(
  'the committed example of the operator file of the API key command is parsed by its schema, as committed and with a digest in its sha256',
  function () {
    const example = JSON.parse(readFileSync(EXAMPLE, 'utf8')) as Record<string, unknown>;
    this.state['example'] = [
      ApiKeyCommandSchema.safeParse(example),
      ApiKeyCommandSchema.safeParse({ ...example, sha256: digestOf('/usr/bin/printf') }),
    ];
  },
);

Then('the example as committed is refused by its schema, on its sha256 alone', function () {
  const [committed] = stored<Parsed[]>(this, 'example');
  assert.equal(committed!.success, false);
  assert.deepEqual(
    committed!.error!.issues.map((issue) => issue.path),
    [['sha256']],
  );
});

Then('the example with a digest is accepted, with the argv {string}', function (argv: string) {
  const [, completed] = stored<Parsed[]>(this, 'example');
  assert.equal(completed!.success, true);
  assert.deepEqual(completed!.data?.argv, JSON.parse(argv));
});

Given('an operator file of the API key command holding {string}', function (json: string) {
  writeOperatorFile(this, json);
});

Given(
  'an operator file of the API key command running {string}, its program pinned',
  function (argv: string) {
    writeOperatorFile(this, pinned(JSON.parse(argv) as string[]));
  },
);

/** Changes one byte of `file`, its last, through a descriptor opened for writing: the write itself is the proof. */
function changeLastByte(file: string): void {
  const before = digestOf(file);
  const fd = openSync(file, 'r+');
  try {
    const last = statSync(file).size - 1;
    const byte = Buffer.alloc(1);
    readSync(fd, byte, 0, 1, last);
    byte[0] = byte[0]! ^ 0xff;
    writeSync(fd, byte, 0, 1, last);
  } finally {
    closeSync(fd);
  }
  assert.notEqual(digestOf(file), before, 'the bytes of the program did not change');
}

/** `<root>/pinned`, a folder of the scenario, and in it a copy of printf named `key-command`, with `mode`. */
function pinnedCopy(world: SandboxWorld, mode: number): string {
  const folder = join(rootOf(world), 'pinned');
  mkdirSync(folder, { recursive: true });
  return printfCopy(folder, 'key-command', mode);
}

const CHANGES: Record<string, (world: SandboxWorld) => void> = {
  'it is absent': (w) => rmSync(fileOf(w)),
  'its folder is absent': (w) => rmSync(authorityOf(w), { recursive: true }),
  'its folder is a symbolic link': (w) => {
    const real = join(rootOf(w), 'real-authority');
    renameSync(authorityOf(w), real);
    symlinkSync(real, join(rootOf(w), 'architect-os'));
  },
  'its folder is reached through a link': (w) => {
    const link = join(rootOf(w), 'through');
    symlinkSync(rootOf(w), link);
    w.state['apiKeyFile'] = join(link, 'architect-os', 'api-key-command.json');
  },
  'its folder is open to the group': (w) => chmodSync(authorityOf(w), 0o750),
  'it is a symbolic link to a private file': (w) => {
    const real = join(rootOf(w), 'real.json');
    renameSync(fileOf(w), real);
    symlinkSync(real, fileOf(w));
  },
  'it is readable by the group': (w) => chmodSync(fileOf(w), 0o640),
  'it is writable by the others': (w) => chmodSync(fileOf(w), 0o602),
  'it has a second hard link': (w) => linkSync(fileOf(w), join(rootOf(w), 'second.json')),
  'it is not JSON': (w) => writeFileSync(fileOf(w), 'not json, fake-key'),
  'its program is absent': (w) => writeOperatorFile(w, pinned([join(rootOf(w), 'absent'), 'fake-key'])),
  'its program is a folder': (w) => writeOperatorFile(w, pinned([rootOf(w), 'fake-key'])),
  'its program is a named pipe': (w) => {
    const pipe = join(rootOf(w), 'pipe');
    execFileSync('mkfifo', [pipe]);
    writeOperatorFile(w, pinned([pipe, 'fake-key']));
  },
  'its program cannot be read': (w) =>
    writeOperatorFile(w, pinned([printfCopy(rootOf(w), 'execute-only', 0o100), 'fake-key'])),
  'its program is a script of this account, pinned': (w) =>
    writeOperatorFile(w, pinned([shellScript(w, 'key-command', "printf '%s\\n' fake-key")])),
  'its program is a pinned copy, one byte of which is then changed': (w) => {
    const program = pinnedCopy(w, 0o700);
    writeOperatorFile(w, pinned([program, 'fake-key']));
    changeLastByte(program);
  },
  // The replay of the review: a copy that no mode bit lets anyone write (0555), a grant the mode does not show, a write.
  'its program is a pinned copy, then written through a write grant (an ACL on macOS, its mode elsewhere)': (
    w,
  ) => {
    const program = pinnedCopy(w, 0o555);
    writeOperatorFile(w, pinned([program, 'fake-key']));
    // Before the grant the write is refused (root apart, whom no mode stops): the grant alone is what lets it through.
    if (process.getuid!() !== 0) assert.throws(() => changeLastByte(program), /EACCES|EPERM/);
    if (process.platform === 'darwin') {
      execFileSync('/bin/chmod', ['+a', 'everyone allow write', program]);
      assert.equal(statSync(program).mode & 0o222, 0, 'the mode of the program shows a write grant');
    } else chmodSync(program, 0o757);
    changeLastByte(program);
  },
  'its program is a pinned copy, then replaced by another binary through its folder': (w) => {
    const program = pinnedCopy(w, 0o555);
    writeOperatorFile(w, pinned([program, 'fake-key']));
    copyFileSync('/usr/bin/true', `${program}.other`);
    renameSync(`${program}.other`, program);
  },
  'its program is a copy pinned to the digest of another binary': (w) =>
    writeOperatorFile(w, pinned([pinnedCopy(w, 0o700), 'fake-key'], digestOf('/usr/bin/true'))),
  'its program is a pinned copy open to all, in a folder open to all': (w) => {
    const program = pinnedCopy(w, 0o777);
    chmodSync(dirname(program), 0o777);
    w.state['program'] = program;
    writeOperatorFile(w, pinned([program, 'fake-key']));
  },
  'its program is a link to /usr/bin/printf': (w) => {
    const link = join(rootOf(w), 'printf');
    symlinkSync('/usr/bin/printf', link);
    writeOperatorFile(w, pinned([link, 'fake-key']));
  },
  'a folder above its program is a link to /usr/bin': (w) => {
    const link = join(rootOf(w), 'bin');
    symlinkSync('/usr/bin', link);
    writeOperatorFile(w, pinned([join(link, 'printf'), 'fake-key']));
  },
  // The three attacks of the review: a link of a closed folder that reaches /usr/bin/printf through a folder writable
  // by the others, which is neither on the given path nor on the real path.
  'its program is a link of a closed folder to a link of an open folder to /usr/bin/printf': (w) => {
    const hop = join(openFolder(w, 0o777), 'hop');
    symlinkSync('/usr/bin/printf', hop);
    const entry = join(closedFolder(w), 'entry');
    symlinkSync(hop, entry);
    writeOperatorFile(w, pinned([entry, 'fake-key']));
  },
  'its program is under a folder link of a closed folder to a folder link of an open folder to /usr/bin': (
    w,
  ) => {
    const hop = join(openFolder(w, 0o777), 'hop');
    symlinkSync('/usr/bin', hop);
    const entry = join(closedFolder(w), 'entry');
    symlinkSync(hop, entry);
    writeOperatorFile(w, pinned([join(entry, 'printf'), 'fake-key']));
  },
  'its program is a relative link of a closed folder to a link of an open folder to /usr/bin/printf': (w) => {
    symlinkSync('/usr/bin/printf', join(openFolder(w, 0o777), 'hop'));
    const entry = join(closedFolder(w), 'entry');
    symlinkSync('../open/hop', entry);
    writeOperatorFile(w, pinned([entry, 'fake-key']));
  },
};

/** `<root>/open`, a folder of the scenario with `mode`. */
function openFolder(world: SandboxWorld, mode: number): string {
  const folder = join(rootOf(world), 'open');
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, mode);
  return folder;
}

/** `<root>/closed`, a folder of the scenario that only its owner can write (0755). */
function closedFolder(world: SandboxWorld): string {
  const folder = join(rootOf(world), 'closed');
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o755);
  return folder;
}

/** A file of the scenario's root holding `bytes`, then extended with zero bytes to `size` when one is given. */
function fileOfBytes(world: SandboxWorld, bytes: Buffer, size?: number): string {
  const file = join(rootOf(world), 'key-command');
  writeFileSync(file, bytes, { mode: 0o700 });
  if (size !== undefined) {
    const fd = openSync(file, 'r+');
    try {
      ftruncateSync(fd, size);
    } finally {
      closeSync(fd);
    }
  }
  return file;
}

const PROGRAMS: Record<string, (world: SandboxWorld) => string> = {
  "a copy of /usr/bin/printf in the scenario's folder": (w) => printfCopy(rootOf(w), 'key-command', 0o700),
  'the shell of this host, by its real path': () => SHELL,
  'a file of no byte': (w) => fileOfBytes(w, Buffer.alloc(0)),
};

/** The program a row names: one of `PROGRAMS`, or a file of the bytes, of the text or of the size the row writes. */
function programOf(world: SandboxWorld, name: string): string {
  const named = PROGRAMS[name];
  if (named !== undefined) return named(world);
  const bytes = /^a file of the bytes ([0-9a-f]+)$/.exec(name);
  if (bytes !== null) return fileOfBytes(world, Buffer.from(bytes[1]!, 'hex'));
  const text = /^a file of the text "(.+)"$/.exec(name);
  if (text !== null) return fileOfBytes(world, Buffer.from(`${text[1]!}\n`));
  const sized = /^a file of (\d+) bytes that starts with the bytes ([0-9a-f]+)$/.exec(name);
  assert.ok(sized, `unknown program: ${name}`);
  return fileOfBytes(world, Buffer.from(sized[2]!, 'hex'), Number(sized[1]));
}

const verdictOf = (refusal: ReturnType<typeof programRefusal>): string =>
  refusal === undefined ? 'accepted' : `${refusal.code}: ${refusal.reason}`;

Given(/^the API key command runs the program (.+)$/, function (program: string) {
  this.state['program'] = programOf(this, program);
});

When('the program of the API key command is checked against the digest of its bytes', function () {
  const program = stored<string>(this, 'program');
  this.state['programCheck'] = verdictOf(programRefusal(program, digestOf(program)));
});

/** The open descriptors of this process, by the listing of `/dev/fd` (on Linux, a link to `/proc/self/fd`). */
const openDescriptors = (): number => readdirSync('/dev/fd').length;

When(
  'ten checks of the program of the API key command are made against the digest of its bytes, then ten against another digest',
  function () {
    const program = stored<string>(this, 'program');
    const digest = digestOf(program);
    const before = openDescriptors();
    const verdicts = new Set<string>();
    for (let check = 0; check < 10; check++) verdicts.add(verdictOf(programRefusal(program, digest)));
    const refusals = new Set<string>();
    for (let check = 0; check < 10; check++)
      refusals.add(programRefusal(program, NO_DIGEST)?.code ?? 'accepted');
    this.state['descriptors'] = [before, openDescriptors()];
    assert.deepEqual([...refusals], ['API_KEY_COMMAND_PIN_MISMATCH']);
    this.state['programCheck'] = [...verdicts].join(', ');
  },
);

/** The calls of `node:fs` a check is given, of which the one the row names throws as a failed system call does. */
const FAILING_IO: Record<string, () => ProgramIo> = {
  fstat: () => ({
    fstatSync: () => {
      throw new Error('EIO: fake i/o error, fstat');
    },
    readSync,
  }),
  'its first read': () => failingRead(1),
  'its second read': () => failingRead(2),
};

/** The real calls on a program that another process makes longer while it is read: its size is read before one byte. */
When(
  'the program of the API key command is checked against the digest of its bytes while it grows',
  function () {
    const program = stored<string>(this, 'program');
    const io: ProgramIo = {
      fstatSync: (fd) => ({ size: fstatSync(fd).size - 1, isFile: () => true }),
      readSync,
    };
    this.state['programCheck'] = verdictOf(programRefusal(program, digestOf(program), io));
  },
);

/** The real calls, whose read number `failing` throws; the reads before it are the real ones. */
function failingRead(failing: number): ProgramIo {
  let reads = 0;
  return {
    fstatSync,
    readSync: (fd, buffer, offset, length, position) => {
      reads += 1;
      if (reads === failing) throw new Error('EIO: fake i/o error, read');
      return readSync(fd, buffer, offset, length, position);
    },
  };
}

When(
  /^the program of the API key command is checked against the digest of its bytes while (.+) fails$/,
  function (call: string) {
    const io = FAILING_IO[call];
    assert.ok(io, `unknown call: ${call}`);
    const program = stored<string>(this, 'program');
    const digest = digestOf(program);
    const before = openDescriptors();
    this.state['programCheck'] = verdictOf(programRefusal(program, digest, io()));
    this.state['descriptors'] = [before, openDescriptors()];
  },
);

Then('the process holds as many open descriptors as before the checks', function () {
  const [before, after] = stored<[number, number]>(this, 'descriptors');
  assert.equal(after, before);
});

Then('the check of the program of the API key command gives {string}', function (verdict: string) {
  assert.equal(stored<string>(this, 'programCheck'), verdict);
});

Given(/^the operator file of the API key command is changed: (.+)$/, function (change: string) {
  const apply = CHANGES[change];
  assert.ok(apply, `unknown change: ${change}`);
  apply(this);
});

function readWith(world: SandboxWorld, uid?: number): void {
  try {
    world.state['operatorFile'] = { argv: readApiKeyCommand(fileOf(world), uid).argv };
  } catch (error) {
    world.state['operatorFile'] = { error };
  }
}

When('I read the operator file of the API key command', function () {
  readWith(this);
});

When('I read the operator file of the API key command as another account', function () {
  readWith(this, process.getuid!() + 1);
});

type Read = { argv: readonly string[] } | { error: unknown };

Then('the operator file of the API key command gives the argv {string}', function (argv: string) {
  assert.deepEqual(stored<Read>(this, 'operatorFile'), { argv: JSON.parse(argv) });
});

Then('reading the operator file of the API key command is refused with {string}', function (pattern: string) {
  const read = stored<Read>(this, 'operatorFile');
  assert.ok('error' in read, `the operator file was read: ${JSON.stringify(read)}`);
  messageMatches(pattern)(read.error);
});

Then(
  'the operator file of the API key command gives the argv of that copy and {string}',
  function (argument: string) {
    assert.deepEqual(stored<Read>(this, 'operatorFile'), {
      argv: [stored<string>(this, 'program'), argument],
    });
  },
);

Then('the refusal holds no SHA-256 digest', function () {
  const read = stored<Read>(this, 'operatorFile');
  assert.ok('error' in read);
  assert.doesNotMatch((read.error as Error).message, /[0-9a-f]{64}/i);
});

Then('the refusal does not contain {string}', function (text: string) {
  const read = stored<Read>(this, 'operatorFile');
  assert.ok('error' in read);
  assert.ok(!(read.error as Error).message.includes(text));
});

Then(
  'the API key command file is .config\\/architect-os\\/api-key-command.json under the real home of the account',
  function () {
    const expected = join(
      realpathSync(userInfo().homedir),
      '.config',
      'architect-os',
      'api-key-command.json',
    );
    const home = process.env['HOME'];
    process.env['HOME'] = rootOf(this);
    try {
      assert.equal(apiKeyCommandFile(), expected);
    } finally {
      if (home === undefined) delete process.env['HOME'];
      else process.env['HOME'] = home;
    }
  },
);

// The home srt is given: both production builders of runner options, under a HOME diverted to the scenario's folder,
// which `homedir()` would follow.

const PROFILES = ['builder', 'reviewer', 'checker', 'module', 'worker', 'codebase'] as const;

/** The profile `name` resolved with `home`, every other place and variable fixed. */
function profileWith(name: string, home: string): ResolvedProfile {
  return resolveProfile(loadTemplate(join(PKG, 'profiles'), name), {
    home,
    runtime: '/fixture/runtime',
    repo: '/fixture/repo',
    worktree: '/fixture/worktree',
    worktreeName: 'worktree',
    tmp: '/fixture/tmp',
    config: '/fixture/config',
    sandboxes: '/fixture/sandboxes',
    inputs: '/fixture/inputs',
    authProxyPort: '1',
    sessionToken: 'session',
    callbackPort: '2',
    brokerPort: '3',
    taskToken: 'task',
    graph: '/fixture/graph',
  });
}

function divertHome(world: SandboxWorld) {
  const home = process.env['HOME'];
  world.cleanups.push(() => {
    if (home === undefined) delete process.env['HOME'];
    else process.env['HOME'] = home;
  });
  process.env['HOME'] = rootOf(world);
}

Given("HOME is set to the scenario's folder", function () {
  divertHome(this);
});

Given('the admitted command uses a HOME distinct from the account home', function () {
  // The volume launcher already diverted HOME. Changing it again would invalidate
  // the admission that step:next must verify before reading retained evidence.
  if (process.env['HOME'] !== join(process.env['ARCHITECT_OS_RUN_DIR']!, 'home')) divertHome(this);
  assert.notEqual(process.env['HOME'], realpathSync.native(userInfo().homedir));
});

When('the options of the code tool and of a platform process are made', function () {
  const proc: CodeProcess = {
    env: { ARCHITECT_OS_RUNTIME_ROOT: '/fixture/runtime' },
    argv: ['node', 'code.ts'],
    execPath: process.execPath,
    cwd: () => rootOf(this),
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  };
  this.state['builtHomes'] = [
    srtOptions(proc, {}).home,
    processRunnerOptions(PKG, process.execPath, {}).home,
  ];
});

Then('the home of both is the real home of the account', function () {
  const home = realpathSync(userInfo().homedir);
  assert.notEqual(process.env['HOME'], home);
  assert.deepEqual(stored<string[]>(this, 'builtHomes'), [home, home]);
});

Then(
  'each of the six profiles denies the reading of the folder of the operator file and of the admission receipts',
  function () {
    const [built] = stored<string[]>(this, 'builtHomes');
    const authority = dirname(apiKeyCommandFile());
    assert.equal(dirname(stepAdmissionAuthority()), authority);
    for (const name of PROFILES)
      assert.ok(profileWith(name, built!).settings.filesystem.denyRead.includes(authority), name);
  },
);

Then(
  'the host paths of the specimen dependencies and the places of the step:next dependencies give the real home of the account',
  function () {
    const home = realpathSync(userInfo().homedir);
    assert.notEqual(process.env['HOME'], home);
    const proc = {
      env: { ARCHITECT_OS_RUNTIME_ROOT: '/fixture/runtime' },
      argv: ['node', 'tool'],
      execPath: process.execPath,
      cwd: () => rootOf(this),
      stdin: new PassThrough(),
      stdout: new Writable(),
      stderr: new Writable(),
    };
    assert.deepEqual(specimenDependencies(proc, PKG).hostPaths(), { root: '/fixture/runtime', home });
    assert.deepEqual(stepNextDependencies(proc).places, { root: '/fixture/runtime', home });
  },
);

Given('an API key command source whose operator file runs {string}', function (argv: string) {
  const file = writeOperatorFile(this, pinned(JSON.parse(argv) as string[]));
  this.state['source'] = apiKeyCommandCredential(() => file);
});

Given('an API key command source over an operator file that is absent', function () {
  const file = join(authorityOf(this), 'api-key-command.json');
  this.state['source'] = apiKeyCommandCredential(() => file);
});

Given(
  'an API key command source whose operator file runs a command that prints {string} at its first run and {string} afterwards',
  function (first: string, later: string) {
    writeOperatorFile(this, pinned(countingCommand(this, first, later)));
    this.state['source'] = apiKeyCommandCredential(() => fileOf(this));
  },
);

Then(
  'reading the credential again, saying {string} was just refused, is refused with {string}',
  async function (refused: string, pattern: string) {
    await assert.rejects(stored<CredentialSource>(this, 'source')(refused), messageMatches(pattern));
  },
);

/** The in-memory credential source: what a source must do, written without a command. */
function inMemorySource(world: SandboxWorld, first: string, later: string): CredentialSource {
  const counter = (world.state['counter'] = join(rootOf(world), 'count'));
  writeFileSync(counter, '');
  let kept: string | undefined;
  return async (refused) => {
    if (kept !== undefined && kept !== refused) return { accessToken: kept };
    kept = readFileSync(counter, 'utf8') === '' ? first : later;
    appendFileSync(counter, 'x');
    return { accessToken: kept };
  };
}

const ADAPTERS: Record<string, (world: SandboxWorld, first: string, later: string) => CredentialSource> = {
  'in-memory': inMemorySource,
  'OAuth command of the keychain': (world, first, later) => {
    const program = countingScript(
      world,
      'oauth-command',
      `{"claudeAiOauth":{"accessToken":"${first}"}}`,
      `{"claudeAiOauth":{"accessToken":"${later}"}}`,
    );
    return commandCredential([program]);
  },
  // The command counts its runs and leaves the login in the file, as Claude Code does when the keychain refuses it.
  'login file of Claude Code': (world, first, later) => {
    const file = join(rootOf(world), '.credentials.json');
    writeFileSync(file, '', { mode: 0o600 });
    const login = (token: string) => `{"claudeAiOauth":{"accessToken":"${token}"}}`;
    const body = countingBody(world, login(first), login(later));
    const program = shellScript(world, 'locked-keychain', `( ${body} ) > '${file}'; exit 44`);
    return hostCredential({}, [program], undefined, file).source;
  },
  'API key command of the operator file': (world, first, later) => {
    const file = writeOperatorFile(world, pinned(countingCommand(world, first, later)));
    return apiKeyCommandCredential(() => file);
  },
};

Given(
  'a credential source {string} that gives {string} at its first reading and {string} afterwards',
  function (adapter: string, first: string, later: string) {
    const make = ADAPTERS[adapter];
    assert.ok(make, `unknown adapter: ${adapter}`);
    this.state['source'] = make(this, first, later);
  },
);

Then('the billing of the host with env {string} is {string}', function (json: string, billing: string) {
  assert.equal(hostBilling(JSON.parse(json) as Record<string, string | undefined>), billing);
});

Then(
  'the billing of the host with env {string} is refused with {string}',
  function (json: string, reason: string) {
    assert.throws(() => hostBilling(JSON.parse(json) as Record<string, string | undefined>), {
      message: new RegExp(reason),
    });
  },
);

When('I select the host credential with env {string} and that operator file', function (json: string) {
  const file = fileOf(this);
  const selected = hostCredential(
    JSON.parse(json) as Record<string, string | undefined>,
    stored<string[]>(this, 'argv'),
    () => file,
  );
  this.state['scheme'] = selected.scheme;
  this.state['source'] = selected.source;
});

Then('the OAuth command of the keychain never ran', function () {
  assert.equal(existsSync(stored<string>(this, 'counter')), false, 'the OAuth command ran');
});

// A session through the real auth proxy, in api-key mode: the real dependencies of code.json, the real proxy over a fake
// upstream, and in place of srt a runner whose session posts one request through the proxy with its session token.

interface Upstream {
  readonly url: string;
  readonly seen: IncomingHttpHeaders[];
}

Given(
  'a fake Anthropic upstream that refuses its first request \\(401) and answers the next with a usage',
  async function () {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((req, res) => {
      seen.push(req.headers);
      req.resume();
      req.on('end', () => {
        const refused = seen.length === 1;
        res.writeHead(refused ? 401 : 200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify(
            refused
              ? { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }
              : { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 } },
          ),
        );
      });
    });
    server.listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    this.cleanups.push(() => new Promise<void>((done) => server.close(() => done())));
    this.state['upstream'] = {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      seen,
    } satisfies Upstream;
  },
);

Given(
  'a fake Anthropic upstream that refuses every request for credit \\(400), with its request-id',
  async function () {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((req, res) => {
      seen.push(req.headers);
      req.resume();
      req.on('end', () => {
        res.writeHead(400, {
          'content-type': 'application/json',
          'request-id': 'req_011CSHoEeqs5C35K2UUqR7Fy',
        });
        res.end(
          JSON.stringify({
            type: 'error',
            error: {
              type: 'invalid_request_error',
              message:
                'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.',
            },
            request_id: 'req_011CSHoEeqs5C35K2UUqR7Fy',
          }),
        );
      });
    });
    server.listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    this.cleanups.push(() => new Promise<void>((done) => server.close(() => done())));
    this.state['upstream'] = {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      seen,
    } satisfies Upstream;
  },
);

interface Host {
  readonly proc: CodeProcess;
  readonly runtimeRoot: string;
  output: { stdout: string; stderr: string };
  variables?: Readonly<Record<string, string>>;
  proxyStarted: boolean;
  status?: number;
  exit?: number;
}

function hostProcess(world: SandboxWorld, argv: readonly string[]): void {
  const file = writeOperatorFile(world, pinned(argv));
  world.state['apiKeyFile'] = file;
  const runtimeRoot = join(rootOf(world), 'runtime');
  mkdirSync(join(runtimeRoot, 'state'), { recursive: true, mode: 0o700 });
  chmodSync(runtimeRoot, 0o700);
  chmodSync(join(runtimeRoot, 'state'), 0o700);
  const output = { stdout: '', stderr: '' };
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdout.on('data', (chunk: Buffer) => void (output.stdout += chunk.toString()));
  stderr.on('data', (chunk: Buffer) => void (output.stderr += chunk.toString()));
  const proc: CodeProcess = {
    env: {
      INIT_CWD: rootOf(world),
      ARCHITECT_OS_CLAUDE_AUTH: 'api-key',
      ARCHITECT_OS_RUNTIME_ROOT: runtimeRoot,
    },
    argv: ['node', 'code.ts', '-p', 'x'],
    execPath: process.execPath,
    cwd: () => rootOf(world),
    stdin: new PassThrough(),
    stdout,
    stderr,
  };
  world.state['host'] = { proc, runtimeRoot, output, proxyStarted: false } satisfies Host;
}

Given(
  'a host process in api-key mode whose operator file runs a command that prints {string} at its first run and {string} afterwards',
  function (first: string, later: string) {
    hostProcess(this, countingCommand(this, first, later));
  },
);

Given('a host process in api-key mode whose operator file runs {string}', function (argv: string) {
  hostProcess(this, JSON.parse(argv) as string[]);
});

/**
 * One POST of the session through the proxy, with its session token, for `model`; resolves with the status of the
 * answer.
 */
function post(port: string, sessionToken: string, model: string): Promise<number> {
  return new Promise((done, fail) => {
    const body = JSON.stringify({ model, max_tokens: 1, messages: [] });
    const req = request(
      {
        host: '127.0.0.1',
        port: Number(port),
        path: '/v1/messages',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': sessionToken },
      },
      (res) => {
        res.resume();
        res.on('end', () => done(res.statusCode ?? 0));
      },
    );
    req.on('error', fail);
    req.end(body);
  });
}

/** The part of a session token a scenario names: `all` of it, or `the first half`, the 32 first of its 64 characters. */
function partOf(part: string, token: string): string {
  if (part === 'all') return token;
  assert.equal(part, 'the first half');
  return token.slice(0, token.length / 2);
}

/** The model the session asks for: a part of its own session token, when a scenario names one (`partOf`). */
function sessionDependencies(world: SandboxWorld, tokenPart?: string): CodeToolDependencies {
  const host = stored<Host>(world, 'host');
  const file = fileOf(world);
  const deps = processDependencies(
    host.proc,
    () => true,
    'code.json',
    PKG,
    () => file,
  );
  const upstream = world.state['upstream'] as Upstream | undefined;
  return {
    ...deps,
    startProxy: async (options) => {
      host.proxyStarted = true;
      return startAuthProxy({ ...options, upstream: upstream?.url ?? options.upstream });
    },
    runner: (variables) => {
      host.variables = variables;
      return {
        start: () => Promise.reject(new Error('the session of this scenario runs in its terminal')),
        runInTerminal: async () => {
          const token = variables['sessionToken']!;
          host.status = await post(
            variables['authProxyPort']!,
            token,
            tokenPart === undefined ? 'claude-test' : partOf(tokenPart, token),
          );
          return { code: 0, signal: null };
        },
      };
    },
  };
}

When(
  'the code tool runs one session of code.json over the real auth proxy, which posts one request through it',
  async function () {
    stored<Host>(this, 'host').exit = await runCodeTool(sessionDependencies(this));
  },
);

When(
  'the code tool runs one session of code.json over the real auth proxy, and its failure is reported',
  async function () {
    const host = stored<Host>(this, 'host');
    host.exit = await runCodeTool(sessionDependencies(this)).catch(failureReporter(host.proc.stderr));
  },
);

Then(
  'the session exits with {int}, and the proxy answered its request with {int}',
  function (code: number, status: number) {
    const host = stored<Host>(this, 'host');
    assert.deepEqual([host.exit, host.status], [code, status]);
  },
);

Then('the upstream received the keys {string} in x-api-key, and no authorization', function (keys: string) {
  const { seen } = stored<Upstream>(this, 'upstream');
  assert.deepEqual(
    seen.map((headers) => headers['x-api-key']),
    JSON.parse(keys),
  );
  for (const headers of seen) assert.equal(headers['authorization'], undefined);
});

Then(
  'the usage log holds the statuses {string} and neither {string} nor {string}',
  function (statuses: string, first: string, second: string) {
    const text = readFileSync(join(stored<Host>(this, 'host').runtimeRoot, 'state', 'usage.jsonl'), 'utf8');
    const records = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { status: number });
    assert.deepEqual(
      records.map((record) => record.status),
      JSON.parse(statuses),
    );
    for (const key of [first, second]) assert.ok(!text.includes(key), `the usage log holds ${key}`);
  },
);

Then(
  'neither {string} nor {string} is in the variables given to the sandbox, nor in the closed environment of the builder profile, whose ANTHROPIC_API_KEY is the session token',
  function (first: string, second: string) {
    const host = stored<Host>(this, 'host');
    const variables = host.variables!;
    const places = {
      home: '/fixture/home',
      runtime: host.runtimeRoot,
      repo: '/fixture/repo',
      worktree: '/fixture/worktree',
      worktreeName: 'worktree',
      tmp: '/fixture/tmp',
      config: '/fixture/config',
      sandboxes: '/fixture/sandboxes',
      inputs: '/fixture/inputs',
    };
    const profile = resolveProfile(loadTemplate(join(PKG, 'profiles'), 'builder'), {
      ...places,
      ...variables,
    });
    const env = closedEnv(profile, srtOptions(host.proc, variables).hostEnv);
    assert.equal(env['ANTHROPIC_API_KEY'], variables['sessionToken']);
    const seen = JSON.stringify([variables, env]);
    for (const key of [first, second]) assert.ok(!seen.includes(key), `the sandbox is given ${key}`);
  },
);

Then(
  'neither {string} nor {string} is on the stdout or the stderr of the code tool',
  function (first: string, second: string) {
    const { output } = stored<Host>(this, 'host');
    for (const key of [first, second]) {
      assert.ok(!output.stdout.includes(key), `stdout holds ${key}`);
      assert.ok(!output.stderr.includes(key), `stderr holds ${key}`);
    }
  },
);

Then('the code tool stderr is the line {string}', function (line: string) {
  assert.equal(stored<Host>(this, 'host').output.stderr, `${line}\n`);
});

Then('no auth proxy was started for the session', function () {
  assert.equal(stored<Host>(this, 'host').proxyStarted, false);
});

// The closed environment of a credential command. A step holds the variables of its row in `process.env` only while
// the command starts and runs, then puts back what was there: a linker variable naming an absent library would stop
// any other program this process starts.

/** Runs `run` on a host that holds `held` in its environment, then restores every name it changed. */
async function onHostHolding<T>(held: Readonly<Record<string, string>>, run: () => Promise<T>): Promise<T> {
  const before = Object.keys(held).map((name) => [name, process.env[name]] as const);
  for (const name of CREDENTIAL_COMMAND_ENVIRONMENT)
    if (!(name in held)) before.push([name, process.env[name]]);
  for (const name of CREDENTIAL_COMMAND_ENVIRONMENT) delete process.env[name];
  Object.assign(process.env, held);
  try {
    return await run();
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

Given('the closed list of the environment of a credential command is {string}', function (names: string) {
  assert.deepEqual(CREDENTIAL_COMMAND_ENVIRONMENT, JSON.parse(names));
});

When(
  'a credential command prints its environment and its directory, on a host that holds {string}',
  async function (held: string) {
    this.state['childReport'] = await onHostHolding(JSON.parse(held) as Record<string, string>, async () => ({
      environment: await credentialCommandOutput(['/usr/bin/env']),
      directory: await credentialCommandOutput(['/bin/pwd']),
    }));
  },
);

interface ChildReport {
  readonly environment: string;
  readonly directory: string;
}

Then('the credential command received exactly the environment {string}', function (received: string) {
  const lines = stored<ChildReport>(this, 'childReport').environment.split('\n').filter(Boolean);
  const environment = Object.fromEntries(
    lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
  assert.deepEqual(environment, JSON.parse(received));
});

Then('the credential command ran in the directory {string}', function (directory: string) {
  assert.equal(stored<ChildReport>(this, 'childReport').directory, `${directory}\n`);
});

When(
  'the OAuth command of the keychain reports which names it sees and its directory, on a host that holds {string}',
  async function (held: string) {
    const names = Object.keys(JSON.parse(held) as Record<string, string>);
    const script = join(rootOf(this), 'report.mjs');
    writeFileSync(
      script,
      `const seen = ${JSON.stringify(names)}.filter((name) => name in process.env);\n` +
        'const accessToken = JSON.stringify({ seen, directory: process.cwd() });\n' +
        'console.log(JSON.stringify({ claudeAiOauth: { accessToken } }));\n',
    );
    const source = commandCredential([process.execPath, script]);
    this.state['reported'] = await onHostHolding(JSON.parse(held) as Record<string, string>, () => source());
  },
);

Then('the reported access token is {string}', function (token: string) {
  assert.deepEqual(stored(this, 'reported'), { accessToken: token });
});

// The key command must be a pinned native binary; the
// scenario pins two system binaries by their real paths. macOS removes the `DYLD_` variables from what its own
// binaries receive, so for that one name the proof is the Node program of the OAuth scenario, through the same
// `credentialCommandOutput`; macOS also kills a copy of a system binary, so none is made.
When(
  'the API key command of the operator file prints each name in turn, then its directory, on a host that holds {string}',
  async function (heldText: string) {
    const held = JSON.parse(heldText) as Record<string, string>;
    const printenv = realpathSync.native('/usr/bin/printenv');
    const pwd = realpathSync.native('/bin/pwd');
    /** The key the command `argv` gives, or `null` when it exits with code 1, as printenv does on an absent name. */
    const keyOf = async (argv: readonly string[]): Promise<string | null> => {
      const file = writeOperatorFile(this, pinned(argv));
      try {
        return (await apiKeyCommandCredential(() => file)()).accessToken;
      } catch (error) {
        assert.match((error as Error).message, /^credential command exited with code 1$/);
        return null;
      }
    };
    this.state['keysRead'] = await onHostHolding(held, async () => {
      const keys: Record<string, string | null> = {};
      for (const name of Object.keys(held)) keys[name] = await keyOf([printenv, name]);
      keys['directory'] = await keyOf([pwd]);
      return keys;
    });
  },
);

Then('the keys read are {string}', function (keys: string) {
  assert.deepEqual(stored(this, 'keysRead'), JSON.parse(keys));
});

Given(
  'a fake Anthropic upstream that answers 404 naming the model it received, with its request-id',
  async function () {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((req, res) => {
      seen.push(req.headers);
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const model = String((JSON.parse(body) as { model?: unknown }).model);
        res.writeHead(404, { 'content-type': 'application/json', 'request-id': 'req_model' });
        res.end(
          JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: `model: ${model}` } }),
        );
      });
    });
    server.listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    this.cleanups.push(() => new Promise<void>((done) => server.close(() => done())));
    this.state['upstream'] = {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      seen,
    } satisfies Upstream;
  },
);

When(
  'the code tool runs one session of code.json over the real auth proxy, which posts one request naming {string} of its session token as the model',
  async function (part: string) {
    stored<Host>(this, 'host').exit = await runCodeTool(sessionDependencies(this, part));
  },
);

Then(
  '{string} of the session token is neither in the usage log nor on the stdout or the stderr of the code tool',
  function (part: string) {
    const host = stored<Host>(this, 'host');
    const token = partOf(part, host.variables!['sessionToken']!);
    assert.ok(token.length >= 32, 'the part names at least 32 characters of the token');
    const log = readFileSync(join(host.runtimeRoot, 'state', 'usage.jsonl'), 'utf8');
    assert.ok(log !== '' && !log.includes(token), 'the usage log holds the session token');
    assert.ok(
      !host.output.stdout.includes(token) && !host.output.stderr.includes(token),
      'an output holds it',
    );
  },
);
