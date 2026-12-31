import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  runCommand as runProcess,
  runUpstream,
  upstreamDependencies,
  type UpstreamDependencies,
} from '../../src/main.js';
import { parseUpstreamArguments } from '../../src/infrastructure/upstream-arguments.js';
import { temporaryDirectory } from './fixtures.js';
import { Given, REPOSITORY, Then, When, type DeliverWorld } from './support.js';
import { real, startHistory, UPSTREAM_BRANCH, type GitHistory } from './upstream-history.js';

// The two commands of upstream-branch.yml as wholes (features/upstream-command.feature).

const TARGET = 'operator/project';
const MAINTAINER = 'maintainer/project';
const INTENT = 'steps/_review/step/intent.md';
const DESCRIPTION = '.aos/target.json';
/** The shape of no credential. */
export const TOKEN = 'offline-token-of-the-scenario';
const address = (repository: string): string => `https://github.com/${repository}`;

export interface Scene {
  readonly root: string;
  readonly gitProgram: string;
  readonly answers: string;
  /** What the description of the target says at the commit before the merge; undefined when there is none. */
  description: Record<string, unknown> | undefined;
  /** What the merge of the Build changes besides the source. */
  readonly merged: Record<string, string | undefined>;
  /** What the maintainer and the target share, besides the source. */
  readonly shared: Record<string, string>;
  /** What the maintainer changed since. */
  readonly moved: Record<string, string>;
  /** How the description is written. */
  encoding: 'utf8' | 'latin1';
  checkPasses: boolean;
  /** Where the worktree was when a check was played. */
  readonly played: string[];
  built: boolean;
  /** `<base>` and `<commit>`, once the job of the checks gave them. */
  tested: Record<string, string>;
  code?: number;
  stdout: string;
  stderr: string;
  outputs: string;
  summary: string;
}

export const scene = (world: DeliverWorld): Scene => world.state['upstreamCommand'] as Scene;

/**
 * A git that finds the two repositories behind their addresses, and notes each question to a remote with the
 * configuration it was given in its environment.
 */
function offlineGit(root: string, { remote, maintainer }: GitHistory): string {
  const program = join(root, 'git-offline');
  const behind = [
    [maintainer, MAINTAINER],
    [remote, TARGET],
  ].map(([path, repository]) => `-c "url.${path}.insteadOf=${address(repository!)}"`);
  const script = `#!/bin/sh
printf '%s\\n' "$PATH" >> '${program}.paths'
for arg in "$@"; do
  case "$arg" in fetch|push)
    printf '%s\\n' "$*" >> '${program}.calls'
    env | grep '^GIT_CONFIG_[KV]' | sed "s/^/$arg /" >> '${program}.configuration'
    exec git ${behind.join(' ')} "$@" ;;
  esac
done
exec git "$@"
`;
  writeFileSync(program, script, { mode: 0o755 });
  return program;
}

const noted = (s: Scene, what: 'calls' | 'configuration' | 'paths'): string => {
  const file = `${s.gitProgram}.${what}`;
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};

const describedTarget = (): Record<string, unknown> => ({
  description: 'A fork of a repository the operator does not own.',
  repository: TARGET,
  operators: [1],
  remote: 'target',
  destination: 'aos',
  workPrefix: 'deliver/',
  pullRequestTitle: 'Step ${name}',
  trialPrefix: 'trial-',
  requires: {
    step: { outcome: 'passed', checks: [{ name: 'test', command: ['make', 'test'], limitSeconds: 60 }] },
    gate: 'none',
    ci: 'none',
  },
  appendOnly: [],
  upstream: {
    repository: MAINTAINER,
    branch: UPSTREAM_BRANCH,
    author: { name: 'Ada Lovelace', email: 'ada@example.invalid' },
  },
});

const intentText = (): string => {
  const sections = ['Problem', 'Proposed outcome', 'Affected users and systems', 'Constraints'];
  const parts = sections.map((title) => `## ${title}\n\nText.\n`);
  return ['# Intent: Fix the parser\n', 'Author: Ada', 'Status: ready\n', ...parts].join('\n');
};

Given(
  'a target worked by the loop, a fork of {string}, whose merged Build changes {string}',
  function (maintainer: string, path: string) {
    assert.deepEqual([maintainer, path], [MAINTAINER, 'src/fix.ts']);
    startHistory(this, 'git');
    const root = temporaryDirectory(this);
    this.state['upstreamCommand'] = {
      root,
      gitProgram: offlineGit(root, real(this)),
      answers: join(root, 'answers.json'),
      description: describedTarget(),
      merged: { [path]: 'fixed\n', 'steps/step/report.md': 'report\n', [INTENT]: intentText() },
      shared: {},
      moved: { 'theirs.md': 'theirs\n' },
      encoding: 'utf8',
      checkPasses: true,
      played: [],
      built: false,
      tested: { '<base>': '1'.repeat(40), '<commit>': '2'.repeat(40) },
      stdout: '',
      stderr: '',
      outputs: '',
      summary: '',
    } satisfies Scene;
  },
);

