import assert from 'node:assert/strict';
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { commandCredential, startAuthProxy, type CredentialSource } from '../../src/auth-proxy.js';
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
  hostCredential,
  programRefusal,
  readApiKeyCommand,
} from '../../src/host-credential.js';
import { processRunnerOptions } from '../../src/process-options.js';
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

When(
  'the committed example of the operator file of the API key command is parsed by its schema',
  function () {
    this.state['example'] = ApiKeyCommandSchema.safeParse(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
  },
);

Then('the example is accepted, with the argv {string}', function (argv: string) {
  const parsed = stored<ReturnType<typeof ApiKeyCommandSchema.safeParse>>(this, 'example');
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data?.argv, JSON.parse(argv));
});

Given('an operator file of the API key command holding {string}', function (json: string) {
  writeOperatorFile(this, json);
});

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
  'its program is absent': (w) =>
    writeOperatorFile(w, JSON.stringify({ argv: [join(rootOf(w), 'absent'), 'fake-key'] })),
  'its program is a folder': (w) => writeOperatorFile(w, JSON.stringify({ argv: [rootOf(w), 'fake-key'] })),
  'its program is writable by the group': (w) =>
    writeOperatorFile(
      w,
      JSON.stringify({ argv: [printfCopy(rootOf(w), 'group-writable', 0o770), 'fake-key'] }),
    ),
  'its program is writable by the others': (w) =>
    writeOperatorFile(
      w,
      JSON.stringify({ argv: [printfCopy(rootOf(w), 'other-writable', 0o702), 'fake-key'] }),
    ),
  'its program cannot be read': (w) =>
    writeOperatorFile(
      w,
      JSON.stringify({ argv: [printfCopy(rootOf(w), 'execute-only', 0o100), 'fake-key'] }),
    ),
  'its program is a script of this account': (w) =>
    writeOperatorFile(
      w,
      JSON.stringify({ argv: [shellScript(w, 'key-command', "printf '%s\\n' fake-key")] }),
    ),
  'its program is in a folder writable by the group': (w) =>
    writeOperatorFile(w, JSON.stringify({ argv: [copyInFolder(w, 0o770), 'fake-key'] })),
  'its program is in a folder writable by the others': (w) =>
    writeOperatorFile(w, JSON.stringify({ argv: [copyInFolder(w, 0o707), 'fake-key'] })),
  'its program is in a sticky folder open to all': (w) =>
    writeOperatorFile(w, JSON.stringify({ argv: [copyInFolder(w, 0o1777), 'fake-key'] })),
  'its program is two folders below a folder writable by the others': (w) => {
    const open = openFolder(w, 0o700);
    const below = join(open, 'a', 'b');
    mkdirSync(below, { recursive: true, mode: 0o700 });
    const program = printfCopy(below, 'key-command', 0o700);
    chmodSync(open, 0o707);
    writeOperatorFile(w, JSON.stringify({ argv: [program, 'fake-key'] }));
  },
  'its program is a link to /usr/bin/printf': (w) => {
    const link = join(rootOf(w), 'printf');
    symlinkSync('/usr/bin/printf', link);
    writeOperatorFile(w, JSON.stringify({ argv: [link, 'fake-key'] }));
  },
  'a folder above its program is a link to /usr/bin': (w) => {
    const link = join(rootOf(w), 'bin');
    symlinkSync('/usr/bin', link);
    writeOperatorFile(w, JSON.stringify({ argv: [join(link, 'printf'), 'fake-key'] }));
  },
  // The three attacks of the review: a link of a closed folder that reaches /usr/bin/printf through a folder writable
  // by the others, which is neither on the given path nor on the real path.
  'its program is a link of a closed folder to a link of an open folder to /usr/bin/printf': (w) => {
    const hop = join(openFolder(w, 0o777), 'hop');
    symlinkSync('/usr/bin/printf', hop);
    const entry = join(closedFolder(w), 'entry');
    symlinkSync(hop, entry);
    writeOperatorFile(w, JSON.stringify({ argv: [entry, 'fake-key'] }));
  },
  'its program is under a folder link of a closed folder to a folder link of an open folder to /usr/bin': (
    w,
  ) => {
    const hop = join(openFolder(w, 0o777), 'hop');
    symlinkSync('/usr/bin', hop);
    const entry = join(closedFolder(w), 'entry');
    symlinkSync(hop, entry);
    writeOperatorFile(w, JSON.stringify({ argv: [join(entry, 'printf'), 'fake-key'] }));
  },
  'its program is a relative link of a closed folder to a link of an open folder to /usr/bin/printf': (w) => {
    symlinkSync('/usr/bin/printf', join(openFolder(w, 0o777), 'hop'));
    const entry = join(closedFolder(w), 'entry');
    symlinkSync('../open/hop', entry);
    writeOperatorFile(w, JSON.stringify({ argv: [entry, 'fake-key'] }));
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

/** A copy of `/usr/bin/printf`, 0700, in `<root>/open`, whose mode is then `mode`. */
function copyInFolder(world: SandboxWorld, mode: number): string {
  const folder = openFolder(world, 0o700);
  const program = printfCopy(folder, 'key-command', 0o700);
  chmodSync(folder, mode);
  return program;
}

const PROGRAMS: Record<string, (world: SandboxWorld) => string> = {
  "a copy of /usr/bin/printf in the scenario's folder": (w) => printfCopy(rootOf(w), 'key-command', 0o700),
  '/usr/bin/printf': () => '/usr/bin/printf',
  "a link of the scenario's folder to /usr/bin/printf": (w) => {
    const link = join(rootOf(w), 'printf');
    symlinkSync('/usr/bin/printf', link);
    return link;
  },
};

const ACCOUNTS: Record<string, () => number> = {
  'this account': () => process.getuid!(),
  'another account': () => process.getuid!() + 1,
  root: () => 0,
};

Given(/^the API key command runs the program (.+)$/, function (program: string) {
  const make = PROGRAMS[program];
  assert.ok(make, `unknown program: ${program}`);
  this.state['program'] = make(this);
});

When(/^the program of the API key command is checked for (.+)$/, function (account: string) {
  const uid = ACCOUNTS[account];
  assert.ok(uid, `unknown account: ${account}`);
  const refusal = programRefusal(stored<string>(this, 'program'), uid());
  this.state['programCheck'] = refusal === undefined ? 'accepted' : `${refusal.code}: ${refusal.reason}`;
});

/** The open descriptors of this process, by the listing of `/dev/fd` (on Linux, a link to `/proc/self/fd`). */
const openDescriptors = (): number => readdirSync('/dev/fd').length;

When('ten checks of the program of the API key command are made for this account', function () {
  const before = openDescriptors();
  let verdict: ReturnType<typeof programRefusal>;
  for (let check = 0; check < 10; check++)
    verdict = programRefusal(stored<string>(this, 'program'), process.getuid!());
  this.state['descriptors'] = [before, openDescriptors()];
  this.state['programCheck'] = verdict === undefined ? 'accepted' : `${verdict.code}: ${verdict.reason}`;
});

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

const PROFILES = ['builder', 'reviewer', 'checker', 'module', 'worker'] as const;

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
  });
}

