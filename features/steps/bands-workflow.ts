import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { DIAGNOSE, HOLD, MODEL_STEP } from '../../tools/watch/src/application/detect.js';
import { ANSWERS } from '../../tools/watch/src/domain/bands.js';
import { ANSWER_MAX, DIAGNOSIS_TOOLS } from '../../tools/watch/src/infrastructure/bands-schema.js';
import { ROOT, Then, When, stored } from './helpers.js';
import { withInput } from '@architect-os/sandbox/child-input';

/** The hosted part of the control bands (docs/design/journal/406.md): .github/workflows/bands.yml and its two scripts. */

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const json = (path: string): unknown => JSON.parse(read(path)) as unknown;

interface Step {
  id?: string;
  if?: string;
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
}
interface Workflow {
  name: string;
  concurrency?: unknown;
  jobs: Record<string, { name?: string; outputs?: Record<string, string>; steps?: Step[] }>;
}

const BREACH = '${{ needs.detect.outputs.breach }}';
const QUEUE = 'watch-intent-${{ github.run_id }}-${{ github.run_attempt }}';

/** The names of the artifacts a job leaves with its run. */
const artifacts = (steps: Step[] | undefined): unknown[] =>
  (steps ?? [])
    .filter((step) => step.uses?.startsWith('actions/upload-artifact@') === true)
    .map((step) => step.with?.['name']);
const runs = (steps: Step[] | undefined, entry: string): number =>
  (steps ?? []).filter((step) => step.run?.includes(`tools/watch/src/bands-hosted.ts ${entry}`)).length;

function assertAgrees(text: string): void {
  const { jobs, concurrency } = parse(text) as Workflow;
  const { detect, diagnose, hold } = jobs;
  assert.deepEqual(concurrency, { group: 'bands', 'cancel-in-progress': false });
  assert.equal(diagnose?.name, DIAGNOSE + BREACH);
  assert.equal(hold?.name, HOLD + BREACH);
  const models = Object.values(jobs).flatMap(({ steps }) =>
    (steps ?? []).filter((step) => step.uses?.startsWith('anthropics/') === true),
  );
  assert.deepEqual(
    models.map((step) => step.name),
    [MODEL_STEP],
  );
  assert.deepEqual([runs(detect?.steps, 'detect'), runs(hold?.steps, 'hold')], [1, 1]);
  // A failure has its own annotation and summary. The JSON log must still be kept on failure.
  const report = detect?.steps?.find((step) => step.run?.includes('$GITHUB_STEP_SUMMARY'));
  assert.equal(report?.if, "${{ failure() && steps.detect.outcome == 'failure' }}");
  assert.ok(report?.run?.includes('::error title=Control bands::'));
  assert.ok(report.run?.includes('metric-unread'));
  const upload = detect?.steps?.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(upload?.if, "${{ !cancelled() && steps.detect.outputs.log != '' }}");
  assert.equal(upload.with?.['path'], '${{ steps.detect.outputs.log }}');
  // The queue of Maintain: watch.yml leaves its intents under the same name.
  assert.deepEqual(artifacts(hold?.steps), [QUEUE]);
  const watch = parse(read('.github/workflows/watch.yml')) as Workflow;
  assert.ok(Object.values(watch.jobs).some(({ steps }) => artifacts(steps).includes(QUEUE)));
}

Then('the control bands and their workflow agree on every name they share', function () {
  assertAgrees(read('.github/workflows/bands.yml'));
  const metric = json('tools/watch/ci-test-failure-rate.json') as { diagnoses: { workflow: string } };
  assert.equal(metric.diagnoses.workflow, 'bands.yml');
  const { tiers } = parse(read('tools/watch/bands.yaml')) as { tiers: Record<string, { tools?: string }> };
  assert.deepEqual(
    Object.values(tiers).map(({ tools }) => tools),
    [undefined, DIAGNOSIS_TOOLS, DIAGNOSIS_TOOLS],
  );
  const text = { type: 'string', minLength: 1, maxLength: ANSWER_MAX };
  assert.deepEqual(json('.github/claude-bands/diagnosis.schema.json'), {
    type: 'object',
    additionalProperties: false,
    required: [...ANSWERS, 'revert'],
    properties: {
      ...Object.fromEntries(ANSWERS.map((name) => [name, text])),
      revert: { type: 'string', maxLength: 40 },
    },
  });
});