Given('the merge of the Build also changes the description to another maintainer', function () {
  const upstream = { ...(describedTarget()['upstream'] as object), repository: 'someone/project' };
  scene(this).merged[DESCRIPTION] = JSON.stringify({ ...describedTarget(), upstream });
});

Given('the merge of the Build removes the Intent', function () {
  scene(this).merged[INTENT] = undefined;
});

Given('the target had no description before the merge', function () {
  scene(this).description = undefined;
});

Given('the description had {string} at {string}', function (key: string, value: string) {
  scene(this).description![key] = value;
});

Given('the description had no {string}', function (key: string) {
  delete scene(this).description![key];
});

Given('the description was written in latin1, with an accent', function () {
  const s = scene(this);
  s.description!['description'] = 'Un dépôt';
  s.encoding = 'latin1';
});

Given('the check of the target fails', function () {
  scene(this).checkPasses = false;
});

Given(
  'the target is prepared by a command that copies {string} and the names of its environment',
  function (path: string) {
    const { root, description } = scene(this);
    const line = `cp ${path} ${root}/seen && env | cut -d= -f1 > ${root}/names`;
    description!['prepare'] = { environment: '/opt/aos-environment', commands: [['sh', '-c', line]] };
  },
);

/** The two repositories, once the scenario said what they hold. */
export function build(world: DeliverWorld): GitHistory {
  const h = real(world);
  const s = scene(world);
  if (s.built) return h;
  s.built = true;
  const { writer, work, git, put, record, setUpstream, hashOf } = h;
  const over = (
    parent: string | undefined,
    label: string,
    files: Record<string, string | Buffer | undefined>,
  ) => {
    if (parent !== undefined) git(writer, 'checkout', '--quiet', '--detach', hashOf(parent));
    for (const [path, text] of Object.entries(files)) {
      const file = join(writer, path);
      if (text === undefined) {
        rmSync(file, { force: true });
        continue;
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    record(label);
  };
  over(undefined, 'start', {
    'src/fix.ts': 'broken\n',
    '.github/workflows/theirs.yml': 'on: push\n',
    ...s.shared,
  });
  put('theirs', ['start'], s.moved);
  setUpstream('theirs');
  const description =
    s.description === undefined ? undefined : Buffer.from(JSON.stringify(s.description), s.encoding);
  over('start', 'before', { [DESCRIPTION]: description, '.github/workflows/loop-entry.yml': 'on: push\n' });
  over('before', 'after', s.merged);
  git(work, 'checkout', '--quiet', '--detach', hashOf('after'));
  git(work, 'remote', 'set-url', 'target', address(TARGET));
  writeFileSync(s.answers, JSON.stringify({ [`repos/${TARGET}/issues/7/comments`]: { stdout: '[]' } }));
  return h;
}

export const argumentsOf = (world: DeliverWorld, text: string): string[] => {
  const { hashOf } = build(world);
  const { tested } = scene(world);
  const places = { '<before>': hashOf('before'), '<after>': hashOf('after'), ...tested };
  const filled = Object.entries(places).reduce((line, [place, hash]) => line.replace(place, hash), text);
  return ['--upstream', ...filled.split(' ').filter((word) => word !== '')];
};

/** One of the two commands, whose words may name a place of the scenario (`<before>`), over its two repositories. */
export async function runCommand(world: DeliverWorld, text: string, token: string | undefined, inJob = true) {
  const s = scene(world);
  const { git, work } = build(world);
  const locale = { LANG: 'C', LC_ALL: 'C', LC_CTYPE: 'C' };
  const env: Record<string, string | undefined> = { ...process.env, ...locale, INIT_CWD: work };
  // A token of the machine that runs the suite is not one of the scenario.
  delete env['GH_TOKEN'];
  delete env['GITHUB_TOKEN'];
  if (token !== undefined) env[token] = TOKEN;
  const job = { GITHUB_STEP_SUMMARY: '/run/summary', GITHUB_OUTPUT: '/run/outputs' };
  const none = { GITHUB_STEP_SUMMARY: undefined, GITHUB_OUTPUT: undefined };
  s.code = await runUpstream({
    argv: argumentsOf(world, text),
    cwd: s.root,
    env: { ...env, ...(inJob ? job : none) },
    stdout: { write: (written) => (s.stdout += written) },
    stderr: { write: (written) => (s.stderr += written) },
    appendText: (path, written) => {
      if (path === '/run/summary') s.summary += written;
      else {
        assert.equal(path, '/run/outputs');
        s.outputs += written;
      }
    },
    signals: new EventEmitter(),
    player: (worktree) => (check) => {
      const files = ['theirs.md', 'steps', '.aos', '.github/workflows/loop-entry.yml'];
      const there = files.filter((path) => existsSync(join(worktree, path)));
      const source = readFileSync(join(worktree, 'src/fix.ts'), 'utf8').trim();
      s.played.push([git(worktree, 'rev-parse', 'HEAD').trim(), check.name, source, ...there].join(' '));
      const verdict = {
        passed: s.checkPasses,
        exitCode: s.checkPasses ? 0 : 1,
        stopped: false,
        cut: false,
      };
      return Promise.resolve({ ...check, durationSeconds: 1, output: '', ...verdict });
    },
    git: s.gitProgram,
    gh: {
      program: process.execPath,
      prefix: [`${REPOSITORY}tools/deliver/fixtures/fake-gh.mjs`, s.answers],
    },
  });
  for (const [, name, hash] of s.outputs.matchAll(/^(base|commit)=(.*)$/gm)) s.tested[`<${name}>`] = hash!;
}

When(
  /^the upstream command "([^"]*)" runs (?:without a token|with a token in (GH_TOKEN|GITHUB_TOKEN))(, outside a job)?$/,
  function (text: string, token: string | null, outside: string | null) {
    return runCommand(this, text, token ?? undefined, outside === null);
  },
);

