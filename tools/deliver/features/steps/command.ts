import { FileLog } from '../../src/infrastructure/file-log.js';
import { gateRuntime } from './gate-runtime.js';
import { requiredStepChecks } from '@architect-os/sandbox/launcher-delivery-target';
import { nativeSpecimenRouteSchema } from '@architect-os/sandbox/step-admission';
import { runLocations } from '@architect-os/sandbox/runtime-context';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import {
  deliverDependencies,
  hostEnvironment,
  parseArguments,
  runDeliver,
  type DeliverDependencies,
} from '../../src/main.js';
import { createHash } from 'node:crypto';
import { pullRequestBody, type Delivered } from '../../src/domain/pull-request.js';
import { httpsAddress } from '../../src/domain/requirements.js';
import { tokenConfiguration } from '../../src/infrastructure/git-repository.js';
import { runToEnd } from '../../src/infrastructure/host-process.js';
import { STEP_REPORT, STEP_REPORT_PATH, stepRecord, stepRecordText } from './record-fixture.js';
import { committedNames, hostOf, temporaryDirectory } from './fixtures.js';
import { ghForge, keyOf, pullText, REPO, type GhForgeFixture } from './gh-fixture.js';
import { gitFixture, type GitFixture } from './git-fixture.js';
import { REPOSITORY, Given, Then, When, type DeliverWorld } from './support.js';
import { COMMITTED_TARGET, holder } from './target.js';

// The command as a whole (command.feature): the real adapters over a throwaway repository with a bare remote, the
// scripted client of the forge, the fixture gate and a temporary home. Nothing reaches the network. The command runs
// from a launcher: a linked worktree of that repository, whose commit records the target description.

const FAKE_GATE = `${REPOSITORY}tools/deliver/fixtures/fake-gate.mjs`;
const COMMITTED = `${REPOSITORY}tools/deliver/deliver.json`;
const LOG = 'state/deliveries.jsonl';
const LOG_TEMPLATE = '${state}/deliveries.jsonl';
/** Where a launcher commits its target description. */
const TARGET = 'tools/deliver/targets/architect-os.json';
/** The verdict jobs of gate-run.yml, under the job that calls it: the committed target requires the first. */
const LINUX = 'gate / gate-linux';
const MACOS = 'gate / gate-macos';

interface Command {
  git: GitFixture;
  gh: GhForgeFixture;
  home: string;
  /** The home the command is told, when it is not the temporary one. */
  runtimeRoot: string;
  /** The environment of the process the command is started in: the host variables of the descriptive file, and what a scenario adds. */
  environment: Record<string, string>;
  /** Another bare repository, when a scenario makes one. */
  other?: string;
  /** The program that a scenario names as the GIT_SSH_COMMAND and the GIT_ASKPASS of the process. */
  witness?: string;
  /** The file that the pre-push hook of the worktree writes when it runs. */
  hookWitness?: string;
  /** The exit code the gate ends with; 0 leaves a verdict naming the commit. */
  gateCode: number;
  /** The receipt of the gate names the destination `p0`. */
  gateDestination: boolean;
  /** The descriptive file the command is given. */
  config: string;
  /** The checkout the command runs from. */
  launcher: string;
  /** The host authority directory holding sealed Step admission receipts. */
  authority: string;
  /** The git wrapper that routes offline fetch/push for the admitted GitHub URL to `git.bare`. */
  gitProgram: string;
  /** The Step record committed on `h1` (with `tree.commit = p0` and `admission_sha256`). */
  record: ReturnType<typeof stepRecord>;
  /** The SHA-256 of the target description recorded in the admission receipt. */
  admittedTargetSha: string;
  /** What the scenario changed in the target description, in order; kept when the description is committed again. */
  targetChanges: ((target: Record<string, unknown>) => void)[];
  stdout: string;
  stderr: string;
  code?: number;
}

export const commandOf = (world: DeliverWorld): Command => world.state['command'] as Command;

const sha256Text = (text: string): string => createHash('sha256').update(text).digest('hex');

type OpenAIRoles = 'none' | 'review' | 'both';

/** Builds and writes a sealed Step admission receipt in `authority` and returns its `approved_sha256`. */
function writeAdmissionReceipt(
  authority: string,
  worktree: string,
  commit: string,
  tree: string,
  target: { path: string; sha256: string; repository: string; destination: string },
  openAI: OpenAIRoles,
): string {
  const step = 'step';
  const review = {
    drafter: { provider: 'openai', model: 'fixture-author' },
    reviewer: { provider: 'google', model: 'fixture-reviewer' },
    status: 'clear',
  };
  const define = sha256Text('define');
  const manifest = {
    version: 1,
    run_id: 'fixture-run',
    step,
    source_sha256: {
      define,
      proposal: sha256Text('proposal'),
      reviewed_plan: sha256Text('reviewed-plan'),
      policy: sha256Text('policy'),
    },
    files_sha256: { 'brief.md': '1'.repeat(64), 'step.json': '2'.repeat(64) },
  };
  const expected = { verdict: 'pass', findings: [] };
  const caseInput = { id: 'build-anchor', input_sha256: sha256Text('input'), expected };
  const payload = {
    step,
    worktree: { root: worktree, commit, tree, clean: true },
    manifest,
    approval: { version: 1, decision: 'approve', approval_sha256: sha256Text(JSON.stringify(manifest)) },
    inputs_sha256: { 'brief.md': '1'.repeat(64), 'step.json': '2'.repeat(64) },
    launcher_sha256: sha256Text('launcher'),
    define: { sha256: define, review },
    plan: {
      sha256: manifest.source_sha256.proposal,
      define_sha256: define,
      raw_receipt_sha256: manifest.source_sha256.reviewed_plan,
      review,
    },
    specimens: (openAI === 'none' ? ['build'] : ['build', 'review:correctness']).map((role) => ({
      role,
      ...(openAI === 'both' || role === 'review:correctness'
        ? {
            model: { provider: 'openai', model: 'fixture-' + role.split(':')[0] },
            native_backend: nativeSpecimenRouteSchema.shape.backend.value,
            host_policy_sha256: sha256Text('host'),
          }
        : { model: { provider: 'anthropic', model: 'claude-sonnet-5-5' } }),
      prompt_sha256: sha256Text('prompt'),
      oracle_sha256: sha256Text('oracle'),
      cases_sha256: sha256Text(JSON.stringify([caseInput])),
      results: [{ ...caseInput, observed: expected }],
    })),
    target,
  };
  const approved_sha256 = sha256Text(JSON.stringify(payload));
  const receiptPath = join(authority, `${step}-${approved_sha256}.json`);
  writeFileSync(receiptPath, JSON.stringify({ version: 1, approved_sha256, payload }), { mode: 0o600 });
  return approved_sha256;
}

