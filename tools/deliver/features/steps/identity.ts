import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applicationAccount, remoteIsHttps } from '../../src/domain/requirements.js';
import { forgeToken, GitRepository } from '../../src/infrastructure/git-repository.js';
import { runToEnd, runToFile } from '../../src/infrastructure/host-process.js';
import { committedNames, temporaryDirectory } from './fixtures.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

// The identity of a delivery (identity.feature): the two rules of the domain, the token the host gives, what the git of
// the delivery receives under an application, and what a real git then sends.

Then(
  'the push addresses {string} are the https address of {string} alone: {word}',
  function (addresses: string, repository: string, expected: string) {
    const list = addresses === '' ? [] : addresses.split(', ');
    assert.equal(remoteIsHttps(list, repository), expected === 'yes');
  },
);

Then('the account of the application {string} is {string}', function (app: string, account: string) {
  assert.equal(applicationAccount(app), account);
});

const hostSets = (world: DeliverWorld): Record<string, string> =>
  world.state['hostSets'] as Record<string, string>;

Then('the token of the forge the host gives is {string}', function (expected: string) {
  const token = forgeToken({ names: committedNames(), env: hostSets(this) });
  assert.equal(token, expected === 'none' ? undefined : expected);
});

// A fake git, the program of the adapter, that records what it received: the configuration its environment gives it
// (git-config(1), `GIT_CONFIG_COUNT`), one `key=value` per line and an empty line after each call, and its arguments.
// A node script started through its own shebang: the step starts no process.
const RECORDING_GIT = `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const count = Number(process.env.GIT_CONFIG_COUNT ?? 0);
const lines = [];
for (let index = 0; index < count; index++)
  lines.push(process.env['GIT_CONFIG_KEY_' + index] + '=' + process.env['GIT_CONFIG_VALUE_' + index]);
appendFileSync(__filename + '.configuration', lines.join('\\n') + '\\n\\n');
appendFileSync(__filename + '.arguments', JSON.stringify(process.argv.slice(2)) + '\\n');
`;

interface Recording {
  repository: GitRepository;
  script: string;
}

const recording = (world: DeliverWorld): Recording => world.state['portRepository'] as Recording;

Given(
  'a delivery repository over a git that records its environment and its arguments, with the token of the host for {string}',
  function (address: string) {
    const directory = temporaryDirectory(this);
    const script = join(directory, 'git');
    writeFileSync(script, RECORDING_GIT);
    chmodSync(script, 0o755);
    const host = { names: committedNames(), env: hostSets(this) };
    const token = forgeToken(host);
    assert.ok(token !== undefined);
    this.state['portRepository'] = {
      repository: new GitRepository(directory, 'origin', script, host, { token, address }),
      script,
    } satisfies Recording;
  },
);

Then('every call of the git of the delivery received the configuration:', function (expected: string) {
  const calls = readFileSync(`${recording(this).script}.configuration`, 'utf8')
    .split('\n\n')
    .slice(0, -1);
  assert.ok(calls.length > 0);
  for (const call of calls) assert.equal(call, expected);
});

Then(
  'no argument of the git of the delivery holds {string} nor {string}',
  function (token: string, encoded: string) {
    const calls = readFileSync(`${recording(this).script}.arguments`, 'utf8');
    assert.ok(calls.length > 0);
    assert.ok(!calls.includes(token) && !calls.includes(encoded), calls);
  },
);

// A real git against a local http server, which records every `Authorization` header of the first request it
// receives, answers with one status and ends. The server is another process: the adapter runs git to its end before it returns.
const SERVER = `
const { createServer } = require('node:http');
const { renameSync, writeFileSync } = require('node:fs');
const [port, received, status] = process.argv.slice(2);
const server = createServer((request, response) => {
  const raw = request.rawHeaders;
  writeFileSync(received, JSON.stringify(raw.filter((_, at) => at % 2 === 1 && raw[at - 1].toLowerCase() === 'authorization')));
  response.writeHead(Number(status));
  response.end(() => process.exit(0));
});
server.listen(0, '127.0.0.1', () => {
  // The parent uses the file's existence as the readiness signal. Publish only the complete port.
  const pending = port + '.pending';
  writeFileSync(pending, String(server.address().port), { flag: 'wx' });
  renameSync(pending, port);
});
setTimeout(() => process.exit(1), 20000);
`;