/** The process of a job, as the entry point gives it. */
class FakeProcess extends EventEmitter {
  constructor(readonly argv = ['node', 'cli.ts', '--upstream', 'check']) {
    super();
  }

  told = '';
  readonly env = { INIT_CWD: '/somewhere' };
  readonly execPath = process.execPath;
  readonly stdout = { write: () => true };
  readonly stderr = { write: (text: string) => (this.told += text) };
  readonly cwd = () => '/working';
}

When('I build the dependencies of the upstream command from a process', function () {
  const proc = new FakeProcess();
  this.state['upstreamDependencies'] = { proc, built: upstreamDependencies(proc) };
});

Then(
  'they are its arguments, folder, environment, streams and signals, with git, gh and a player of checks',
  function () {
    const { proc, built } = this.state['upstreamDependencies'] as {
      proc: FakeProcess;
      built: UpstreamDependencies;
    };
    const { player, appendText, ...rest } = built;
    const { env, stdout, stderr } = proc;
    const programs = { git: 'git', gh: { program: 'gh', prefix: [] } };
    const given = { argv: ['--upstream', 'check'], cwd: '/working', env, stdout, stderr, signals: proc };
    assert.deepEqual(rest, { ...given, ...programs });
    assert.equal(rest.signals, proc);
    assert.equal(typeof player(REPOSITORY), 'function');
    assert.equal(typeof appendText, 'function');
  },
);

When('a process whose arguments are {string} asks for its command', async function (words: string) {
  const proc = new FakeProcess(['node', 'cli.ts', ...words.split(' ')]);
  this.state['exit'] = [await runProcess(proc), proc.told];
});

Then('the process exits 2 with the usage {string}', function (usage: string) {
  assert.deepEqual(this.state['exit'], [2, `architect-os deliver: usage: ${usage}\n`]);
});

Then('they add a text after the one a file holds', function () {
  const { built } = this.state['upstreamDependencies'] as { built: UpstreamDependencies };
  const file = join(temporaryDirectory(this), 'outputs');
  writeFileSync(file, 'before\n');
  built.appendText(file, 'after\n');
  assert.equal(readFileSync(file, 'utf8'), 'before\nafter\n');
});

Then('the upstream command exited {int}', function (code: number) {
  assert.equal(scene(this).code, code, scene(this).stderr);
});

Then('the upstream command exited {int} and said {string}', function (code: number, line: string) {
  const { code: found, stderr } = scene(this);
  assert.equal(found, code, stderr);
  assert.ok(stderr.includes(line), stderr);
});

Then('the upstream command exited 2 and said its usage', function () {
  const { code, stdout, stderr, played } = scene(this);
  assert.deepEqual([code, stdout, played], [2, '', []]);
  assert.match(stderr, /^architect-os deliver: usage: deliver --upstream check .*\n$/);
  assert.equal(noted(scene(this), 'calls'), '');
});

Then(
  'the check {string} was played where {string} is fixed, {string} is there and no path of the loop is',
  function (name: string, path: string, theirs: string) {
    const s = scene(this);
    assert.equal(path, 'src/fix.ts');
    assert.deepEqual(s.played, [`${s.tested['<commit>']} ${name} fixed ${theirs}`]);
  },
);