/** The green run of the push entry the forge of the command answers for `h1`. */
function planGreenRun(command: Command): void {
  const { git } = command;
  command.gh.hasRun(git.hashOf('h1'), {
    id: 42,
    completed: true,
    // A run of the push entry as GitHub lists it: the jobs of gate-run.yml under the job that calls it, the job
    // that signs the receipt, and the two jobs of the entry that repeat a verdict, which the delivery does not read.
    jobs: [
      LINUX,
      MACOS,
      'gate / gate-linux-plan',
      'gate / gate-linux-proof / proof',
      'gate / gate-linux-record',
      'gate / gate-linux-admission',
      'gate / gate-linux-evidence',
      'gate / gate-linux-units',
      ...[1, 2, 3].flatMap((number) => [
        'gate / gate-linux-cucumber-' + number,
        'gate / gate-linux-first-' + number + ' / work',
        'gate / gate-linux-lane-' + number + ' / work',
        'gate / gate-linux-unit-' + number + ' / work',
      ]),
      'gate / sign',
      'gate-linux',
      'gate-macos',
    ].map((name) => ({ name, conclusion: 'success', hadRunner: true, failedStep: false })),
  });
}

/** Re-writes the admission receipt and updates `steps/step/record.json` on a new `h1` pointing to `targetPath`. */
export function rebindReceiptTarget(
  command: Command,
  targetPath: string,
  targetBytes: Buffer,
  repo = REPO,
  openAI: OpenAIRoles = 'none',
): void {
  const { git } = command;
  const parentHash = git.hashOf('p0');
  const parentTree = git.git(git.work, 'rev-parse', `${parentHash}^{tree}`).trim();
  const targetSha = createHash('sha256').update(targetBytes).digest('hex');
  const digest = writeAdmissionReceipt(
    command.authority,
    realpathSync(git.work),
    parentHash,
    parentTree,
    {
      path: targetPath,
      sha256: targetSha,
      repository: repo,
      destination: 'main',
    },
    openAI,
  );
  command.admittedTargetSha = targetSha;
  const record = {
    ...stepRecord(),
    checks: requiredNames().map((name) => ({ name, passed: true, stopped: false, durationSeconds: 1 })),
    tree: { commit: parentHash, tree: parentTree, clean: true },
    admission_sha256: digest,
    ...(openAI === 'both' && {
      kept: {
        run: 'rBuild1',
        files: Object.fromEntries(
          [
            'review.correctness.verdict.json',
            ...requiredNames().map((name) => 'check.' + name + '.json'),
          ].map((file) => [file, sha256Text(file)]),
        ),
      },
    }),
  };
  command.record = record;
  git.commitWith('h1', 'p0', {
    file: { path: 'steps/step/record.json', text: `${JSON.stringify(command.record, null, 2)}\n` },
    files: [{ path: STEP_REPORT_PATH, text: STEP_REPORT }],
  });
  writeFileSync(join(command.home, 'gate-hash'), git.hashOf('h1'));
  command.gh.hasBranch('deliver/step', git.hashOf('h1'));
  const committed = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8')) as {
    requires: { ci: { workflow: string } };
  };
  planGreenRun(command);
  assert.ok(committed.requires.ci.workflow);
}

/** The names of the checks the committed target asks of a Step, which the record of the scenario holds, each passed. */
function requiredNames(): string[] {
  const required = requiredStepChecks(JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8')));
  assert.ok(required !== 'none', 'the committed target asks no check');
  return required.map((check) => (typeof check === 'string' ? check : check.name));
}

/** Commits `content` as the target description of the launcher of the command. */
export function commitTarget(command: Command, content: string | Buffer): void {
  const path = join(command.launcher, TARGET);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  command.git.git(command.launcher, 'add', '--all');
  command.git.git(
    command.launcher,
    'commit',
    '--quiet',
    '--allow-empty',
    '--message',
    'the target description',
  );
}

/** The target description of this repository, with the gate of the scenario as its gate command, and its changes. */
function targetOf(command: Command): Record<string, unknown> {
  const target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8')) as Record<string, unknown>;
  // This fixture represents the operator CLI even when the real repository declares an App.
  const [requires, identity] = holder(target, 'requires.identity');
  requires[identity] = 'operator';
  const gateCommand = [
    process.execPath,
    join(command.home, 'run-gate.mjs'),
    command.gateCode === 0 ? 'head' : 'none',
  ];
  // The report of the receipt names the destination the gate judged the commit against: `p0`, unless none.
  const destination = command.gateDestination ? command.git.hashOf('p0') : 'none';
  const [gate, key] = holder(target, 'requires.gate.command');
  gate[key] = [...gateCommand, String(command.gateCode), destination];
  for (const change of command.targetChanges) change(target);
  return target;
}

/** Commits the target description of the scenario in the launcher. */
function writeTarget(command: Command): void {
  commitTarget(command, JSON.stringify(targetOf(command)));
}

/** Sets a key of the target description by its dotted path, and commits it in the launcher. */
function changeTarget(command: Command, path: string, value: unknown): void {
  command.targetChanges.push((target) => {
    const [at, key] = holder(target, path);
    at[key] = value;
  });
  writeTarget(command);
}

Given(
  'a delivery command over a throwaway repository, the commit {string} ahead of the destination at {string}',
  function (commit: string, parent: string) {
    const git = gitFixture(this);
    git.commit(parent, undefined);
    git.setRemote('main', parent);
    // What the gate leaves in the worktree is not a change of the tree.
    writeFileSync(join(git.work, '.gitignore'), 'reports/\n');
    const parentHash = git.hashOf(parent);
    const parentTree = git.git(git.work, 'rev-parse', `${parentHash}^{tree}`).trim();
    const home = temporaryDirectory(this);
    const authority = join(home, 'step-admission');
    mkdirSync(authority, { mode: 0o700 });
    // The launcher: another checkout of the same repository, at the destination, which commits the description.
    const launcher = join(git.root, 'launcher');
    git.git(git.work, 'worktree', 'add', '--quiet', '--detach', launcher, parentHash);
    // Point origin to the canonical GitHub URL; a thin offline wrapper redirects only fetch/push to `git.bare`.
    git.git(git.work, 'remote', 'set-url', 'origin', `https://github.com/${REPO}.git`);
    const gitProgram = join(home, 'git-offline');
    writeFileSync(
      gitProgram,
      `#!/bin/sh\nfor arg in "$@"; do\n  case "$arg" in\n    fetch|push)\n      exec git -c "url.${git.bare}.insteadOf=https://github.com/${REPO}.git" "$@"\n      ;;\n  esac\ndone\nexec git "$@"\n`,
      { mode: 0o755 },
    );
    // Temporary initial commit for h1 so targetOf(command) has a hash for fake-gate, then re-bound with receipt.
    git.commitWith(commit, parent, {
      file: { path: 'steps/step/record.json', text: stepRecordText() },
      files: [{ path: STEP_REPORT_PATH, text: STEP_REPORT }],
    });
    // The runs of the forge carry the display name the committed target asks for: the push entry of the gate.
    const committed = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8')) as {
      requires: { ci: { workflow: string } };
    };
    const gh = ghForge(this, committed.requires.ci.workflow);
    const runtime = gateRuntime(this);
    const runtimeRoot = runtime.root;
    const command: Command = {
      runtimeRoot,
      git,
      gh,
      home,
      environment: {
        ...(hostOf(this).env as Record<string, string>),
        ...runtime.env,
        ARCHITECT_OS_HOST_XDG_CONFIG_HOME: 'set:' + home,
      },
      gateCode: 0,
      gateDestination: true,
      config: join(home, 'deliver.json'),
      launcher,
      authority,
      gitProgram,
      record: stepRecord(),
      admittedTargetSha: '',
      targetChanges: [],
      stdout: '',
      stderr: '',
    };
    writeFileSync(
      join(home, 'run-gate.mjs'),
      `import { readFileSync } from 'node:fs';\nimport { spawnSync } from 'node:child_process';\nconst [mode, code, dest] = process.argv.slice(2);\nconst sha = mode === 'head' ? readFileSync(${JSON.stringify(join(home, 'gate-hash'))}, 'utf8').trim() : 'none';\nconst r = spawnSync(process.execPath, [${JSON.stringify(FAKE_GATE)}, 'publish', sha, code, dest], { stdio: 'inherit' });\nprocess.exitCode = r.status ?? 1;\n`,
    );
    this.state['command'] = command;
    writeFileSync(command.config, readFileSync(COMMITTED));
    writeTarget(command);
    const targetPath = realpathSync(join(launcher, TARGET));
    const targetBytes = readFileSync(targetPath);
    rebindReceiptTarget(command, targetPath, targetBytes);
  },
);

