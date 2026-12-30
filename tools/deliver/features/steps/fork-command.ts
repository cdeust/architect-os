import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { DeliveryEntry } from '../../src/domain/ports.js';
import { runDeliver } from '../../src/main.js';
import { writeAdmissionReceipt } from './command.js';
import { hostOf, temporaryDirectory } from './fixtures.js';
import { gitFixture } from './git-fixture.js';
import { STEP_FILE, STEP_FILE_PATH, STEP_REPORT, STEP_REPORT_PATH, stepRecord } from './record-fixture.js';
import { Given, REPOSITORY, Then, When, type DeliverWorld } from './support.js';

// The command as a whole for a target that names a fork (fork-command.feature): the real adapters, two bare
// repositories that the git of the scenario puts behind the addresses of GitHub, and the scripted client of the forge.

const MAINTAINER = 'maintainer/project';
export const FORK = 'operator/project';
const BRANCH = 'deliver/step';
const TITLE = 'Fix the parser';
const BODY = 'It lost the last line.\n\nfixes #12\n';

export interface Scene {
  root: string;
  work: string;
  maintainer: string;
  fork: string;
  home: string;
  text: string;
  target: string;
  config: string;
  authority: string;
  answers: string;
  gitProgram: string;
  env: Record<string, string>;
  git(cwd: string, ...args: string[]): string;
  hashOf(label: string): string;
  terminal: { input: boolean; output: boolean };
  checkPasses: boolean;
  /** Where the worktree was when a check was played. */
  replayed: string[];
  /** The references of the maintainer's repository, before the run. */
  refs: string;
  stdout: string;
  stderr: string;
  code?: number;
}

export const scene = (world: DeliverWorld): Scene => world.state['fork-command'] as Scene;
const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const address = (repository: string): string => `https://github.com/${repository}`;