Then('the job received the base and the commit, and its summary {string}', function (summary: string) {
  const s = scene(this);
  const { git, work, hashOf } = real(this);
  const [base, commit] = [s.tested['<base>']!, s.tested['<commit>']!];
  assert.equal(base, hashOf('theirs'));
  assert.equal(git(work, 'rev-parse', `${commit}^`).trim(), base);
  assert.equal(s.outputs, `base=${base}\ncommit=${commit}\n`);
  assert.equal(s.summary, `${summary.replace('<commit>', commit)}\n`);
  assert.deepEqual((JSON.parse(s.stdout) as { files: string[] }).files, ['src/fix.ts']);
});

Then('the job received nothing, and its summary {string}', function (summary: string) {
  const s = scene(this);
  assert.equal(s.outputs, '');
  assert.equal(s.summary, summary === '' ? '' : `${summary}\n`);
});

Then('git was given the PATH of the process at each call', function () {
  const paths = new Set(noted(scene(this), 'paths').trimEnd().split('\n'));
  assert.deepEqual([...paths], [process.env['PATH']]);
});

Then('the client of the forge received the variables {string} alone', function (names: string) {
  const calls = new Set(
    readFileSync(`${scene(this).answers}.env`, 'utf8')
      .trimEnd()
      .split('\n'),
  );
  assert.deepEqual([...calls], [names]);
});

Then('the git of the target asked nothing with a credential', function () {
  assert.notEqual(noted(scene(this), 'calls'), '');
  assert.equal(noted(scene(this), 'configuration'), '');
});

Then(
  'the target has the branch {string} at the commit, by {string}, saying {string}',
  function (branch: string, author: string, message: string) {
    const { git, remote, branchAt } = real(this);
    const commit = scene(this).tested['<commit>']!;
    assert.equal(branchAt(branch), commit);
    const format = '--format=%an <%ae>|%cn <%ce>|%B';
    assert.equal(
      git(remote, 'show', '--no-patch', format, commit).trimEnd(),
      `${author}|${author}|${message}`,
    );
  },
);

Then('the credential was given for the address of the target alone, and is on no command line', function () {
  const s = scene(this);
  const secret = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  const given = noted(s, 'configuration').split('\n');
  assert.ok(given.some((line) => line.startsWith('push ') && line.includes(secret)));
  assert.ok(!given.some((line) => line.startsWith('fetch ')));
  const keys = given.filter((line) => /^\w+ GIT_CONFIG_KEY_\d+=http/.test(line));
  assert.ok(keys.every((line) => line.includes(address(TARGET))));
  const lines = noted(s, 'calls') + readFileSync(`${s.answers}.argv`, 'utf8') + s.stdout + s.stderr;
  assert.ok(!lines.includes(secret) && !lines.includes(TOKEN));
});

Then('the pull request 7 received the link {string}', function (link: string) {
  const calls = readFileSync(`${scene(this).answers}.argv`, 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as string[]);
  const written = calls.filter((argv) => argv.includes('POST'));
  assert.equal(written.length, 1);
  assert.equal(written[0]![3], `repos/${TARGET}/issues/7/comments`);
  assert.equal(written[0]!.at(-1)!.split(`(${link})`).length, 2);
  this.state['link'] = link;
});

Then('the summary of the job ends with that link', function () {
  assert.ok(scene(this).summary.endsWith(`\ncreate: ${this.state['link'] as string}\n`));
});

Then('the maintainer received nothing', function () {
  const { git, maintainer, hashOf } = real(this);
  assert.equal(
    git(maintainer, 'for-each-ref', '--format=%(refname) %(objectname)'),
    `refs/heads/${UPSTREAM_BRANCH} ${hashOf('theirs')}\n`,
  );
});

Then(
  'the preparation saw {string} fixed, and the variables of the closed list alone',
  function (_path: string) {
    const { root } = scene(this);
    assert.equal(readFileSync(join(root, 'seen'), 'utf8'), 'fixed\n');
    const names = readFileSync(join(root, 'names'), 'utf8').trimEnd().split('\n');
    // The shell sets its own.
    const own = ['PWD', 'OLDPWD', 'SHLVL', '_', '__CF_USER_TEXT_ENCODING'];
    const list = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR'];
    assert.deepEqual(names.filter((name) => !own.includes(name)).sort(), list.sort());
  },
);

Then(
  'the words {string} before two commits are read as the act, the step and the merge alone',
  function (words: string) {
    const [before, after] = ['b'.repeat(40), 'a'.repeat(40)];
    const read = parseUpstreamArguments([...words.split(' '), before, after]);
    assert.deepEqual(read, { act: 'check', step: 'step', merge: { before, after } });
  },
);