Given('the gate of the delivery command is red from now on', function () {
  commandOf(this).gateCode = 1;
  writeTarget(commandOf(this));
});

Given('the receipt of the gate of the delivery command names no destination', function () {
  commandOf(this).gateDestination = false;
  writeTarget(commandOf(this));
});

Given(
  'the scripted forge of the delivery command shows the new pull request at the parent for {int} reads',
  function (reads: number) {
    const { gh, git } = commandOf(this);
    const stale = pullText(1, 'deliver/step', git.hashOf('p0'));
    const fresh = pullText(1, 'deliver/step', git.hashOf('h1'));
    // Each read of the list answers the stale head once, then the next answer; the last one is the delivered commit.
    type Answer = { stdout: string; then?: Record<string, Answer> };
    let list: Answer = { stdout: JSON.stringify([fresh]) };
    for (let read = 1; read < reads; read++) {
      list = { stdout: JSON.stringify([stale]), then: { [keyOf('pulls', 'deliver/step')]: list } };
    }
    gh.answers('open', '', {
      stdout: JSON.stringify(stale),
      then: { [keyOf('pulls', 'deliver/step')]: list },
    });
  },
);

Given(
  'the scripted forge of the delivery command answers that the destination holds the commit',
  function () {
    commandOf(this).gh.answersMerged();
  },
);

Given('a file of the delivery command worktree changes', function () {
  commandOf(this).git.touchWorktree();
});

Given(
  'the forge of the delivery command exits {int} for the runs of {string}',
  function (code: number, commit: string) {
    const command = commandOf(this);
    command.gh.answers('runs', command.git.hashOf(commit), {
      exit: code,
      stdout: JSON.stringify({ message: 'MARKER-9c2e', status: '404' }),
    });
  },
);

Given('the forge of the delivery command answers the runs of {string} again', function (commit: string) {
  assert.equal(commit, 'h1');
  planGreenRun(commandOf(this));
});

Given(
  'the descriptive file of the delivery command has {string} set to {int}',
  function (key: string, value: number) {
    const committed = JSON.parse(readFileSync(COMMITTED, 'utf8')) as Record<string, unknown>;
    writeFileSync(commandOf(this).config, JSON.stringify({ ...committed, [key]: value }));
  },
);

Given(
  'the target description of the delivery command has {string} set to {int}',
  function (path: string, value: number) {
    changeTarget(commandOf(this), path, value);
  },
);

Given(
  'the target description of the delivery command has {string} set to {string}',
  function (path: string, value: string) {
    changeTarget(commandOf(this), path, JSON.parse(value));
  },
);

Then('the scripted forge of the delivery command was asked for no run', function () {
  const runs = commandOf(this)
    .gh.asked()
    .filter((line) => line.includes('/actions/runs'));
  assert.deepEqual(runs, []);
});

Given(
  'the commit of the launcher of the delivery command records {string} as its target description',
  function (text: string) {
    commitTarget(commandOf(this), text);
  },
);

Given(
  'the commit of the launcher of the delivery command records a target description with a byte that is not UTF-8',
  function () {
    const command = commandOf(this);
    // The description of the scenario, valid but for one byte of a text of it: a loose decoding would accept it.
    const bytes = Buffer.from(JSON.stringify({ ...targetOf(command), description: 'a?b' }));
    bytes[bytes.indexOf('a?b') + 1] = 0xff;
    commitTarget(command, bytes);
  },
);

Given('the commit of the launcher of the delivery command records no target description', function () {
  const command = commandOf(this);
  rmSync(join(command.launcher, TARGET));
  command.git.git(command.launcher, 'add', '--all');
  command.git.git(command.launcher, 'commit', '--quiet', '--message', 'no target description');
});

Given(
  'the commit of the launcher of the delivery command records a link as its target description',
  function () {
    const command = commandOf(this);
    const path = join(command.launcher, TARGET);
    // The link leads to a description the schema accepts: only its kind makes it refused.
    writeFileSync(`${path}.kept`, readFileSync(path));
    rmSync(path);
    symlinkSync('architect-os.json.kept', path);
    command.git.git(command.launcher, 'add', '--all');
    command.git.git(command.launcher, 'commit', '--quiet', '--message', 'a link');
  },
);

