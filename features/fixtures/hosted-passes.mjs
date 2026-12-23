// One attempt of the hosted Build, or its delivery, in a process of its own: the launcher, the Step, step:next, the
// issuer and Git are those of production. The provider answers what the scenario gives it, and the Plan is admitted from
// a repository of the scenario instead of GitHub.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { mock } from 'node:test';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { issueNextStepAdmission } from '@architect-os/sandbox/step-admission-issuer';
import * as real from '@architect-os/sandbox/step-tool';
import { issueFirstPass } from '../../packages/sandbox/features/steps/first-pass.ts';
import { ClaudeBuilder } from '../../packages/sandbox/src/builder.ts';
import { pausing } from '../../packages/sandbox/src/paused-pass.ts';
import { SandboxError } from '../../packages/sandbox/src/port.ts';
import { productionIssuers } from '../../tools/plan/dist/src/infrastructure/admission.js';

const [, , mode, job, script] = process.argv;
/** What each pass of this attempt meets, in the order they are played. */
const plays = JSON.parse(script);
const STEP = 'change';
const start = process.env.EXECUTION_SHA;
const checkout = join(job, 'checkout');
const worktree = join(checkout, '.claude', 'worktrees', STEP);
const git = (...args) =>
  execFileSync('git', args, { cwd: checkout, encoding: 'utf8', env: machineIndependentGitEnvironment() });

// The private authority of this runner: its account has another home than the one of the suite.
const user = os.userInfo();
mock.method(os, 'userInfo', () => ({ ...user, homedir: join(job, 'home') }));
syncBuiltinESMExports();

// The models and efforts the committed specimens prove, which the issuer asks for.
const session = (model, effort) => ({ model, effort, limitSeconds: 600 });
const POLICY = {
  scouts: [{ name: 'history', ...session('claude-sonnet-5-5', 'low') }],
  build: session('claude-sonnet-5-5', 'medium'),
  checks: [{ name: 'unit', command: ['npm', 'test'], limitSeconds: 60 }],
  reviews: [{ name: 'quality', ...session('claude-opus-5-5', 'high') }],
};
mock.module('../../scripts/hosted-build.mjs', {
  exports: {
    admitHostedBuild: async () => {
      git('worktree', 'add', '-q', '-b', 'step/' + STEP, worktree, start);
      const { folder, receipt, host } = issueFirstPass(job, worktree, STEP, POLICY);
      mock.method(productionIssuers, 'next', (request) => issueNextStepAdmission(request, host));
      return { step: STEP, base: STEP, pass: 1, parent: start, worktree, folder, ...receipt };
    },
  },
});