const CHANGES: Record<string, [string, string]> = {
  'another name for the job of the model': ['name: Diagnose ${{', 'name: Diagnosis of ${{'],
  'another name for the job that holds': ['name: Hold ${{', 'name: Keep ${{'],
  'another name for the step of the model': [`name: ${MODEL_STEP}`, 'name: Ask Claude'],
  'another name for the queue': ['name: watch-intent-', 'name: bands-intent-'],
  'a step that runs another entry': ['bands-hosted.ts hold', 'bands-hosted.ts detect'],
  'the two runs side by side': ['concurrency:\n  group: bands\n  cancel-in-progress: false\n', ''],
  'an error reported on success': ["failure() && steps.detect.outcome == 'failure'", 'success()'],
  'no error annotation': ['::error title=Control bands::', 'Control bands'],
  'a log kept only on success': [
    '!cancelled() && steps.detect.outputs.log',
    'success() && steps.detect.outputs.log',
  ],
};

Then('a workflow of the control bands with {} is refused', function (change: string) {
  const [find, replace] = CHANGES[change] ?? [];
  assert.ok(find !== undefined && replace !== undefined, `no change named "${change}"`);
  const text = read('.github/workflows/bands.yml');
  assert.ok(text.includes(find), `the committed workflow no longer has: ${find}`);
  assert.throws(() => assertAgrees(text.replace(find, () => replace)), assert.AssertionError);
});

Then('every step the metric names is in the workflows of the gate', function () {
  const metric = json('tools/watch/ci-test-failure-rate.json') as {
    workflow: string;
    refusals: string[];
    derived: string[];
  };
  const named = [metric.workflow, 'gate-run.yml', 'gate-lane.yml'].flatMap((file) =>
    Object.values((parse(read(`.github/workflows/${file}`)) as Workflow).jobs).flatMap(({ steps }) =>
      (steps ?? []).map((step) => step.name),
    ),
  );
  assert.ok(metric.refusals.length > 0 && metric.derived.length > 0);
  for (const name of [...metric.refusals, ...metric.derived])
    assert.ok(named.includes(name), `no workflow of the gate has the step: ${name}`);
});

/** The guard as Claude Code runs it: python3 alone, an empty environment, the call on stdin. */
function guard(input: string): { status: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = withInput(input, (stdin) =>
    spawnSync('python3', ['-I', join(ROOT, '.github/claude-bands/run-view-guard.py')], {
      stdio: [stdin],
      env: {},
      encoding: 'utf8',
    }),
  );
  return { status, stdout, stderr };
}
/** A feature writes a line break of a command as `\n`. */
const shellCall = (command: string): string =>
  JSON.stringify({ tool_name: 'Bash', tool_input: { command: command.replaceAll('\\n', '\n') } });

function assertRefused(input: string): void {
  const { status, stdout, stderr } = guard(input);
  assert.deepEqual({ status, stderr }, { status: 0, stderr: '' });
  const { hookSpecificOutput: decision } = JSON.parse(stdout) as {
    hookSpecificOutput: Record<string, string>;
  };
  assert.equal(decision['hookEventName'], 'PreToolUse');
  assert.equal(decision['permissionDecision'], 'deny');
  assert.match(decision['permissionDecisionReason'] ?? '', /^Only `gh run view <run>` is allowed/);
}

Then('the guard of the runs lets through {string}', function (command: string) {
  assert.deepEqual(guard(shellCall(command)), { status: 0, stdout: '', stderr: '' });
});
Then('the guard of the runs refuses {string}', function (command: string) {
  assertRefused(shellCall(command));
});
Then(/^the guard of the runs refuses the call (.+)$/, function (call: string) {
  assertRefused(call);
});