interface Wire {
  home: string;
  received: string;
  ended: Promise<number>;
  repository: GitRepository;
}

const wire = (world: DeliverWorld): Wire => world.state['identityWire'] as Wire;
const HOST_HEADERS = ['Authorization: Basic aG9zdC1ldmVyeQ==', 'Authorization: Basic aG9zdC1yZXBvc2l0b3J5'];

Given(
  'a host whose git configuration holds a credential helper, a header for every address and a header for the address of the repository',
  function () {
    // Written once the port of the server is known: the header of the repository names its address.
    this.state['identityHome'] = temporaryDirectory(this);
  },
);

async function realRepository(world: DeliverWorld, token: string | undefined, status = 404): Promise<void> {
  const home = world.state['identityHome'] as string;
  const directory = temporaryDirectory(world);
  const [script, port, received, work] = ['server.cjs', 'port', 'received', 'work'].map((name) =>
    join(directory, name),
  ) as [string, string, string, string];
  writeFileSync(script, SERVER);
  const environment = { PATH: process.env['PATH'] ?? '' };
  const ended = runToFile(
    process.execPath,
    [script, port, received, String(status)],
    directory,
    `${script}.log`,
    environment,
  );
  for (let waited = 0; !existsSync(port) && waited < 200; waited++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const boundPort = readFileSync(port, 'utf8');
  assert.match(boundPort, /^[1-9][0-9]*$/);
  const address = `http://127.0.0.1:${boundPort}/owner/name`;
  writeFileSync(
    join(home, '.gitconfig'),
    [
      '[credential]',
      '\thelper = "!f() { echo username=operator; echo password=stored; }; f"',
      '[http]',
      `\textraHeader = "${HOST_HEADERS[0]}"`,
      `[http "${address}.git"]`,
      `\textraHeader = "${HOST_HEADERS[1]}"`,
      '',
    ].join('\n'),
  );
  mkdirSync(work);
  const git = (...args: string[]): void => {
    assert.equal(runToEnd('git', args, work, { ...environment, HOME: home })?.status, 0);
  };
  git('init', '--quiet');
  git('remote', 'add', 'origin', `${address}.git`);
  const host = { names: committedNames(), env: { ...environment, HOME: home } };
  world.state['identityWire'] = {
    home,
    received,
    ended,
    repository: new GitRepository(
      work,
      'origin',
      'git',
      host,
      token === undefined ? undefined : { token, address },
    ),
  } satisfies Wire;
}

Given(
  'a real delivery repository whose remote is a local http server, with the token {string} for its address',
  async function (token: string) {
    await realRepository(this, token);
  },
);

Given('a real delivery repository whose remote is a local http server, without a token', async function () {
  await realRepository(this, undefined);
});

Given(
  'a real delivery repository whose remote is a local http server that answers {int}',
  async function (status: number) {
    await realRepository(this, undefined, status);
  },
);

Then('the fetch of the real delivery repository is {string}', async function (answer: string) {
  assert.equal(wire(this).repository.fetch(), answer);
  assert.equal(await wire(this).ended, 0);
});

When('the real delivery repository fetches from that server', async function () {
  // The server answers 404: the fetch fails, after git sent what the scenario reads.
  assert.throws(() => wire(this).repository.fetch(), { message: 'git fetch exited with code 128' });
  assert.equal(await wire(this).ended, 0);
});

const authorizations = (world: DeliverWorld): string[] =>
  JSON.parse(readFileSync(wire(world).received, 'utf8')) as string[];

Then(
  'the server received exactly one authorization, the token {string} as the password of {string}',
  function (token: string, user: string) {
    assert.deepEqual(authorizations(this), [`Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`]);
  },
);

Then('the server received the two authorizations the host configured', function () {
  assert.deepEqual(
    authorizations(this),
    HOST_HEADERS.map((header) => header.slice('Authorization: '.length)),
  );
});
