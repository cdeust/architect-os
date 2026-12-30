import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { ForkForge, Operator } from '../../src/domain/fork-ports.js';
import type { PullRequestResult } from '../../src/domain/ports.js';
import { GhForge } from '../../src/infrastructure/gh-forge.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryOperator } from '../../src/infrastructure/in-memory-operator.js';
import { isTerminal, TerminalOperator } from '../../src/infrastructure/terminal-operator.js';
import { hostOf, temporaryDirectory } from './fixtures.js';
import { Given, REPOSITORY, Then, When, type DeliverWorld } from './support.js';

// The forge of a destination whose pull request comes from a fork, and the operator who confirms it: the real adapters
// (the client is scripted, tools/deliver/fixtures/fake-gh.mjs) and their in-memory doubles.

const HEAD = 'operator/project';
const COMMIT = 'c'.repeat(40);
const TEXT = { title: 'Fix @the parser', body: 'fixes #12' };

interface Answer {
  exit?: number;
  stdout?: string;
  then?: Record<string, Answer>;
}

interface ForgeScene {
  forge: ForkForge;
  memory: InMemoryForge;
  /** The answers of the scripted client; written before each question. */
  answers: Record<string, Answer>;
  file: string;
  destination: string;
  /** The pull request as GitHub keeps it once it is opened. */
  pull: Record<string, unknown>;
  /** What the client answers when it is read back, when it is not that pull request. */
  readBack?: Answer;
  result?: PullRequestResult;
}

const scene = (world: DeliverWorld): ForgeScene => world.state['fork-forge'] as ForgeScene;

function start(world: DeliverWorld, adapter: string, destination: string): ForgeScene {
  const file = join(temporaryDirectory(world), 'answers.json');
  const memory = new InMemoryForge(new Journal(), destination);
  const client = [`${REPOSITORY}tools/deliver/fixtures/fake-gh.mjs`, file];
  const gh = new GhForge(destination, process.execPath, client, process.cwd(), hostOf(world), HEAD);
  const made: ForgeScene = {
    forge: adapter === 'gh' ? gh : memory,
    memory,
    answers: {},
    file,
    destination,
    pull: {},
  };
  world.state['fork-forge'] = made;
  return made;
}

const write = ({ file, answers }: ForgeScene): void => writeFileSync(file, JSON.stringify(answers));

Given(
  'the {word} forge of {string} knows the fork {string} of {string}, where the account may push',
  function (adapter: string, destination: string, name: string, parent: string) {
    const s = start(this, adapter, destination);
    s.memory.facts = { name, forkOf: [parent], push: true };
    const answer = { full_name: name, parent: { full_name: parent }, permissions: { push: true } };
    s.answers[`repos/${HEAD}`] = { stdout: JSON.stringify(answer) };
    write(s);
  },
);

Then(
  'the forge says the head repository is {string}, a fork of {string}, where it may push',
  function (name: string, parent: string) {
    assert.deepEqual(scene(this).forge.headRepository(), { name, forkOf: [parent], push: true });
  },
);

Given(
  'the {word} forge of {string} cannot read the head repository',
  function (adapter: string, destination: string) {
    const s = start(this, adapter, destination);
    s.answers[`repos/${HEAD}`] = { exit: 1, stdout: '{"message":"Not Found","status":"404"}' };
    write(s);
  },
);

Then('the forge says nothing of the head repository', function () {
  assert.equal(scene(this).forge.headRepository(), undefined);
});

Given(
  /^the gh forge of "([^"]*)" answers for the head repository '(.*)'$/,
  function (this: DeliverWorld, destination: string, stdout: string) {
    const s = start(this, 'gh', destination);
    s.answers[`repos/${HEAD}`] = { stdout };
    write(s);
  },
);

Then(/^the forge says '(.*)' of the head repository$/, function (this: DeliverWorld, facts: string) {
  assert.deepEqual(scene(this).forge.headRepository(), JSON.parse(facts));
});

Then('the question about the head repository throws {string}', function (message: string) {
  assert.throws(() => scene(this).forge.headRepository(), { message });
});

// The pull request.

Given(
  'the {word} forge of {string} sees the branch {string} of {string} at the published commit',
  function (adapter: string, destination: string, branch: string, head: string) {
    const s = start(this, adapter, destination);
    s.memory.remote.set(branch, COMMIT);
    s.memory.acting = 'operator';
    s.answers[`repos/${head}/git/matching-refs/heads/${branch}`] = {
      stdout: JSON.stringify([{ ref: `refs/heads/${branch}`, object: { sha: COMMIT } }]),
    };
    s.pull = {
      number: 1,
      html_url: `https://github.com/${destination}/pull/1`,
      state: 'open',
      title: TEXT.title,
      body: TEXT.body,
      draft: false,
      head: { ref: branch, sha: COMMIT, repo: { full_name: head } },
      base: { ref: 'main' },
      user: { login: 'operator' },
    };
  },
);