/** A checkout of main and its remote, both on this machine. */
interface Trial {
  repo: string;
  origin: string;
  /** The head of main, the commit of the run. */
  base: string;
  before: string;
  run: () => { status: number | null; stderr: string; output: string };
  /** The commit the script was asked to revert. */
  asked: string;
}
const BRANCH = 'bands/ci_test_failure_rate-2026-12-21-3sigma';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function write(repo: string, path: string, text: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

function commit(repo: string, files: Record<string, string>, message: string): string {
  for (const [path, text] of Object.entries(files)) write(repo, path, text);
  git(repo, 'add', '--all');
  git(repo, 'commit', '-qm', message);
  return git(repo, 'rev-parse', 'HEAD');
}

/** What main holds in each situation, and what the script is asked. */
const SITUATIONS: Record<
  string,
  {
    /** Writes commits after the first one and gives the commit to revert; without it, one commit that breaks a.txt. */
    main?: (repo: string) => string;
    environment?: Record<string, string | undefined>;
    remote?: (repo: string, origin: string) => void;
    twice?: true;
  }
> = {
  'the last commit': {},
  'the last commit, a second time': { twice: true },
  'a commit under a later one': {
    main: (repo) => {
      const asked = commit(repo, { 'a.txt': 'broken\n' }, 'Break a');
      commit(repo, { 'b.txt': 'later\n' }, 'Change b');
      return asked;
    },
  },
  'a commit outside main': {
    main: (repo) => {
      git(repo, 'checkout', '-q', '-b', 'side');
      const asked = commit(repo, { 'side.txt': 'x\n' }, 'Aside');
      git(repo, 'checkout', '-q', 'main');
      return asked;
    },
  },
  'a commit that is no full SHA': { main: () => 'main' },
  'a merge': {
    main: (repo) => {
      git(repo, 'checkout', '-q', '-b', 'side');
      commit(repo, { 'side.txt': 'x\n' }, 'Aside');
      git(repo, 'checkout', '-q', 'main');
      commit(repo, { 'b.txt': 'x\n' }, 'Change b');
      git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge', 'side');
      return git(repo, 'rev-parse', 'HEAD');
    },
  },
  'the first commit': { main: (repo) => git(repo, 'rev-list', '--max-parents=0', 'HEAD') },
  'a commit that changes a workflow': {
    main: (repo) => commit(repo, { 'b.txt': 'x\n', '.github/workflows/gate.yml': 'x\n' }, 'Change the gate'),
  },
  'a commit that moves a workflow away': {
    main: (repo) => {
      git(repo, 'mv', '.github/workflows/old.yml', 'old.yml');
      return commit(repo, {}, 'Move a workflow');
    },
  },
  'a commit a later one rewrote': {
    main: (repo) => {
      const asked = commit(repo, { 'a.txt': 'broken\n' }, 'Break a');
      commit(repo, { 'a.txt': 'mended\n' }, 'Mend a');
      return asked;
    },
  },
  'a commit already reverted': {
    main: (repo) => {
      const asked = commit(repo, { 'a.txt': 'broken\n' }, 'Break a');
      git(repo, 'revert', '--no-edit', asked);
      return asked;
    },
  },
  'the last commit for a breach of 2 sigma': {
    environment: { BREACH: 'ci_test_failure_rate-2026-12-21-2sigma' },
  },
  'the last commit for a breach that is no name': {
    environment: { BREACH: 'ci_test_failure_rate-2026-12-21-3sigma\nx=y' },
  },
  'the last commit without a token': { environment: { GITHUB_TOKEN: '' } },
  'the last commit from another checkout': { environment: { GITHUB_SHA: 'a'.repeat(40) } },
  'the last commit onto a branch that exists': {
    remote: (repo, origin) => void git(repo, 'push', '-q', origin, `HEAD:refs/heads/${BRANCH}`),
  },
  'the last commit onto a remote that refuses': {
    remote: (_repo, origin) =>
      writeFileSync(join(origin, 'hooks/update'), '#!/bin/sh\nexit 1\n', { mode: 0o700 }),
  },
  'the last commit onto a remote that is gone': {
    remote: (repo, origin) => {
      git(repo, 'config', '--unset-all', `url.${origin}.insteadOf`);
      git(repo, 'config', `url.${origin}-gone.insteadOf`, 'https://github.com/cdeust/architect-os');
    },
  },
};

const refs = ({ repo, origin }: Pick<Trial, 'repo' | 'origin'>): string =>
  git(repo, 'ls-remote', '--heads', origin);

When('the script reverts {}', function (name: string) {
  const situation = SITUATIONS[name];
  assert.ok(situation !== undefined, `no situation named "${name}"`);
  const dir = mkdtempSync(join(tmpdir(), 'aos-bands-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'checkout');
  const origin = join(dir, 'origin.git');
  const output = join(dir, 'outputs');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'init', '--bare', '-q', origin);
  git(repo, 'config', 'user.name', 'Fixture');
  git(repo, 'config', 'user.email', 'fixture@example.invalid');
  commit(repo, { 'a.txt': 'whole\n', 'b.txt': 'whole\n', '.github/workflows/old.yml': 'x\n' }, 'Start');
  const asked = situation.main?.(repo) ?? commit(repo, { 'a.txt': 'broken\n' }, 'Break a');
  git(repo, 'push', '-q', origin, 'HEAD:refs/heads/main');
  const base = git(repo, 'rev-parse', 'HEAD');
  // The address of the script leads to the bare repository, and git may use no other transport.
  git(repo, 'config', 'protocol.allow', 'never');
  git(repo, 'config', 'protocol.file.allow', 'always');
  git(repo, 'config', `url.${origin}.insteadOf`, 'https://github.com/cdeust/architect-os');
  situation.remote?.(repo, origin);
  const run: Trial['run'] = () => {
    // A hosted run starts from a new checkout of the commit of the run.
    git(repo, 'checkout', '-q', '--detach', base);
    writeFileSync(output, '');
    const ended = spawnSync(process.execPath, [join(ROOT, 'scripts/prepare-revert.mjs')], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_TOKEN: 'fixture',
        GITHUB_SHA: base,
        GITHUB_OUTPUT: output,
        BREACH: BRANCH.slice('bands/'.length),
        REVERT: asked,
        ...situation.environment,
      },
    });
    return { status: ended.status, stderr: ended.stderr, output: readFileSync(output, 'utf8') };
  };
  const trial: Trial = { repo, origin, asked, base, before: refs({ repo, origin }), run };
  const first = run();
  if (situation.twice === true) assert.equal(first.status, 0, first.stderr);
  this.state['bands-revert'] = { trial, ended: situation.twice === true ? run() : first };
});

