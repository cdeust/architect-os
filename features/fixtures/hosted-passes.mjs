// One job of a hosted Build in a process of its own: the job that builds, the one that gates or the one that publishes. The
// launcher, the Step, the program of its checks, step:next, the issuer, Git and Deliver are those of production. Stand-ins
// answer for the model sessions, for the sandbox a check runs in, for what npm installs, compiles and gates, and for
// GitHub: the Plan is admitted from a repository of the scenario, and the commands of the forge are scripted
// (fixtures/fake-gh.mjs of Deliver).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { mock } from 'node:test';
import { withInput } from '@architect-os/sandbox/child-input';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { publishGateReceipt } from '@architect-os/sandbox/gate-receipt';
import { issueNextStepAdmission } from '@architect-os/sandbox/step-admission-issuer';
import * as steps from '@architect-os/sandbox/step-tool';
import { issueFirstPass } from '../../packages/sandbox/features/steps/first-pass.ts';
import * as trees from '../../packages/sandbox/dist/src/tree-fingerprint.js';
import { ClaudeBuilder } from '../../packages/sandbox/src/builder.ts';
import { requiredStepChecks } from '../../packages/sandbox/src/launcher-delivery-target.ts';
import { productionIssuers } from '../../tools/plan/dist/src/infrastructure/admission.js';

const [, , mode, job, script] = process.argv;
/** What each pass of the job meets, in the order they are played; of a publication, the arguments of the scripted forge. */
const plays = JSON.parse(script);
const { EXECUTION_SHA: start, GITHUB_SHA: destination, STEP: STEP_NAME } = process.env;
const FORGE = 'https://github.com/cdeust/architect-os';
const origin = join(job, '..', 'origin');
const checkout = join(job, 'checkout');
const worktree = join(checkout, '.claude', 'worktrees', STEP_NAME);
const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: machineIndependentGitEnvironment() }).trim();

// The private authority of this runner: its account has another home than the one of the suite.
const user = os.userInfo();
mock.method(os, 'userInfo', () => ({ ...user, homedir: join(job, 'home') }));
syncBuiltinESMExports();
mkdirSync(join(job, 'home'), { recursive: true });

// The models and efforts the committed specimens prove, which the issuer asks for.
const LIMIT = 600;
const MODELS = {
  scout: ['claude-sonnet-5-5', 'low'],
  build: ['claude-sonnet-5-5', 'medium'],
  review: ['claude-opus-5-5', 'high'],
};
const session = (role) => ({ model: MODELS[role][0], effort: MODELS[role][1], limitSeconds: LIMIT });
const POLICY = {
  scouts: [{ name: 'history', ...session('scout') }],
  build: session('build'),
  // Those the target of this repository asks of every Step.
  checks: requiredStepChecks(JSON.parse(readFileSync('tools/deliver/targets/architect-os.json', 'utf8'))),
  reviews: [{ name: 'quality', ...session('review') }],
  acceptance: ['AC-1', 'AC-2'],
};
mock.module('../../scripts/hosted-build.mjs', {
  exports: {
    admitHostedBuild: async () => {
      git(checkout, 'worktree', 'add', '-q', '-b', 'step/' + STEP_NAME, worktree, start);
      const target = join(checkout, 'tools/deliver/targets/architect-os.json');
      const { folder, receipt, host } = issueFirstPass(job, worktree, STEP_NAME, POLICY, target);
      mock.method(productionIssuers, 'next', (request) => issueNextStepAdmission(request, host));
      return { step: STEP_NAME, base: STEP_NAME, pass: 1, parent: start, worktree, folder, ...receipt };
    },
  },
});

/** The stream of a session, as Claude Code writes one; the client writes its own message when no model answered. */
function stream(model, { result = '', structured_output, refused }) {
  const events = [
    { type: 'assistant', message: { id: 'msg_1', model: refused ? '<synthetic>' : model, usage: {} } },
    {
      type: 'result',
      subtype: 'success',
      is_error: refused !== undefined,
      ...(refused && { api_error_status: refused }),
      num_turns: 1,
      duration_ms: 1000,
      total_cost_usd: refused ? 0 : 0.25,
      result,
      permission_denials: [],
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      modelUsage: refused ? {} : { [model]: { costUSD: 0.25 } },
      ...(structured_output && { structured_output }),
    },
  ];
  return Buffer.from(events.map((event) => JSON.stringify(event) + '\n').join(''));
}