Given(
  'the target description of the launcher of the delivery command is changed on the disk without a commit',
  function () {
    appendFileSync(join(commandOf(this).launcher, TARGET), '\n');
  },
);

Given(
  'the target description of the launcher of the delivery command is removed from the disk without a commit',
  function () {
    rmSync(join(commandOf(this).launcher, TARGET));
  },
);

Given(
  'the delivery command runs from a launcher of another repository, which commits the same description',
  function () {
    const command = commandOf(this);
    const description = JSON.stringify(targetOf(command));
    command.launcher = join(command.git.root, 'elsewhere');
    mkdirSync(command.launcher);
    command.git.git(command.launcher, 'init', '--quiet');
    commitTarget(command, description);
    rebindReceiptTarget(command, join(realpathSync(command.launcher), TARGET), Buffer.from(description));
  },
);

Given('the delivery command runs from a launcher whose repository has no commit', function () {
  const command = commandOf(this);
  command.launcher = join(command.git.root, 'unborn');
  mkdirSync(command.launcher);
  command.git.git(command.launcher, 'init', '--quiet');
  rebindReceiptTarget(command, join(realpathSync(command.launcher), TARGET), Buffer.from('{}'));
});

Given(
  'the delivery command runs from a launcher unpacked in an ignored directory of the repository to deliver, whose commit records a copy of the description at its root',
  function () {
    const command = commandOf(this);
    const { git } = command;
    const description = JSON.stringify(targetOf(command));
    // No checkout of its own: git answers for the repository around it, whose commit holds the same bytes at its root.
    writeFileSync(join(git.work, '.gitignore'), 'reports/\nvendor/\n');
    const unpacked = join(git.work, 'vendor/aos');
    for (const root of [unpacked, git.work]) {
      mkdirSync(dirname(join(root, TARGET)), { recursive: true });
      writeFileSync(join(root, TARGET), description);
    }
    git.commitEverything();
    command.launcher = unpacked;
    rebindReceiptTarget(command, join(realpathSync(command.launcher), TARGET), Buffer.from(description));
  },
);

Given('the delivery command is given its launcher by a path that ends with a separator', function () {
  commandOf(this).launcher += '/';
});

Given(
  'the target description of the launcher of the delivery command is replaced on the disk by a link to a copy of it, without a commit',
  function () {
    const path = join(commandOf(this).launcher, TARGET);
    const copy = join(temporaryDirectory(this), 'copy.json');
    writeFileSync(copy, readFileSync(path));
    rmSync(path);
    symlinkSync(copy, path);
  },
);

Given(
  'the directory of the target description of the launcher of the delivery command is replaced on the disk by a link to a copy of it, without a commit',
  function () {
    const directory = dirname(join(commandOf(this).launcher, TARGET));
    const copy = join(temporaryDirectory(this), 'targets');
    cpSync(directory, copy, { recursive: true });
    rmSync(directory, { recursive: true });
    symlinkSync(copy, directory);
  },
);

Given('the delivery command runs from a launcher that is in no repository', function () {
  const command = commandOf(this);
  command.launcher = temporaryDirectory(this);
  rebindReceiptTarget(command, join(realpathSync(command.launcher), TARGET), Buffer.from('{}'));
});

Given(
  'the admission receipt of the delivery command points to an external host target with gate {string}',
  function (gateMode: string) {
    const command = commandOf(this);
    const external = join(command.home, 'external-target.json');
    const raw = {
      description: 'External host target.',
      repository: REPO,
      remote: 'origin',
      destination: 'main',
      workPrefix: 'deliver/',
      pullRequestTitle: 'Deliver the step ${name}',
      trialPrefix: 'sentinel/gate-1a-',
      requires: {
        step: { outcome: 'passed', checks: 'none' },
        gate: gateMode === 'declared' ? { command: ['npm', 'run', 'gate'] } : 'none',
        ci: 'none',
        identity: 'operator',
      },
      appendOnly: [],
    };
    const bytes = Buffer.from(JSON.stringify(raw));
    writeFileSync(external, bytes);
    rebindReceiptTarget(command, realpathSync(external), bytes);
  },
);

Given('the remote of the delivery command points to {string}', function (url: string) {
  const { git, work } = commandOf(this).git;
  git(work, 'remote', 'set-url', 'origin', url);
});

Given('the scripted forge of the delivery command reports canonical name {string}', function (name: string) {
  commandOf(this).gh.answers('repo', '', { stdout: JSON.stringify({ full_name: name }) });
});

Given(
  'the scripted forge of the delivery command answers for the account {string}',
  function (account: string) {
    commandOf(this).gh.setIdentity(account);
  },
);

/**
 * Puts before the git of the command a program that records, for each call, how many configuration entries its
 * environment gives it (`none` without any), then its arguments.
 */