Given(
  /^the pull request of the forge has '(.*)' as its "([^"]*)"$/,
  function (this: DeliverWorld, value: string, field: string) {
    const path = field.split('.');
    const last = path.pop()!;
    const holder = path.reduce((at, name) => at[name] as Record<string, unknown>, scene(this).pull);
    holder[last] = JSON.parse(value);
  },
);

Given(
  /^the client of the forge answers (.*) with exit code (\d) for the pull request it opened$/,
  function (this: DeliverWorld, stdout: string, exit: string) {
    scene(this).readBack = { stdout, exit: Number(exit) };
  },
);

/** Asks for the pull request; the forge then gives it by its number and in its list. */
function ask(world: DeliverWorld): PullRequestResult {
  const s = scene(world);
  const pulls = `repos/${s.destination}/pulls`;
  const kept = JSON.stringify(s.pull);
  if (!existsSync(s.file)) {
    s.answers[`--paginate --slurp ${pulls}`] = { stdout: '[[]]' };
    s.answers[`--method POST ${pulls}`] = {
      stdout: kept,
      then: {
        [`${pulls}/1`]: s.readBack ?? { stdout: kept },
        [`--paginate --slurp ${pulls}`]: { stdout: `[[${kept}]]` },
      },
    };
    write(s);
  }
  return s.forge.openPullRequest({ head: 'deliver/step', base: 'main', hash: COMMIT, ...TEXT });
}

When('the pull request from the fork is asked', function () {
  scene(this).result = ask(this);
});

Then('the request of the pull request from the fork throws {string}', function (message: string) {
  assert.throws(() => ask(this), { message });
});

Then(
  /^the pull request from the fork is number 1 of "([^"]*)", (created|found)$/,
  function (this: DeliverWorld, destination: string, how: string) {
    assert.deepEqual(scene(this).result, {
      ok: true,
      number: 1,
      url: `https://github.com/${destination}/pull/1`,
      created: how === 'created',
      author: 'operator',
    });
  },
);

Then('the pull request from the fork is refused as {string}', function (reason: string) {
  assert.deepEqual(scene(this).result, { ok: false, reason });
});

Then('the client received these calls, in order:', function (expected: string) {
  const calls = readFileSync(`${scene(this).file}.argv`, 'utf8')
    .trim()
    .split('\n');
  assert.deepEqual(
    calls.map((line) => (JSON.parse(line) as string[]).slice(1).join(' ')),
    expected.split('\n'),
  );
});

// The operator.

const PAGE = 'the page\nof two lines';

Given(
  /^the (in-memory|terminal) operator who types (?:"([^"]*)"|nothing)$/,
  function (this: DeliverWorld, adapter: string, typed: string | undefined) {
    const shown: string[] = [];
    this.state['shown'] = shown;
    const stdin = new PassThrough();
    stdin.end(typed === undefined ? '' : `${typed}\n`);
    const memory = new InMemoryOperator(new Journal());
    memory.agrees = typed === 'publish';
    this.state['operator'] =
      adapter === 'terminal'
        ? new TerminalOperator({ stdin, stderr: { write: (text) => shown.push(text) } })
        : memory;
  },
);

Then(
  /^the operator, shown a page, confirms: (yes|no)$/,
  async function (this: DeliverWorld, confirmed: string) {
    assert.equal(await (this.state['operator'] as Operator).confirms(PAGE), confirmed === 'yes');
  },
);

Then('the terminal showed the page, then {string}', function (prompt: string) {
  assert.deepEqual(this.state['shown'], [`${PAGE}\n${prompt}`]);
});

Then(
  /^an input that is a (terminal|pipe) and an output that is a (terminal|pipe) are a terminal: (yes|no)$/,
  function (this: DeliverWorld, input: string, output: string, terminal: string) {
    // Node leaves `isTTY` undefined on a stream that is no terminal.
    const stdin = Object.assign(new PassThrough(), input === 'terminal' ? { isTTY: true } : {});
    const stderr = { write: () => undefined, ...(output === 'terminal' ? { isTTY: true } : {}) };
    assert.equal(isTerminal({ stdin, stderr }), terminal === 'yes');
  },
);