Given("HOME is set to the scenario's folder", function () {
  const home = process.env['HOME'];
  this.cleanups.push(() => {
    if (home === undefined) delete process.env['HOME'];
    else process.env['HOME'] = home;
  });
  process.env['HOME'] = rootOf(this);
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
  'each of the five profiles denies the reading of the folder of the operator file and of the admission receipts',
  function () {
    const [built] = stored<string[]>(this, 'builtHomes');
    const authority = dirname(apiKeyCommandFile());
    assert.equal(dirname(stepAdmissionAuthority()), authority);
    for (const name of PROFILES)
      assert.ok(profileWith(name, built!).settings.filesystem.denyRead.includes(authority), name);
  },
);

Given('an API key command source whose operator file runs {string}', function (argv: string) {
  const file = writeOperatorFile(this, JSON.stringify({ argv: JSON.parse(argv) as string[] }));
  this.state['source'] = apiKeyCommandCredential(() => file);
});

Given('an API key command source over an operator file that is absent', function () {
  const file = join(authorityOf(this), 'api-key-command.json');
  this.state['source'] = apiKeyCommandCredential(() => file);
});

Given(
  'an API key command source whose operator file runs a command that prints {string} at its first run and {string} afterwards',
  function (first: string, later: string) {
    writeOperatorFile(this, JSON.stringify({ argv: countingCommand(this, first, later) }));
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
  'API key command of the operator file': (world, first, later) => {
    const file = writeOperatorFile(world, JSON.stringify({ argv: countingCommand(world, first, later) }));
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
  const file = writeOperatorFile(world, JSON.stringify({ argv }));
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

/** One POST of the session through the proxy, with its session token; resolves with the status of the answer. */
function post(port: string, sessionToken: string): Promise<number> {
  return new Promise((done, fail) => {
    const body = JSON.stringify({ model: 'claude-test', max_tokens: 1, messages: [] });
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

function sessionDependencies(world: SandboxWorld): CodeToolDependencies {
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
          host.status = await post(variables['authProxyPort']!, variables['sessionToken']!);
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