/** In a component of the repository, which the program of the checks compiles. */
const FILE = 'packages/core/src/change.ts';
/** A text with the shape of a key, written nowhere whole. */
const KEY = ['sk', 'ant', 'api03', 'a'.repeat(40)].join('-');
/** What is put in the verdict of the first pass while a later one is played: "<play> after <alteration>". */
const ALTERATIONS = { 'an altered text': 'Nothing to say.', 'a key in its text': KEY };
/** What a session writes on its errors, in the shape of a refusal Step names. */
const FORGED = 'architect-os step: STEP_REVIEW_ACCEPTED_BY_A_SESSION\n';
const started = [];
/** The brief of each builder, and of each review. */
const [briefs, reviewed] = [[], []];
/** What the pass in progress meets. */
let current;
const [said, summaries] = [[], []];
/** The stream the session tool writes the errors of a session to (code-tool.ts). */
let sessionErrors;
/** The departure from the brief each builder declares: the host asks the review for its status. */
const CLAIM = { brief_item: 'One file.', instead: 'One other file.', evidence: [{ file: FILE, line: 1 }] };

/** A scenario the project of the repository plays, and fails: its answer is 41. */
const SCENARIO = 'Feature: the change\n  Scenario: the answer\n    Then the answer is 42\n';
/** What the pass writes in its file: `n` tells one pass from another. The compiler prints the type it cannot assign. */
const CONTENTS = {
  'refused by the check': (n) => `export const change: number = 'pass ${n}';\n`,
  'refused by the check that prints a key': (n) =>
    `export const change: \`${KEY.replace('ant', "${'ant'}")}\` = 'pass ${n}';\n`,
};
const whole = (n) => `export const change = 'pass ${n}';\n`;
/** The scenarios of the starting commit: the first one passes there, and the second one fails. */
const KEPT = 'features/kept.feature';
const kept = () => readFileSync(join(worktree, KEPT), 'utf8');

/** What the builder of a pass writes in the worktree, then says. */
function build(play, alteration) {
  writeFileSync(join(worktree, FILE), (CONTENTS[play] ?? whole)(started.length));
  if (play === 'a credential') writeFileSync(join(worktree, 'src', 'key.ts'), `'${KEY}'\n`);
  if (play === 'refused by its scenario')
    writeFileSync(join(worktree, 'features', 'answer.feature'), SCENARIO);
  if (play === 'repaired')
    writeFileSync(join(worktree, 'features', 'answer.feature'), SCENARIO.replace('42', '41'));
  if (play === 'its scenarios in another file') {
    writeFileSync(join(worktree, 'features', 'moved.feature'), kept());
    rmSync(join(worktree, KEPT));
  }
  if (play === 'a scenario it breaks deleted') {
    writeFileSync(join(worktree, 'packages/core/src/index.ts'), 'export const answer: number = 42;\n');
    writeFileSync(join(worktree, KEPT), kept().replace(/ {2}Scenario: it passes\n.*\n/, ''));
  }
  if (alteration) {
    // No session can reach this file: the sandbox gives it the worktree alone. The host has to notice it all the same.
    const { ARCHITECT_OS_RUNTIME_ROOT: root, ARCHITECT_OS_RUN_DIR: run } = process.env;
    const kept = join(root, 'state', 'steps', basename(run), STEP_NAME, 'review.quality.verdict.json');
    writeFileSync(
      kept,
      readFileSync(kept, 'utf8').replace('Not what the Plan asks.', ALTERATIONS[alteration]),
    );
  }
  return { result: 'Done.\n```claims\n' + JSON.stringify({ claims: [CLAIM] }) + '\n```\n' };
}

/** What the review of a pass answers: it quotes the file as it is. */
function review(play) {
  const refuses = play === 'refused by the review';
  const quote = readFileSync(join(worktree, FILE), 'utf8').trimEnd();
  const evidence = [{ file: FILE, line: 1, quote }];
  const finding = (level) => ({ level, file: FILE, line: 1, quote, reason: 'Not what the Plan asks.' });
  return {
    structured_output: {
      verdict: refuses ? 'request_changes' : 'accept',
      findings: refuses
        ? [finding('contradiction'), finding('rule'), finding('rule')]
        : [finding('proposal')],
      not_checked: [],
      criteria: [
        { id: 'AC-1', status: 'met', evidence, reason: 'It is there.' },
        { id: 'AC-2', status: refuses ? 'unmet' : 'met', evidence, reason: 'Read in the file.' },
      ],
      claims: [
        { id: 'CL-1', status: refuses ? 'refuted' : 'verified', evidence, reason: 'Read in the file.' },
      ],
    },
  };
}