/** A git that finds the two repositories behind their addresses, and notes what it receives for a remote. */
function offlineGit(root: string, maintainer: string, fork: string): string {
  const program = join(root, 'git-offline');
  const behind = [
    [maintainer, MAINTAINER],
    [fork, FORK],
  ].map(([path, repository]) => `-c "url.${path}.insteadOf=${address(repository!)}.git"`);
  writeFileSync(
    program,
    [
      '#!/bin/sh',
      'for arg in "$@"; do',
      '  case "$arg" in',
      '    fetch|push)',
      '      entries=""; index=0',
      '      while [ "$index" -lt "${GIT_CONFIG_COUNT:-0}" ]; do',
      '        eval "entry=\\$GIT_CONFIG_KEY_$index=\\$GIT_CONFIG_VALUE_$index"; entries="$entries$entry|"',
      '        index=$((index + 1))',
      '      done',
      `      printf '%s\\n' "$entries $*" >> '${program}.calls'`,
      `      exec git ${behind.join(' ')} "$@" ;;`,
      '  esac',
      'done',
      'exec git "$@"',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  return program;
}

const targetText = (publication: boolean): string =>
  JSON.stringify({
    description: 'A repository the operator does not own.',
    repository: MAINTAINER,
    remote: 'origin',
    destination: 'main',
    workPrefix: 'deliver/',
    pullRequestTitle: 'Step ${name}',
    trialPrefix: 'trial/',
    requires: {
      step: { outcome: 'passed', checks: [{ name: 'test', command: ['npm', 'test'], limitSeconds: 60 }] },
      gate: 'none',
      ci: 'none',
      identity: 'operator',
    },
    appendOnly: [],
    ...(publication
      ? {
          publication: {
            repository: FORK,
            remote: 'fork',
            author: { name: 'Ada Lovelace', email: 'ada@example.invalid' },
            content: 'change',
          },
        }
      : {}),
  });

/** Writes the target, its receipt, and the reviewed commit whose record names both. */
function review(s: Pick<Scene, 'work' | 'target' | 'authority' | 'git'>, publication: boolean): void {
  const { work, git } = s;
  writeFileSync(s.target, targetText(publication));
  const commit = git(work, 'rev-parse', 'HEAD').trim();
  const tree = git(work, 'rev-parse', 'HEAD^{tree}').trim();
  const digest = writeAdmissionReceipt(s.authority, realpathSync(work), commit, tree, {
    path: s.target,
    sha256: sha256(readFileSync(s.target)),
    repository: MAINTAINER,
    destination: 'main',
  });
  const record = {
    ...stepRecord(),
    checks: [{ name: 'test', passed: true, stopped: false, durationSeconds: 1 }],
    tree: { commit, tree, clean: true },
    admission_sha256: digest,
  };
  const files = {
    'steps/step/record.json': JSON.stringify(record),
    [STEP_FILE_PATH]: STEP_FILE,
    [STEP_REPORT_PATH]: STEP_REPORT,
    'src/fix.ts': 'fixed\n',
    'test/fix.test.ts': 'proves it\n',
  };
  for (const folder of ['steps/step', 'test']) mkdirSync(join(work, folder), { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(work, path), text);
  git(work, 'add', '--all');
  git(work, 'commit', '--quiet', '--message', 'reviewed');
}

Given(
  "a step reviewed on a clone of the maintainer's repository, and a target that names the operator's fork",
  function () {
    const { root, work, bare: maintainer, git } = gitFixture(this);
    const fork = join(root, 'fork.git');
    mkdirSync(fork);
    git(fork, 'init', '--quiet', '--bare');
    const home = temporaryDirectory(this);
    const authority = join(home, 'step-admission');
    mkdirSync(authority, { mode: 0o700 });
    // What `./aos` prepares for the logs of the host.
    mkdirSync(join(home, 'state'), { mode: 0o700 });
    mkdirSync(join(root, 'launcher'));
    mkdirSync(join(work, 'src'));
    writeFileSync(join(work, 'src/fix.ts'), 'broken\n');
    git(work, 'add', '--all');
    git(work, 'commit', '--quiet', '--message', 'the maintainer');
    git(work, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main');
    mkdirSync(join(work, 'reflection'));
    writeFileSync(join(work, 'reflection/errors.json'), '{}\n');
    git(work, 'add', '--all');
    git(work, 'commit', '--quiet', '--message', 'the ledger of the host');
    git(work, 'remote', 'set-url', 'origin', `${address(MAINTAINER)}.git`);
    git(work, 'remote', 'add', 'fork', `${address(FORK)}.git`);
    const made: Scene = {
      root,
      work,
      maintainer,
      fork,
      home,
      text: join(home, 'text.md'),
      target: join(realpathSync(home), 'target.json'),
      config: `${REPOSITORY}tools/deliver/deliver.json`,
      authority,
      answers: join(home, 'answers.json'),
      gitProgram: offlineGit(root, maintainer, fork),
      env: { ...(hostOf(this).env as Record<string, string>), ARCHITECT_OS_RUNTIME_ROOT: home },
      git,
      hashOf: (label) => git(work, 'log', '--format=%H', `--grep=^${label}$`).trim(),
      terminal: { input: true, output: true },
      checkPasses: true,
      replayed: [],
      refs: '',
      stdout: '',
      stderr: '',
    };
    // A token of the machine that runs the suite is not one of the scenario.
    delete made.env['GH_TOKEN'];
    delete made.env['GITHUB_TOKEN'];
    writeFileSync(made.text, `${TITLE}\n\n${BODY}`);
    review(made, true);
    this.state['fork-command'] = made;
  },
);

/** What the client of the forge answers; the branch of the fork is read from the fork, once git has pushed it. */
function answerForge(s: Scene, commit: string): void {
  const pull = {
    number: 7,
    html_url: `${address(MAINTAINER)}/pull/7`,
    state: 'open',
    title: TITLE,
    body: '@fixture:posted-body@',
    draft: false,
    head: { ref: BRANCH, sha: commit, repo: { full_name: FORK } },
    base: { ref: 'main' },
    user: { login: 'operator' },
  };
  const json = (value: unknown) => ({ stdout: JSON.stringify(value) });
  const kept = existsSync(s.answers) ? (JSON.parse(readFileSync(s.answers, 'utf8')) as object) : {};
  const answers = {
    [`repos/${MAINTAINER}`]: json({ full_name: MAINTAINER }),
    [`repos/${FORK}`]: json({
      full_name: FORK,
      parent: { full_name: MAINTAINER },
      permissions: { push: true },
    }),
    [`repos/${FORK}/git/matching-refs/heads/${BRANCH}`]: json([
      { ref: `refs/heads/${BRANCH}`, object: { sha: commit } },
    ]),
    [`repos/${MAINTAINER}/pulls`]: json([]),
    [`--method POST repos/${MAINTAINER}/pulls`]: {
      ...json(pull),
      then: { [`repos/${MAINTAINER}/pulls/7`]: json(pull) },
    },
    ...kept,
  };
  writeFileSync(s.answers, JSON.stringify(answers));
}

/** The published commit, which the scenario learns from the replay that plays on it. */
const published = (s: Scene): string => s.replayed[0]!.split(' ')[0]!;

When(
  'the operator types {string} and runs the fork delivery {string}',
  async function (typed: string, argv: string) {
    const s = scene(this);
    s.refs = s.git(s.maintainer, 'for-each-ref');
    answerForge(s, 'unknown');
    const stdin = Object.assign(new PassThrough(), s.terminal.input ? { isTTY: true } : {});
    stdin.end(`${typed}\n`);
    s.code = await runDeliver({
      argv: argv
        .split(' ')
        .map((argument) => ({ '<text>': s.text, '<target>': s.target })[argument] ?? argument),
      cwd: s.home,
      env: { ...s.env, INIT_CWD: s.work },
      stdin,
      stdout: { write: (text) => (s.stdout += text) },
      stderr: { write: (text) => (s.stderr += text), ...(s.terminal.output ? { isTTY: true } : {}) },
      signals: new EventEmitter(),
      player:
        (worktree) =>
        async ({ name, command }) => {
          const commit = s.git(worktree, 'rev-parse', 'HEAD').trim();
          s.replayed.push(`${commit} ${readdirSync(worktree).sort().join(' ')}`);
          // The forge sees the branch the push will create.
          rmSync(s.answers);
          answerForge(s, commit);
          const passed = s.checkPasses;
          return {
            name,
            command,
            durationSeconds: 1,
            exitCode: passed ? 0 : 1,
            stopped: false,
            cut: false,
            output: '',
            passed,
          };
        },
      git: s.gitProgram,
      gh: {
        program: process.execPath,
        prefix: [`${REPOSITORY}tools/deliver/fixtures/fake-gh.mjs`, s.answers],
      },
      setTimer: (handler) => handler(),
      config: s.config,
      launcher: { root: join(s.root, 'launcher'), target: 'target.json' },
      authorityRoot: s.authority,
    });
  },
);

Then('the fork delivery exited {int}', function (code: number) {
  const s = scene(this);
  assert.equal(s.code, code, s.stderr);
});

Then('the fork delivery exited {int} and said {string}', function (code: number, line: string) {
  const s = scene(this);
  assert.equal(s.code, code, s.stderr);
  // A real terminal shows the line break the operator types; the one of the scenario does not.
  assert.ok(s.stderr.includes(`${line}\n`), s.stderr);
});

Then('the fork delivery exited {int} and printed nothing', function (code: number) {
  const { code: found, stdout, stderr } = scene(this);
  assert.deepEqual([found, stdout, stderr], [code, '', '']);
});

Then(
  'the fork delivery exited {int}, said {string} and how to give the token',
  function (code: number, line: string) {
    const s = scene(this);
    assert.equal(s.code, code, s.stderr);
    assert.equal(
      s.stderr,
      [
        line,
        './aos gives its command a private HOME, where git and gh find neither the configuration of the account nor its keychain.',
        'Give both of them one token that can push to the fork, by the environment alone, never typed nor kept in a file:',
        '  GH_TOKEN="$(gh auth token)" ./aos ...',
        'The remote of the fork is then its https address. Over ssh, git takes its key from the agent, and gh still needs the token.',
        '',
      ].join('\n'),
    );
  },
);

Then(
  "the fork holds the branch {string} alone, one commit after the maintainer's, that changes {string}",
  function (branch: string, files: string) {
    const s = scene(this);
    const commit = published(s);
    assert.equal(
      s.git(s.fork, 'for-each-ref', '--format=%(refname) %(objectname)'),
      `refs/heads/${branch} ${commit}\n`,
    );
    const parent = s.hashOf('the maintainer');
    assert.equal(s.git(s.fork, 'rev-list', '--parents', '-n', '1', commit).trim(), `${commit} ${parent}`);
    assert.deepEqual(
      s.git(s.fork, 'diff-tree', '-r', '--name-only', parent, commit).trim().split('\n'),
      files.split(', '),
    );
    // Not one object of what stays private is there: neither the reviewed commit, nor a file of the step.
    const held = s.git(s.fork, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').split('\n');
    const secret = s.git(s.work, 'ls-tree', '-r', '--object-only', 'HEAD', '--', 'steps/', 'reflection/');
    for (const object of [s.hashOf('reviewed'), ...secret.trim().split('\n')])
      assert.ok(!held.includes(object), object);
  },
);

Then('the repository of the maintainer is as it was', function () {
  const s = scene(this);
  assert.equal(s.git(s.maintainer, 'for-each-ref'), s.refs);
  const pushes = readFileSync(`${s.gitProgram}.calls`, 'utf8')
    .split('\n')
    .filter((call) => / push /.test(call));
  // The rehearsal, then the push.
  assert.equal(pushes.length, 2);
  for (const call of pushes) assert.match(call, / fork [0-9a-f]{40}:refs\/heads\/deliver\/step$/);
});

Then('the fork delivery showed its phases, the published commit, the text and the question', function () {
  const s = scene(this);
  const lines = s.stderr.split('\n');
  assert.deepEqual(
    lines.filter((line) => /^(préalables|contrôles|accord|publication)$/.test(line)),
    ['préalables', 'contrôles', 'accord'],
  );
  assert.ok(lines.includes(`Published commit: ${published(s)}`));
  assert.ok(s.stderr.includes(`Title: ${TITLE}\nBody:\n${BODY}\n`));
  assert.ok(s.stderr.endsWith('Type publish to send exactly this: publication\n'), s.stderr);
});

Then(
  'the standard output of the fork delivery is one line that names the pull request, without the report of the step',
  function () {
    const s = scene(this);
    const [line, ...rest] = s.stdout.split('\n');
    assert.deepEqual(rest, ['']);
    const entry = JSON.parse(line!) as DeliveryEntry;
    assert.equal(entry.pullRequest!.url, `${address(MAINTAINER)}/pull/7`);
    assert.equal(entry.publication!.commit, published(s));
    assert.equal('report' in entry.publication!, false);
  },
);

/** The log of the deliveries of the scenario, whole. */
export const logText = (s: Scene): string => {
  const name = readdirSync(s.home, { recursive: true, encoding: 'utf8' }).find((path) =>
    path.endsWith('deliveries.jsonl'),
  );
  return readFileSync(join(s.home, name!), 'utf8');
};

Then('the private log keeps the report of the step beside the published commit', function () {
  const s = scene(this);
  const entry = JSON.parse(logText(s).trim().split('\n').at(-1)!) as DeliveryEntry;
  assert.equal(entry.publication!.report, STEP_REPORT);
  assert.equal(entry.publication!.commit, published(s));
  assert.equal(entry.hash, s.hashOf('reviewed'));
});

Then('the check of the target was replayed once, in the worktree at the published commit', function () {
  const s = scene(this);
  assert.equal(s.replayed.length, 1);
  const seen = s.replayed[0]!.split(' ').slice(1);
  assert.ok(seen.includes('src') && !seen.includes('steps') && !seen.includes('reflection'), seen.join(' '));
});

Then('the worktree of the fork delivery is back at the reviewed commit', function () {
  const s = scene(this);
  assert.equal(s.git(s.work, 'rev-parse', 'HEAD').trim(), s.hashOf('reviewed'));
  assert.equal(s.git(s.work, 'status', '--porcelain'), '');
});

Then('the fork has no branch, and no pull request was asked', function () {
  const s = scene(this);
  assert.equal(existsSync(s.fork) ? s.git(s.fork, 'for-each-ref') : '', '');
  const calls = existsSync(`${s.answers}.argv`) ? readFileSync(`${s.answers}.argv`, 'utf8') : '';
  assert.ok(!calls.includes('POST'), calls);
});

Given('the fork delivery is started without a terminal on its input', function () {
  scene(this).terminal.input = false;
});

Given('the fork delivery is started without a terminal on its error output', function () {
  scene(this).terminal.output = false;
});

Given('the replayed check of the fork delivery fails', function () {
  scene(this).checkPasses = false;
});

Given('the fork already has the branch {string} at another commit', function (branch: string) {
  const s = scene(this);
  s.git(s.work, 'push', '--quiet', s.fork, `${s.hashOf('the maintainer')}:refs/heads/${branch}`);
});

Then('the branch {string} of the fork is where it was', function (branch: string) {
  const s = scene(this);
  assert.equal(
    s.git(s.fork, 'for-each-ref', '--format=%(refname) %(objectname)'),
    `refs/heads/${branch} ${s.hashOf('the maintainer')}\n`,
  );
});

Given('the text of the fork delivery has no title', function () {
  writeFileSync(scene(this).text, '\n\nbody\n');
});

Given('the target of the fork delivery names no publication', function () {
  const s = scene(this);
  s.git(s.work, 'reset', '--quiet', '--hard', 'HEAD^');
  review(s, false);
});