Given('the git of the delivery command records the configuration its environment gives it', function () {
  const command = commandOf(this);
  const recorder = join(temporaryDirectory(this), 'git-recording');
  writeFileSync(
    recorder,
    [
      '#!/bin/sh',
      `printf '%s %s\\n' "\${GIT_CONFIG_COUNT:-none}" "$*" >> "$0.count"`,
      'i=0; entries=""',
      'while [ "$i" -lt "${GIT_CONFIG_COUNT:-0}" ]; do',
      '  eval "key=\\$GIT_CONFIG_KEY_$i; value=\\$GIT_CONFIG_VALUE_$i"',
      '  entries="$entries$key=$value|"; i=$((i + 1))',
      'done',
      `printf '%s %s\\n' "$entries" "$*" >> "$0.entries"`,
      `exec '${command.gitProgram}' "$@"`,
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  command.gitProgram = recorder;
});

/** The count each recorded call received, for the calls that reach the remote (`remote`) or for every call. */
function configurationCounts(world: DeliverWorld, scope: 'remote' | 'every'): string[] {
  const calls = readFileSync(`${commandOf(world).gitProgram}.count`, 'utf8')
    .trimEnd()
    .split('\n');
  const kept = scope === 'every' ? calls : calls.filter((call) => / (fetch|push) /.test(call));
  assert.ok(kept.length > 0);
  return kept.map((call) => call.slice(0, call.indexOf(' ')));
}

Then(
  'every fetch and push of the git of the delivery command received {int} configuration entries from its environment',
  function (count: number) {
    for (const received of configurationCounts(this, 'remote')) assert.equal(received, String(count));
  },
);

Then(
  'every fetch and push of the git of the delivery command received the configuration of the token {string} for the https address of its target, entry by entry',
  function (token: string) {
    const expected = tokenConfiguration({ token, address: httpsAddress(REPO) });
    const count = Number(expected['GIT_CONFIG_COUNT']);
    assert.ok(count > 0);
    let entries = '';
    for (let index = 0; index < count; index += 1) {
      entries += `${expected[`GIT_CONFIG_KEY_${index}`]}=${expected[`GIT_CONFIG_VALUE_${index}`]}|`;
    }
    const calls = readFileSync(`${commandOf(this).gitProgram}.entries`, 'utf8')
      .trimEnd()
      .split('\n')
      .filter((call) => / (fetch|push) /.test(call));
    assert.ok(calls.length > 0);
    for (const call of calls) assert.equal(call.slice(0, entries.length + 1), `${entries} `);
  },
);

Then('no call of the git of the delivery command received a configuration from its environment', function () {
  for (const received of configurationCounts(this, 'every')) assert.equal(received, 'none');
});

Given('the launcher root of the delivery command does not exist', function () {
  const command = commandOf(this);
  command.launcher = join(command.home, 'no-such-launcher');
});

Given('the admission authority of the delivery command is empty', function () {
  const command = commandOf(this);
  rmSync(command.authority, { recursive: true, force: true });
  mkdirSync(command.authority, { mode: 0o700 });
});

Given('the worktree of the delivery command holds a nested repository', function () {
  const { git, work } = commandOf(this).git;
  const nested = join(work, 'nested-repo');
  mkdirSync(nested, { recursive: true });
  git(nested, 'init', '--quiet');
});

Given('the committed step record of the delivery command is {string}', function (kind: string) {
  const command = commandOf(this);
  const { git, work } = command.git;
  const recordPath = join(work, 'steps/step/record.json');
  if (kind === 'not JSON') {
    writeFileSync(recordPath, '{not-json');
  } else if (kind === 'for another step') {
    writeFileSync(recordPath, JSON.stringify({ ...command.record, step: 'other' }));
  } else if (kind === 'without admission digest') {
    const withoutDigest = { ...command.record } as Record<string, unknown>;
    delete withoutDigest['admission_sha256'];
    writeFileSync(recordPath, JSON.stringify(withoutDigest));
  } else {
    assert.fail(kind);
  }
  git(work, 'add', 'steps/step/record.json');
  git(work, 'commit', '--quiet', '--amend', '--no-edit');
});

Given('the descriptive file of the delivery command holds {string}', function (text: string) {
  writeFileSync(commandOf(this).config, text);
});

Given('the descriptive file of the delivery command is missing', function () {
  commandOf(this).config = join(commandOf(this).home, 'missing.json');
});

/**
 * The command, run with `argv`. `from`: started elsewhere and told the worktree by INIT_CWD (`launcher`), started in
 * the worktree without INIT_CWD (`worktree`), or started in a directory that is no checkout, without INIT_CWD (`home`).
 */
async function run(world: DeliverWorld, argv: string, from: 'launcher' | 'worktree' | 'home'): Promise<void> {
  const command = commandOf(world);
  command.code = await runDeliver(commandDependencies(command, argv, from));
}

export function commandDependencies(
  command: Command,
  argv: string,
  from: 'launcher' | 'worktree' | 'home',
): DeliverDependencies {
  command.stdout = '';
  command.stderr = '';
  return {
    argv: argv === '' ? [] : argv.split(' '),
    cwd: from === 'worktree' ? command.git.work : command.home,
    env: {
      ...command.environment,
      ARCHITECT_OS_RUNTIME_ROOT: command.runtimeRoot,
      ...(from === 'launcher' ? { INIT_CWD: command.git.work } : {}),
    },
    stdout: { write: (text: string) => void (command.stdout += text) },
    stderr: { write: (text: string) => void (command.stderr += text) },
    git: command.gitProgram,
    gh: { program: command.gh.program, prefix: command.gh.prefix },
    // A timer that fires at once: the polls are not waited for.
    setTimer: (handler) => handler(),
    config: command.config,
    launcher: { root: command.launcher, target: TARGET },
    authorityRoot: command.authority,
  };
}

Given('the delivery command is told its runtime root as a path that is not absolute', function () {
  // The temporary home itself, written from the working directory of this process. Should the refusal ever be lost
  // (the mutation run removes it on purpose), the log lands in that temporary home, which the scenario removes, and
  // nowhere in a worktree of the repository.
  const command = commandOf(this);
  command.runtimeRoot = relative(process.cwd(), command.runtimeRoot);
  assert.equal(isAbsolute(command.runtimeRoot), false);
});

Then('the home of the delivery command holds no delivery log', function () {
  assert.equal(existsSync(join(commandOf(this).home, '.local/state/architect-os/deliveries.jsonl')), false);
});

Then(
  'the delivery arguments {string} are read as the name {string} until {string}',
  function (argv: string, name: string, until: string) {
    assert.deepEqual(parseArguments(argv.split(' ')), { name, until });
  },
);

When('I run the delivery command with {string}', async function (argv: string) {
  await run(this, argv, 'launcher');
});

When(
  'I run the delivery command with {string} from the worktree, without INIT_CWD',
  async function (argv: string) {
    await run(this, argv, 'worktree');
  },
);

When(
  'I run the delivery command with {string} from a directory that is no checkout, without INIT_CWD',
  async function (argv: string) {
    await run(this, argv, 'home');
  },
);

/** What the body of the pull request of the commit `h1` names besides its record: what the scenario's target requires. */
const delivered = (command: Command): Delivered => {
  const target = targetOf(command);
  const requires = target['requires'] as Delivered['requires'];
  const applied = appliedTargetShaOf(command);
  return {
    repository: REPO,
    hash: command.git.hashOf('h1'),
    name: 'step',
    requires: { ...requires, step: { ...requires.step, checks: requiredNames() } },
    appendOnly: (target['appendOnly'] as readonly string[] | undefined) ?? [],
    targetDigests: {
      admittedSha256: command.admittedTargetSha,
      appliedSha256: applied === '' ? command.admittedTargetSha : applied,
    },
    stepFiles: ['steps/step/record.json', STEP_REPORT_PATH],
    changedFiles: ['h1.txt'],
  };
};

/** The SHA-256 of the body of the pull request of the commit `h1`. */
const bodyOf = (command: Command): string =>
  createHash('sha256')
    .update(pullRequestBody(STEP_REPORT, command.record, delivered(command)))
    .digest('hex');

/** The SHA-256 of the target description currently committed in the launcher. */
const appliedTargetShaOf = (command: Command): string => {
  const path = join(command.launcher, TARGET);
  return existsSync(path) ? createHash('sha256').update(readFileSync(path)).digest('hex') : '';
};

/** The two hashes of the scenario by their names, and the SHA-256 of the body and target descriptions. */
const named = (command: Command, text: string): string => {
  const applied = appliedTargetShaOf(command);
  let replaced = text;
  if (applied === command.admittedTargetSha && applied !== '') {
    replaced = replaced.replaceAll(applied, 'TARGET_SHA');
  } else {
    if (command.admittedTargetSha !== '') {
      replaced = replaced.replaceAll(command.admittedTargetSha, 'ADMITTED_SHA');
    }
    if (applied !== '') replaced = replaced.replaceAll(applied, 'APPLIED_SHA');
  }
  return ['h1', 'p0'].reduce(
    (shown, label) => shown.replaceAll(command.git.hashOf(label), label),
    replaced.replaceAll(bodyOf(command), 'BODY'),
  );
};

Then('the delivery command exited {int}', function (code: number) {
  assert.equal(commandOf(this).code, code);
});

Then('the delivery command printed on its standard output:', function (expected: string) {
  const command = commandOf(this);
  assert.equal(named(command, command.stdout), `${expected}\n`);
});

Then('the delivery command printed nothing on its standard output', function () {
  assert.equal(commandOf(this).stdout, '');
});

Then('the delivery command wrote on its standard error:', function (expected: string) {
  const command = commandOf(this);
  assert.equal(named(command, command.stderr), `${expected}\n`);
});

Then(
  'the remote of the delivery command holds {string} at the commit {string}',
  function (branch: string, label: string) {
    const { git, bare, hashOf } = commandOf(this).git;
    assert.equal(git(bare, 'rev-parse', '--verify', `refs/heads/${branch}`).trim(), hashOf(label));
  },
);

Then('the remote of the delivery command has no branch {string}', function (branch: string) {
  const { git, bare } = commandOf(this).git;
  assert.equal(git(bare, 'branch', '--list', branch), '');
});

Then(
  'the scripted forge of the delivery command was asked for {int} new pull request(s)',
  function (count: number) {
    assert.equal(commandOf(this).gh.created().length, count);
  },
);

Then('every new pull request the delivery command asked for is asked as no draft', function () {
  const { gh } = commandOf(this);
  const argv = gh.createdArguments();
  assert.ok(argv.length > 0);
  // Every field of the call: `draft` once, false, as a typed field; the others raw.
  const fields = argv.flatMap((argument, index) =>
    ['-f', '-F'].includes(argv[index - 1] ?? '') ? [argument] : [],
  );
  assert.deepEqual(
    fields.filter((field) => field.startsWith('draft=')),
    ['draft=false'],
  );
  assert.equal(argv[argv.indexOf('draft=false') - 1], '-F');
  assert.deepEqual(
    fields.map((field) => field.slice(0, field.indexOf('='))),
    ['head', 'base', 'title', 'body', 'draft'],
  );
});

Then(
  'the delivery command asked for a pull request from {string} to {string} titled {string}, with the body of the record',
  function (head: string, base: string, title: string) {
    const command = commandOf(this);
    const argv = command.gh.createdArguments();
    const field = (name: string): string | undefined =>
      argv.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1);
    assert.deepEqual(
      [field('head'), field('base'), field('title'), field('body')],
      [head, base, title, pullRequestBody(STEP_REPORT, command.record, delivered(command))],
    );
  },
);

/** The lines of the log of the command, each read as JSON: its entries, and the intents recorded before each effect. */
function logLines(world: DeliverWorld): Record<string, unknown>[] {
  const path = join(commandOf(world).runtimeRoot, LOG);
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n').slice(0, -1) : [];
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

Then('the log of the delivery command holds {int} entries', function (count: number) {
  assert.equal(logLines(this).filter((line) => 'outcome' in line).length, count);
});

Then('the log of the delivery command holds, in order, the intents {string}', function (expected: string) {
  const intents = logLines(this).flatMap((line) => {
    if (!('intent' in line)) return [];
    const effect = line['intent'] as { kind: string; branch?: string; head?: string };
    return [`${effect.kind} ${effect.branch ?? effect.head}`];
  });
  assert.deepEqual(intents, expected === '' ? [] : expected.split(', '));
});

Then(
  'the log of the delivery command, opened again, holds {int} open intent(s) for the step {string}',
  function (count: number, step: string) {
    const log = new FileLog(LOG_TEMPLATE, commandOf(this).runtimeRoot);
    assert.equal(log.interrupted(step).length, count);
  },
);

// The entry point and the dependencies of a process.

When('I build the delivery dependencies of a fake process', function () {
  const stdout = { write: () => true };
  const stderr = { write: () => true };
  const env = { INIT_CWD: '/somewhere' };
  const proc = {
    argv: ['node', 'cli.ts', 'step', '--until', 'ci'],
    env,
    stdout,
    stderr,
    cwd: () => '/working',
  };
  this.state['dependencies'] = { proc, built: deliverDependencies(proc) };
});

Then('the delivery dependencies hold what the process gives', function () {
  const { proc, built } = this.state['dependencies'] as {
    proc: { env: unknown; stdout: unknown; stderr: unknown };
    built: DeliverDependencies;
  };
  assert.deepEqual(built.argv, ['step', '--until', 'ci']);
  assert.equal(built.cwd, '/working');
  assert.equal(built.env, proc.env);
  assert.equal(built.stdout, proc.stdout);
  assert.equal(built.stderr, proc.stderr);
});

Then('the delivery dependencies hold git, gh and the timer of node', function () {
  const { built } = this.state['dependencies'] as { built: DeliverDependencies };
  assert.equal(built.git, 'git');
  assert.deepEqual(built.gh, { program: 'gh', prefix: [] });
  assert.equal(built.setTimer, setTimeout);
});

Then('the delivery dependencies hold the descriptive file of this package', function () {
  const { built } = this.state['dependencies'] as { built: DeliverDependencies };
  assert.equal(built.config, COMMITTED);
});

Then(
  'the delivery dependencies hold this checkout as the launcher, and the path of the target description it commits',
  function () {
    const { built } = this.state['dependencies'] as { built: DeliverDependencies };
    assert.deepEqual(built.launcher, { root: REPOSITORY, target: TARGET });
    assert.equal(join(REPOSITORY, TARGET), COMMITTED_TARGET);
  },
);

When('I start cli.ts of the delivery command with no argument', function () {
  const keys = [
    'ARCHITECT_OS_RUNTIME_ROOT',
    'ARCHITECT_OS_RUN_DIR',
    'ARCHITECT_OS_HOST_XDG_CONFIG_HOME',
    'ARCHITECT_OS_ADMISSION_BINDING',
    ...Object.keys(
      runLocations('/', '/run', process.env.HOME === process.env.ARCHITECT_OS_RUN_DIR + '/home'),
    ),
  ];
  const env: Record<string, string> = { PATH: process.env.PATH ?? '' };
  for (const key of keys) if (process.env[key] !== undefined) env[key] = process.env[key]!;
  const stderr = join(temporaryDirectory(this), 'cli.stderr');
  this.state['started'] = runToEnd(
    '/bin/sh',
    ['-c', 'exec "$@" 2>"$0"', stderr, process.execPath, '--import', 'tsx', 'tools/deliver/src/cli.ts'],
    REPOSITORY,
    env,
  );
  assert.equal(
    readFileSync(stderr, 'utf8'),
    'architect-os deliver: usage: deliver <name> [--until ci | --draft]\n',
  );
});

Then(
  'cli.ts of the delivery command exited {int} and printed nothing on its standard output',
  function (code: number) {
    assert.deepEqual(this.state['started'], { status: code, out: '', err: '' });
  },
);

// The closed environment of the real adapters (command.feature, rule: the environment of the process is not given to git)

Given(
  'the process of the delivery command has the variable {string} set to {string}',
  function (name: string, value: string) {
    commandOf(this).environment[name] = value;
  },
);

Given(
  'the process of the delivery command has no variable {string} nor {string}',
  function (first: string, second: string) {
    delete commandOf(this).environment[first];
    delete commandOf(this).environment[second];
  },
);

Given('the process of the delivery command has a GIT_DIR that names another repository', function () {
  const command = commandOf(this);
  const other = join(command.git.root, 'elsewhere.git');
  command.git.git(command.git.root, 'init', '--quiet', '--bare', other);
  command.environment['GIT_DIR'] = other;
});

Given(
  'the process of the delivery command injects by GIT_CONFIG_COUNT the rewrite of its remote to another remote',
  function () {
    const command = commandOf(this);
    const other = join(command.git.root, 'other.git');
    command.git.git(command.git.root, 'init', '--quiet', '--bare', other);
    command.other = other;
    Object.assign(command.environment, {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.${other}.insteadOf`,
      GIT_CONFIG_VALUE_0: command.git.bare,
    });
  },
);

Then('the other remote of the delivery command holds no branch', function () {
  const { git } = commandOf(this).git;
  assert.equal(git(commandOf(this).other as string, 'for-each-ref', 'refs/heads'), '');
});

Given(
  'the process of the delivery command names a witness program as its GIT_SSH_COMMAND and its GIT_ASKPASS',
  function () {
    const command = commandOf(this);
    const witness = join(temporaryDirectory(this), 'witness');
    writeFileSync(witness, '#!/bin/sh\n: > "$0.ran"\nexit 1\n');
    chmodSync(witness, 0o755);
    command.witness = witness;
    Object.assign(command.environment, { GIT_SSH_COMMAND: witness, GIT_ASKPASS: witness });
  },
);

Given('the remote of the delivery command is an address that only ssh could reach', function () {
  const { git, work } = commandOf(this).git;
  git(work, 'remote', 'set-url', 'origin', 'ssh://127.0.0.1:1/nothing.git');
});

When('git is started directly with the environment of the delivery command, witness included', function () {
  const command = commandOf(this);
  runToEnd('git', ['fetch', 'origin'], command.git.work, command.environment);
});

Then('the witness program of the delivery command has not run', function () {
  assert.equal(existsSync(`${commandOf(this).witness}.ran`), false);
});

Then('the witness program of the delivery command has run', function () {
  assert.equal(existsSync(`${commandOf(this).witness}.ran`), true);
});

Then(
  'every call of the scripted forge received exactly the variables of the list that the process had set, GH_TOKEN among them',
  function () {
    const set = committedNames().filter((name) => commandOf(this).environment[name] !== undefined);
    assert.ok(set.includes('GH_TOKEN'));
    const received = commandOf(this).gh.environments();
    assert.ok(received.length > 0);
    for (const names of received) assert.equal(names, [...set].sort().join(' '));
  },
);

Given('the worktree of the delivery command has a pre-push hook that writes a witness file', function () {
  const command = commandOf(this);
  const hooks = join(command.git.work, '.git', 'hooks');
  const witness = join(temporaryDirectory(this), 'pre-push.ran');
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, 'pre-push'), `#!/bin/sh\n: > '${witness}'\n`);
  chmodSync(join(hooks, 'pre-push'), 0o755);
  command.hookWitness = witness;
});

When(
  'git pushes directly from the worktree of the delivery command, without the options of the delivery',
  function () {
    const command = commandOf(this);
    const finished = runToEnd(
      'git',
      ['push', '--quiet', command.git.bare, 'HEAD:refs/heads/witness'],
      command.git.work,
      command.environment,
    );
    assert.equal(finished?.status, 0);
  },
);

Then('the pre-push hook of the delivery command has not run', function () {
  assert.equal(existsSync(commandOf(this).hookWitness as string), false);
});

Then('the pre-push hook of the delivery command has run', function () {
  assert.equal(existsSync(commandOf(this).hookWitness as string), true);
});

Given('the delivery command has its required producer only in the preceding attempt', function () {
  const { git, gh } = commandOf(this);
  changeTarget(commandOf(this), 'requires.ci.dependencies', {
    [LINUX]: { producers: ['producer'], admissionStep: 'Require all producers' },
  });
  const jobs = [LINUX, MACOS].map((name) => ({
    name,
    conclusion: 'success' as const,
    hadRunner: true,
    failedStep: false,
  }));
  gh.hasRun(git.hashOf('h1'), { id: 42, completed: true, attempt: 3, jobs });
  gh.answers('attempt', '42/2', {
    stdout: JSON.stringify([
      {
        total_count: 1,
        jobs: [{ id: 31, name: 'producer', conclusion: 'success', runner_name: 'runner', steps: [] }],
      },
    ]),
  });
  gh.answers('attempt', '42/1', { exit: 89 });
});

Given(
  'the {word} delivery command has a {word} latest pair with an older {word} lane',
  function (groups: string, pair: string, outcome: string) {
    const { git, gh } = commandOf(this);
    const planned = {
      [LINUX]: {
        producers: ['plan'],
        plannedProducers: [{ prefix: 'lane-', suffixes: ['-mutation', '-replay'] }],
        admissionStep: 'Require all producers',
      },
    };
    const fixed = { [MACOS]: { producers: ['mac-preflight'], admissionStep: 'Check macOS' } };
    const names = [LINUX, MACOS, 'plan', 'lane-1-replay'];
    const configurations = {
      'planned-only': planned,
      'fixed-first': { ...fixed, ...planned },
      'planned-first': { ...planned, ...fixed },
    };
    assert.ok(Object.hasOwn(configurations, groups), groups);
    const dependencies = configurations[groups as keyof typeof configurations];
    if (Object.hasOwn(dependencies, MACOS)) {
      names.push('mac-preflight');
      // The committed target requires the Linux verdict alone: a second group needs its job required too.
      changeTarget(commandOf(this), 'requires.ci.jobs', [LINUX, MACOS]);
    }
    changeTarget(commandOf(this), 'requires.ci.dependencies', dependencies);
    if (pair === 'complete') names.push('lane-1-mutation');
    const jobs = names.map((name) => ({
      name,
      conclusion: 'success' as const,
      hadRunner: true,
      failedStep: false,
    }));
    gh.hasRun(git.hashOf('h1'), { id: 42, completed: true, attempt: 2, jobs });
    const prior = ['lane-1-mutation', 'lane-2-mutation', 'lane-2-replay'].map((name, index) => ({
      id: index + 1,
      name,
      conclusion: name === 'lane-2-replay' ? outcome : 'success',
      runner_name: 'runner',
      steps: [],
    }));
    gh.answers('attempt', '42/1', { stdout: JSON.stringify([{ total_count: prior.length, jobs: prior }]) });
  },
);

Given('the older delivery attempt returns only one already seen job of three', function () {
  commandOf(this).gh.answers('attempt', '42/1', {
    stdout: JSON.stringify([
      {
        total_count: 3,
        jobs: [{ id: 91, name: 'lane-1-mutation', runner_name: 'runner', conclusion: 'success' }],
      },
    ]),
  });
});

Then('the delivery command read only job attempts {string} in order', function (attempts: string) {
  const calls = commandOf(this)
    .gh.asked()
    .filter((line) => line.includes('/attempts/'));
  assert.deepEqual(
    calls.map((line) => /\/attempts\/(\d+)\/jobs/.exec(line)?.[1]),
    attempts.split(', '),
  );
});

// What ./aos hands over to the delivery (environment-fresh.feature, rule: a delivery admitted by ./aos)

/** `NAME=VALUE,...`, each split at its first `=`, as an environment. */
const environmentOf = (text: string): Record<string, string> =>
  Object.fromEntries(
    text.split(',').map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]),
  );

When('the host environment of a delivery is taken from a process with {string}', function (text: string) {
  this.state['hostEnvironment'] = hostEnvironment(environmentOf(text));
});

Then('the host environment of the delivery is {string}', function (text: string) {
  assert.deepEqual(this.state['hostEnvironment'], environmentOf(text));
});

Then(
  'every call of the scripted forge received exactly the variables of the list that the process had set but XDG_CONFIG_HOME',
  function () {
    const set = committedNames().filter(
      (name) => name !== 'XDG_CONFIG_HOME' && commandOf(this).environment[name] !== undefined,
    );
    assert.ok(
      commandOf(this).environment['XDG_CONFIG_HOME'] !== undefined,
      'the process has an XDG_CONFIG_HOME',
    );
    const received = commandOf(this).gh.environments();
    assert.ok(received.length > 0);
    for (const names of received) assert.equal(names, [...set].sort().join(' '));
  },
);

Given('the delivery command has a sealed Claude Build with an OpenAI correctness review', function () {
  const c = commandOf(this);
  const target = realpathSync(join(c.launcher, TARGET));
  rebindReceiptTarget(c, target, readFileSync(target), REPO, 'review');
});

Given('the delivery command has local OpenAI proofs for both roles and the committed record', function () {
  const c = commandOf(this);
  const target = realpathSync(join(c.launcher, TARGET));
  rebindReceiptTarget(c, target, readFileSync(target), REPO, 'both');
  const dir = join(c.runtimeRoot, 'state', 'steps', 'rBuild1', 'step');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const proof = {
    commit: c.git.hashOf('h1'),
    record_sha256: sha256Text(readFileSync(join(c.git.work, 'steps/step/record.json'), 'utf8')),
  };
  writeFileSync(join(dir, 'pass.commit.json'), JSON.stringify(proof), { mode: 0o600 });
});

Given('the scripted forge of the delivery command expects a local draft', function () {
  const { gh, git } = commandOf(this);
  const hash = git.hashOf('h1');
  const target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8')) as {
    requires: { ci: { workflow: string } };
  };
  gh.answers('runs', hash, {
    stdout: JSON.stringify({
      workflow_runs: [
        {
          id: 42,
          name: target.requires.ci.workflow,
          head_sha: hash,
          event: 'push',
          head_branch: `sentinel/gate-1a-${hash}-step`,
          status: 'completed',
        },
      ],
    }),
  });
  const draft = pullText(1, 'deliver/step', hash, true);
  gh.answers('open', '', {
    stdout: JSON.stringify(draft),
    then: { [keyOf('pulls', 'deliver/step')]: { stdout: JSON.stringify([draft]) } },
  });
});

Then('the delivery command has delivered a local draft after its Gate and CI', function () {
  const c = commandOf(this);
  const entry = JSON.parse(c.stdout) as {
    outcome: string;
    gate: string;
    ci: { run: number };
    trial: string;
    pullRequest: { number: number };
  };
  assert.equal(entry.outcome, 'delivered');
  assert.equal(entry.gate, 'ran');
  assert.equal(entry.ci.run, 42);
  assert.equal(entry.trial, `sentinel/gate-1a-${c.git.hashOf('h1')}-step`);
  assert.equal(entry.pullRequest.number, 1);
  const args = c.gh.createdArguments();
  assert.deepEqual(
    args.filter((arg) => arg.startsWith('draft=')),
    ['draft=true'],
  );
  assert.equal(args[args.indexOf('draft=true') - 1], '-F');
  const body = args.find((arg) => arg.startsWith('body=')) ?? '';
  assert.ok(body.includes('requested a draft on the workstation'));
  assert.ok(!body.includes('hosted Build and Step review'));
});