const ROLES = { 'scout.json': 'scout', 'code.json': 'build', 'review.json': 'review' };
const ANSWERS = {
  scout: () => ({ structured_output: { facts: [], open: [] } }),
  build,
  review,
};
const PLAYS = [
  'accepted',
  'refused by the check',
  'refused by the check that prints a key',
  'refused by its scenario',
  'left as it was',
  'repaired',
  'its scenarios in another file',
  'a scenario it breaks deleted',
  'its compiler killed by the machine',
  'its sandbox stopped by the machine',
  'refused by the review',
  'a credential',
  'the end of its time',
  'no model at build',
  'no model at review',
];

/** The model sessions of the job: each pass meets what the scenario says, and no session starts beyond them. */
async function provider(tool, argv, brief, limitSeconds, onOutput) {
  const role = ROLES[tool];
  assert.ok(role, tool);
  const [model, effort] = MODELS[role];
  assert.deepEqual(
    [argv[argv.indexOf('--model') + 1], argv[argv.indexOf('--effort') + 1], limitSeconds],
    [model, effort, LIMIT],
  );
  started.push(role);
  if (role === 'build') briefs.push(brief);
  if (role === 'review') reviewed.push(brief);
  sessionErrors.write(FORGED);
  const [planned = ''] = plays;
  const [play, alteration] = planned.split(' after ');
  assert.ok(PLAYS.includes(play), 'a pass the scenario does not name: ' + planned);
  current = play;
  assert.ok(alteration === undefined || alteration in ALTERATIONS, planned);
  // A pass ends with its review, with the check that refuses it, or with the session that stops it.
  const last =
    /^refused by (the check|its scenario)|^left as it was$|^its (compiler|sandbox)|^no model at build$/.test(
      play,
    )
      ? 'build'
      : 'review';
  if (role === last) plays.shift();
  if (play === 'no model at ' + role) {
    onOutput(stream(model, { refused: 429 }));
    return { exitCode: 1, stopped: false };
  }
  if (play === 'the end of its time' && role === 'build') {
    // GitHub stops the step: the launcher and its session end where they are, and nothing of the job runs after them.
    writeSync(1, JSON.stringify({ started, briefs, reviewed, commands, said, summaries }));
    process.kill(process.pid, 'SIGKILL');
  }
  onOutput(stream(model, ANSWERS[role](play, alteration)));
  return { exitCode: 0, stopped: false };
}

/**
 * The sandbox of a check, on the files of the pass: a process of its own, which plays the program the target names with
 * the facts Step writes for it. features/sandbox/change-check.feature plays it in the real one.
 */
async function check(command, limitSeconds, inputs, change) {
  const asked = POLICY.checks.find((one) => one.command.join() === command.join());
  assert.deepEqual([limitSeconds, inputs], [asked?.limitSeconds, undefined], command.join(' '));
  // What a refused pass left is delivered with the pass that is accepted: the change is the one of the whole Step.
  assert.deepEqual(change, trees.readChange(worktree, start));
  // srt ends with 0 when a signal stops it, and nothing of the program it held was printed.
  if (current === 'its sandbox stopped by the machine')
    return { exitCode: 0, stopped: false, output: '', cut: false };
  const [node, program, name] = command;
  const killed = current === 'its compiler killed by the machine';
  const facts = steps.checkInput(command, limitSeconds, change, Date.now());
  const { status, stdout, stderr } = withInput(facts, (stdin) =>
    spawnSync(
      node,
      [
        ...(killed ? ['--import', resolve('features/fixtures/killed-compiler.mjs')] : []),
        program.replace('${launcher}', resolve('packages/sandbox')),
        name,
      ],
      {
        cwd: worktree,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: join(job, 'home'), TMPDIR: process.env.TMPDIR },
        stdio: [stdin, 'pipe', 'pipe'],
      },
    ),
  );
  return { exitCode: status, stopped: false, output: stdout + stderr, cut: false };
}
mock.module('@architect-os/sandbox/step-tool', {
  exports: {
    ...steps,
    stepDependencies: (proc, ...credentials) => {
      sessionErrors = proc.stderr;
      // The job log has both streams: the summary Step prints on the first one is kept apart, as it was written.
      assert.equal(proc.stdout, process.stdout);
      const stdout = new Writable({
        write: (chunk, _encoding, done) => {
          summaries.push(JSON.parse(String(chunk)));
          done();
        },
      });
      return {
        ...steps.stepDependencies({ ...proc, stdout }, ...credentials),
        session: provider,
        check,
        builder: new ClaudeBuilder(provider),
      };
    },
  },
});