/** The stream of a session, as Claude Code writes one; the client names the error of the API on its own message. */
function stream(model, answer, error) {
  const usage = { input_tokens: 1, output_tokens: 1 };
  const costs = error ? {} : { [model]: { costUSD: 0.25 } };
  const events = [
    {
      type: 'assistant',
      message: { id: 'msg_1', model: error ? '<synthetic>' : model, usage: {} },
      ...(error && { error }),
    },
    {
      type: 'result',
      subtype: 'success',
      is_error: error !== undefined,
      num_turns: 1,
      duration_ms: 1000,
      total_cost_usd: error ? 0 : 0.25,
      result: '',
      permission_denials: [],
      usage: { ...usage, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      modelUsage: costs,
      ...(answer && { structured_output: answer }),
    },
  ];
  return Buffer.from(events.map((event) => JSON.stringify(event) + '\n').join(''));
}

const FILES = [1, 2, 3, 4].map((n) => `src/part${n}.ts`);
const NAMES = { 'scout.json': 'scout', 'code.json': 'build', 'review.json': 'review' };
const started = [];
/** Of each build: whether it found the work an interrupted one left. */
const found = [];
/** How many files the last review refused. */
let open = 0;

/** What a session does and answers when nothing stops it. */
function answerOf(name, play) {
  if (name === 'scout') return { facts: [], open: [] };
  if (name === 'build') {
    // "the same" builds nothing, and its review repeats what the last one said.
    if (play !== 'the same')
      for (const file of FILES)
        writeFileSync(join(worktree, file), `export const written = '${process.pid}.${started.length}';\n`);
    if (play === 'a credential')
      writeFileSync(
        join(worktree, 'src', 'key.ts'),
        `'${['sk', 'ant', 'api03', 'a'.repeat(40)].join('-')}'\n`,
      );
    return undefined;
  }
  const [, files] = /^refused on (\d)$/.exec(play) ?? [];
  open = files === undefined ? (play === 'the same' ? open : 0) : Number(files);
  const findings = FILES.slice(0, open).map((file) => {
    const quote = readFileSync(join(worktree, file), 'utf8').trimEnd();
    return { level: 'rule', file, line: 1, quote, reason: 'Not what the Plan asks.' };
  });
  return {
    verdict: open > 0 ? 'request_changes' : 'accept',
    findings,
    not_checked: [],
    criteria: [],
    claims: [],
  };
}

/** How a session that does not end stops, by the word of the scenario. */
const STOPS = {
  'the limit of the account': 'rate_limit',
  'an overload': 'overloaded',
  'a refused account': 'authentication_failed',
};

/** The provider of the job: the first session a word names "at" stops there; the pass goes on up to it. */
function provider() {
  let left = Infinity;
  const { session, check } = pausing(
    {
      async session(tool, argv, _brief, _limit, onOutput) {
        const name = NAMES[tool];
        const model = argv[argv.indexOf('--model') + 1];
        started.push(name);
        const play = plays[0];
        if (name === 'build') found.push(existsSync(join(worktree, 'src', 'half.ts')));
        const [what, at] = play.split(' at ');
        if (at === name) {
          if (what === 'no sandbox') throw new SandboxError('ISOLATION_UNAVAILABLE', 'no sandbox');
          if (name === 'build') writeFileSync(join(worktree, 'src', 'half.ts'), 'half of the work\n');
          onOutput(stream(model, undefined, STOPS[what] ?? 'unknown'));
          return { exitCode: 1, stopped: left < Infinity };
        }
        onOutput(stream(model, answerOf(name, play)));
        if (name === 'review') plays.shift();
        return { exitCode: 0, stopped: false };
      },
      check: async () => ({ exitCode: 0, stopped: false, output: 'unit\n', cut: false }),
    },
    () => left,
  );
  return {
    session: (tool, ...asked) => {
      // The end of the machine comes before the limit of the session it stops.
      left = plays[0] === 'the end of the machine at ' + NAMES[tool] ? 30 : Infinity;
      return session(tool, ...asked);
    },
    check,
  };
}
mock.module('@architect-os/sandbox/step-tool', {
  exports: {
    ...real,
    stepDependencies: (proc, subscription, credential, endsAt) => {
      assert.ok(endsAt > Date.now() && endsAt < Date.now() + 6 * 3_600_000);
      const { session, check } = provider();
      const quiet = { ...proc, stdout: new PassThrough().resume(), progress: new PassThrough().resume() };
      return {
        ...real.stepDependencies(quiet, subscription, credential, endsAt),
        session,
        check,
        builder: new ClaudeBuilder(session),
      };
    },
  },
});
const host = '../../tools/deliver/dist/src/infrastructure/host-process.js';
mock.module(host, { exports: { ...(await import(host)), runToFile: async () => 0 } });

// The jobs GitHub lists for the run: each earlier attempt started its sessions, then failed.
globalThis.fetch = async (url) => {
  assert.match(url, /\/actions\/runs\/7\/jobs\?filter=all/);
  const jobs = Array.from({ length: Number(process.env.GITHUB_RUN_ATTEMPT) - 1 }, (_, n) => ({
    name: 'loop / build',
    run_attempt: n + 1,
    completed_at: `2026-12-23T0${n}:00:00Z`,
    steps: [{ name: 'Recheck the Plan and run the admitted Step', conclusion: 'failure' }],
  }));
  return Response.json({ jobs });
};

// No sandbox starts here, and the folder of a scenario leaves no room for the socket of one.
mock.module('../../scripts/require-sandbox-room.mjs', { exports: {} });

mkdirSync(join(job, 'home'), { recursive: true });
const said = { log: [], error: [] };
for (const channel of ['log', 'error'])
  mock.method(console, channel, (line) => void said[channel].push(String(line)));
let ended;
try {
  if (mode === 'deliver') {
    const { restoreHostedBuild } = await import('../../scripts/restore-hosted-build.mjs');
    const { build, admission, result } = await restoreHostedBuild();
    ended = { build, step: admission.step, commit: result.commit };
  } else {
    const { runHostedBuild } = await import('../../scripts/run-hosted-build.mjs');
    ended = { status: await runHostedBuild() };
  }
} catch (error) {
  // Every end of the job has a code; anything else is a fault of the scenario.
  if (!/^[A-Z_]+$/.test(error.message)) throw error;
  ended = { refusal: error.message };
}
process.stdout.write(JSON.stringify({ ...ended, started, found, said }));