interface Ended {
  trial: Trial;
  ended: ReturnType<Trial['run']>;
}

Then('the branch of the breach holds one commit on main, which undoes that commit alone', function () {
  const { trial, ended } = stored<Ended>(this, 'bands-revert');
  assert.deepEqual({ status: ended.status, stderr: ended.stderr }, { status: 0, stderr: '' });
  const { repo, origin, asked, base } = trial;
  const [head] = git(repo, 'ls-remote', '--heads', origin, `refs/heads/${BRANCH}`).split('\t');
  assert.ok(head);
  assert.equal(refs(trial), `${head}\trefs/heads/${BRANCH}\n${trial.before}`);
  assert.equal(git(repo, 'rev-parse', `${head}^`), base);
  // The change of the branch is the change of the commit, the other way round.
  assert.equal(git(repo, 'diff', `${head}^`, head), git(repo, 'diff', asked, `${asked}^`));
  assert.equal(git(repo, 'show', '-s', '--format=%an %ae', head), 'Architect OS bands@architect-os.invalid');
  assert.equal(
    ended.output,
    `branch=${BRANCH}\nhead=${head}\ntitle=Revert ${asked.slice(0, 12)} after the breach ${BRANCH.slice('bands/'.length)}\n`,
  );
});

Then('it stops with {string} and the remote is unchanged', function (refusal: string) {
  const { trial, ended } = stored<Ended>(this, 'bands-revert');
  assert.deepEqual(ended, {
    status: 1,
    stderr: `::error title=Control bands::${refusal}\n`,
    output: '',
  });
  assert.equal(refs(trial), trial.before);
});