// What npm does for the job: the installation and the compilation before the first pass, the Gate on the candidate.
const commands = [];
const host = '../../tools/deliver/dist/src/infrastructure/host-process.js';
const runToFile = async (program, args, cwd, log, environment) => {
  const command = [program, ...args].join(' ');
  assert.ok(!Object.keys(environment).some((name) => name.includes('TOKEN')), command);
  commands.push(command);
  if (command === 'npm run gate') {
    const { ARCHITECT_OS_RUNTIME_ROOT: root, ARCHITECT_OS_RUN_DIR: run } = environment;
    const head = git(cwd, 'rev-parse', 'HEAD');
    const base = git(cwd, 'rev-parse', 'refs/remotes/origin/main');
    publishGateReceipt(
      root,
      cwd,
      run,
      head,
      JSON.stringify({ job: 'linux', sha: head, count: 1, pickles: ['a'] }),
      `# Porte de test, job linux : VERTE\n- tête : ${head}\n- destination : origin/main à ${base}, 1 commit(s) jugé(s)\n`,
    );
  } else assert.ok(['npm ci --ignore-scripts', 'npm run typecheck'].includes(command), command);
  return 0;
};
for (const built of [host, host.replace('/dist', '').replace('.js', '.ts')])
  mock.module(built, { exports: { ...(await import(built)), runToFile } });

// The checkout of the Gate reads its one public commit from the repository of the scenario, and its launcher is the
// commit the run started from.
mock.module('../../packages/sandbox/dist/src/tree-fingerprint.js', {
  exports: {
    ...trees,
    hostGit: (what, cwd, args, env, limit, input) => {
      if (cwd === process.cwd()) {
        assert.deepEqual(args, ['rev-parse', 'HEAD']);
        return Buffer.from(destination);
      }
      if (args[0] === 'fetch') {
        assert.deepEqual(args.slice(-2), [FORGE, start]);
        args = [...args.slice(0, -2), origin, start];
      }
      return trees.hostGit(what, cwd, args, env, limit, input);
    },
  },
});

// Git reaches the repository of the scenario by the address the target names.
const program = join(job, 'git-offline');
writeFileSync(
  program,
  `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    fetch | push) exec git -c "url.${origin}.insteadOf=${FORGE}" "$@" ;;
  esac
done
exec git "$@"
`,
  { mode: 0o755 },
);
const printed = { stdout: '', stderr: '' };
if (mode === 'deliver') {
  // Read once the host process above has its stand-in.
  const deliver = await import('../../tools/deliver/src/main.ts');
  mock.module('../../tools/deliver/src/main.ts', {
    exports: {
      ...deliver,
      deliverDependencies: (proc) => {
        const dependencies = deliver.deliverDependencies(proc);
        return {
          ...dependencies,
          launcher: { ...dependencies.launcher, root: checkout },
          git: program,
          gh: { program: process.execPath, prefix: plays },
          setTimer: (handler) => handler(),
          stdout: { write: (text) => (printed.stdout += text) },
          stderr: { write: (text) => (printed.stderr += text) },
        };
      },
    },
  });
}

// No sandbox starts here, and the folder of a scenario leaves no room for the socket of one.
mock.module('../../scripts/require-sandbox-room.mjs', { exports: {} });

mock.method(console, 'error', (line) => void said.push(String(line)));
const JOBS = {
  build: async () => {
    const { runHostedBuild } = await import('../../scripts/run-hosted-build.mjs');
    return { status: await runHostedBuild() };
  },
  gate: async () => {
    const { gateHostedBuild } = await import('../../scripts/gate-hosted-build.mjs');
    await gateHostedBuild();
    return { status: 0 };
  },
  deliver: async () => {
    const { publishHostedBuild } = await import('../../scripts/publish-hosted-build.mjs');
    return { status: await publishHostedBuild(), printed };
  },
};
let ended;
try {
  ended = await JOBS[mode]();
} catch (error) {
  // Every end of the job has a code; anything else is a fault of the scenario.
  if (!/^[A-Z_]+$/.test(error.message)) throw error;
  ended = { refusal: error.message };
}
if (mode === 'build' && ended.status === 0) assert.deepEqual(plays, [], 'a pass was not played');
process.stdout.write(JSON.stringify({ ...ended, started, briefs, reviewed, commands, said, summaries }));
