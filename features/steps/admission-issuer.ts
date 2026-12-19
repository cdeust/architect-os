// The end-to-end path of the Step admission receipt (journal, §125 and §140): `npm run admit` issues it for the folder
// Plan materialized, into the authority directory of a scenario home, from the specimen replays committed in a launcher
// checkout, and the production Step host reads and checks it with its own subject. The sessions never start: the
// scenario stops the Step right after its admission. The operator's specimens file of the accepted admission is what
// `npm run admit -- proof` printed for the same inputs (journal, §151), never a proof computed here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os, { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { PassThrough } from 'node:stream';
import { Given, Then, When } from '@cucumber/cucumber';
import { runAdmit } from '../../tools/plan/src/main.js';
import { launcherIssuers, type AdmissionIssuers } from '../../tools/plan/src/infrastructure/admission.js';
import { scenarioHome } from '../../tools/plan/features/steps/authority-home.js';
import { preparePlan } from '../../tools/plan/src/application/prepare.js';
import { renderPlanSummary } from '../../tools/plan/src/application/summary.js';
import { loadPlanForm } from '../../tools/plan/src/infrastructure/forms.js';
import { readStepInputs } from '../../tools/plan/src/infrastructure/step-inputs.js';
import {
  issueStepAdmission,
  productionAdmissionHost,
  proveStepSpecimens,
  readPlanApproval,
  type AdmissionHost,
} from '../../packages/sandbox/src/step-admission-issuer.js';
import { specimensCommitted } from '../../packages/sandbox/src/specimen-tool.js';
import { stepAdmissionAuthority } from '../../packages/sandbox/src/step-admission.js';
import { parseStepFile } from '../../packages/sandbox/src/step-file.js';
import { runStep, stepDependencies } from '../../packages/sandbox/src/step-tool.js';
import { fingerprintTree } from '../../packages/sandbox/src/tree-fingerprint.js';
import {
  evidenceFor,
  heldSpecimens,
  provenProof,
  repositoryFilesOfSpecimens,
  writeHeldSpecimens,
} from '../../packages/sandbox/features/steps/specimen-fixture.js';
import { repoOf } from '../../packages/sandbox/features/steps/runner.js';
import { gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { commitStage } from '../../packages/sandbox/src/stage-commit.js';
import { hostStageGate } from '../../packages/sandbox/src/stage-issuer.js';
import { commitGates } from '../../tools/plan/features/steps/gated-worktree.js';
import type { ArchitectWorld } from '../support/world.js';

const SANDBOX = join(import.meta.dirname, '..', '..', 'packages', 'sandbox');
const CHECKOUT = join(SANDBOX, '..', '..');

/** Git on the launcher checkout of the scenario, without any configuration of the machine. */
function launcherGit(root: string, args: readonly string[]): void {
  // No background maintenance after a commit: a repack of the checkout would race the byte comparison of a scenario.
  execFileSync('/usr/bin/git', ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], {
    cwd: root,
    stdio: 'pipe',
    env: {
      PATH: process.env['PATH'] ?? '',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      LC_ALL: 'C',
    },
  });
}

function commitLauncher(root: string, message: string, add = true): void {
  if (add) launcherGit(root, ['add', '-A']);
  launcherGit(root, [
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    message,
  ]);
}

interface Launcher {
  /** The root of the launcher checkout, a repository of its own. */
  checkout: string;
  /** Its `packages/sandbox`, which the admission host reads. */
  sandbox: string;
}

/**
 * A launcher checkout of the scenario: the tools, prompts, profiles, rubrics and isolation assets of this launcher,
 * byte for byte, and the lock of its dependencies, its `packages/sandbox` then written by `specimens`, then committed;
 * the build model of the materialized Plan. The production Step host reads this package: the bytes the receipt binds
 * are the ones it reads.
 */
function launcherCheckout(world: ArchitectWorld, specimens: (sandbox: string, model: string) => void): void {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), 'aos-launcher-')));
  world.cleanups.push(() => rmSync(checkout, { recursive: true, force: true }));
  const sandbox = join(checkout, 'packages', 'sandbox');
  mkdirSync(sandbox, { recursive: true });
  for (const name of readdirSync(SANDBOX))
    if (name.endsWith('.json')) copyFileSync(join(SANDBOX, name), join(sandbox, name));
  for (const folder of ['prompts', 'profiles', 'rubrics', 'sbx'])
    cpSync(join(SANDBOX, folder), join(sandbox, folder), { recursive: true });
  copyFileSync(join(CHECKOUT, 'package-lock.json'), join(checkout, 'package-lock.json'));
  // The files of the repository the specimens bind, which a launcher checkout holds (journal §223).
  for (const path of repositoryFilesOfSpecimens()) {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    copyFileSync(join(CHECKOUT, path), join(checkout, path));
  }
  const folder = world.state['planFolder'] as string;
  const model = parseStepFile(JSON.parse(readFileSync(join(folder, 'step.json'), 'utf8'))).build.model;
  specimens(sandbox, model);
  launcherGit(checkout, ['init', '-q']);
  commitLauncher(checkout, 'launcher');
  gateScenarioWorktree(world, folder);
  world.state['launcher'] = { checkout, sandbox } satisfies Launcher;
  world.state['buildModel'] = model;
}

/**
 * The work branch of the scenario's worktree, the one admission and Step judge: `step/<step>`, with the gates
 * `plan:spec` and `plan approve` commit for the materialized Plan (journal §333), the accepted intent, its `spec.md`
 * and the `plan.md` the operator approved, each with its receipt in the authority of the scenario home.
 */
function gateScenarioWorktree(world: ArchitectWorld, folder: string): void {
  if (world.state['gatedWorktree'] === true) return;
  world.state['gatedWorktree'] = true;
  const series = (world.state['planManifest'] as { step: string }).step;
  const { worktree } = repoOf(world);
  gitInFixture(worktree, ['switch', '-q', '-c', `step/${series}`]);
  commitGates(worktree, series, ['intent', 'spec'], readFileSync(join(folder, 'spec.md'), 'utf8'));
  commitStage(hostStageGate(worktree), {
    series,
    stage: 'plan',
    bytes: readFileSync(join(folder, 'plan.md')),
    seconds: 1_794_994_200,
  });
}

Given('a launcher checkout whose specimens hold for the materialized Plan', function (this: ArchitectWorld) {
  launcherCheckout(this, (sandbox, model) =>
    writeHeldSpecimens(heldSpecimens({ 'build-anchor': [model] }), sandbox),
  );
});

Given('a launcher checkout that commits the specimens of this repository', function (this: ArchitectWorld) {
  launcherCheckout(this, (sandbox) =>
    cpSync(join(SANDBOX, 'specimens'), join(sandbox, 'specimens'), { recursive: true }),
  );
});

interface Issued {
  worktree: string;
  folder: string;
  path: string;
  approved_sha256: string;
}

interface PlanSources {
  root: string;
  define: string;
  proposal: string;
  policy: string;
}

interface AdmitRun {
  code: number;
  out: string;
  err: string;
  home: string;
  worktree: string;
  folder: string;
}

/**
 * The issuers of the scenario: always on its launcher checkout, never on this repository read from the working
 * directory; with the host of an attack that changes one (`hostOverride`), for the receipt and for the proof alike.
 */
function scenarioIssuers(world: ArchitectWorld): AdmissionIssuers {
  const launcher = world.state['launcher'] as Launcher | undefined;
  assert.ok(launcher, 'a launcher checkout of the scenario is required');
  const issuers = launcherIssuers(launcher.sandbox);
  if (world.state['hostOverride'] === undefined) return issuers;
  const host = {
    ...productionAdmissionHost(launcher.sandbox),
    ...(world.state['hostOverride'] as Partial<AdmissionHost>),
  };
  return {
    ...issuers,
    step: (request) => issueStepAdmission(request, host),
    proof: (request) => proveStepSpecimens(request, host),
    approval: (approval_sha256) => readPlanApproval(approval_sha256, host),
  };
}

function scenarioTarget(world: ArchitectWorld): string {
  const sources = world.state['planSources'] as PlanSources;
  const path = join(sources.root, 'target.json');
  if (!existsSync(path)) {
    writeFileSync(
      path,
      JSON.stringify({
        description: 'Integration scenario delivery target.',
        repository: 'cdeust/architect-os',
        remote: 'origin',
        destination: 'main',
        workPrefix: 'deliver/',
        pullRequestTitle: 'Deliver the step ${name}',
        trialPrefix: 'sentinel/gate-1a-',
        requires: {
          step: { outcome: 'passed', checks: 'none' },
          gate: 'none',
          ci: 'none',
        },
        appendOnly: [],
      }),
    );
  }
  return path;
}

/**
 * `npm run admit` with the arguments `form` makes of the materialized Plan (its three sources, where the operator's
 * specimens file goes, its folder) and of a clean linked worktree, under the home of the scenario: what it printed and
 * its code.
 */
function runEntry(
  world: ArchitectWorld,
  form: (
    plan: readonly string[],
    specimens: string,
    folder: string,
    worktree: string,
    target: string,
  ) => string[],
  judged?: string,
): AdmitRun {
  const sources = world.state['planSources'] as PlanSources;
  const folder = world.state['planFolder'] as string;
  // The clean linked worktree of the scenario, unless the scenario names the place the act is to judge.
  const worktree = judged ?? repoOf(world).worktree;
  const home = scenarioHome(world);
  const target = scenarioTarget(world);
  const plan = [sources.define, sources.proposal, sources.policy];
  let out = '';
  let err = '';
  const code = runAdmit(
    {
      argv: [
        process.execPath,
        'admit',
        ...form(plan, join(sources.root, 'specimens.json'), folder, worktree, target),
      ],
      stdout: { write: (text) => (out += text) },
      stderr: { write: (text) => (err += text) },
    },
    scenarioIssuers(world),
  );
  return { code, out, err, home, worktree, folder };
}

/** The specimens of the scenario launcher: the build specimen held for the build model of the materialized Plan. */
function heldBuild(world: ArchitectWorld, edit?: Parameters<typeof heldSpecimens>[1]) {
  return heldSpecimens({ 'build-anchor': [world.state['buildModel'] as string] }, edit);
}

/** The proof of specimens that held specimens give for the materialized Plan, computed here from their bindings. */
function heldProof(world: ArchitectWorld, specimens = heldBuild(world).specimens()) {
  const folder = world.state['planFolder'] as string;
  return provenProof(parseStepFile(JSON.parse(readFileSync(join(folder, 'step.json'), 'utf8'))), specimens);
}

/**
 * `npm run admit` for the materialized Plan, the operator's specimens file holding exactly `saved`: the bytes a
 * redirection of `npm run admit -- proof` kept, or what an attack declares.
 */
function admit(world: ArchitectWorld, saved: string): AdmitRun {
  return runEntry(world, (plan, specimens, folder, worktree, target) => {
    writeFileSync(specimens, saved);
    return [...plan, specimens, folder, worktree, target];
  });
}

/** Every file under `root`, by its path, with the hash of its bytes; a link by its target, a directory by its name. */
function bytesUnder(root: string): Record<string, string> {
  const seen: Record<string, string> = {};
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const name = relative(root, path);
      if (entry.isSymbolicLink()) seen[name] = 'link ' + readlinkSync(path);
      else if (entry.isDirectory()) {
        seen[name + '/'] = '';
        walk(path);
      } else seen[name] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  walk(root);
  return seen;
}

/**
 * What a run of the entry could have written, byte for byte: the home of the scenario (where the authority directory
 * is, holding the approval of the Plan), the launcher checkout and the repository of the worktree, each with its git directory, the Step folder
 * and the folder of the Plan sources.
 */
function writable(world: ArchitectWorld) {
  const { checkout } = world.state['launcher'] as Launcher;
  const { root } = repoOf(world);
  const sources = world.state['planSources'] as PlanSources;
  return {
    home: bytesUnder(scenarioHome(world)),
    repository: bytesUnder(root),
    folder: bytesUnder(world.state['planFolder'] as string),
    sources: bytesUnder(sources.root),
    launcher: bytesUnder(checkout),
  };
}

interface ProofRun extends AdmitRun {
  /** What the run could have written, before and after it. */
  before: ReturnType<typeof writable>;
  after: ReturnType<typeof writable>;
}

/**
 * The launcher checkout is left so that a `git status` free to write would rewrite its index: a tracked file of
 * `specimens/` carries a date the index has not recorded, on the bytes it has. The byte comparison of the launcher then
 * tells a commit check that writes from one that does not.
 */
function unrecordedDate(world: ArchitectWorld): void {
  const { sandbox } = world.state['launcher'] as Launcher;
  const tracked = join(sandbox, 'specimens', 'specimens.json');
  const later = new Date('2030-01-01T00:00:00Z');
  if (existsSync(tracked)) utimesSync(tracked, later, later);
}

/**
 * `npm run admit -- proof` for the materialized Plan, the inputs of an admission without the operator's file, between
 * two readings of everything it could have written.
 */
function prove(world: ArchitectWorld): ProofRun {
  scenarioTarget(world);
  unrecordedDate(world);
  const before = writable(world);
  const run = runEntry(world, (plan, _specimens, folder, worktree, target) => [
    'proof',
    ...plan,
    folder,
    worktree,
    target,
  ]);
  return { ...run, before, after: writable(world) };
}

When(
  'the operator saves the specimen proof npm run admit proof prints for the materialized Plan on a clean linked worktree',
  function (this: ArchitectWorld) {
    const run = prove(this);
    assert.deepEqual({ code: run.code, err: run.err }, { code: 0, err: '' });
    this.state['proofRun'] = run;
    // The bytes of its standard output, as a redirection to a file keeps them.
    this.state['savedProof'] = run.out;
  },
);

Then(
  'the saved proof is one line of JSON, the proof the held replays of the launcher give, and names no path of the host',
  function (this: ArchitectWorld) {
    const run = this.state['proofRun'] as ProofRun;
    const expected = heldProof(this);
    assert.equal(run.out, JSON.stringify(expected) + '\n');
    assert.deepEqual(
      expected.map(({ role }) => role),
      ['build'],
    );
    const { checkout } = this.state['launcher'] as Launcher;
    const sources = this.state['planSources'] as PlanSources;
    for (const path of [run.home, run.worktree, run.folder, checkout, sources.root, tmpdir(), os.homedir()])
      assert.ok(!run.out.includes(path), `the proof names ${path}`);
  },
);

/**
 * The home of the scenario holds the authority directory with the approval of the Plan alone: what `plan approve`
 * recorded, and nothing a proof or a refused admission could have added (journal, §172).
 */
function onlyTheApproval(home: Record<string, string>): void {
  // Beside it, the receipts of the gates of the work branches of the scenario (journal §333), recorded before.
  const gate = /^\.config\/architect-os\/step-admission\/stage\.[a-f0-9]{40}\.json$/;
  const names = Object.keys(home)
    .filter((name) => !gate.test(name))
    .sort();
  assert.deepEqual(names.slice(0, 3), [
    '.config/',
    '.config/architect-os/',
    '.config/architect-os/step-admission/',
  ]);
  assert.equal(names.length, 4, names.join(', '));
  assert.match(names[3]!, /^\.config\/architect-os\/step-admission\/approval\.[a-f0-9]{64}\.json$/);
}

Then(
  'npm run admit proof created nothing in the authority directory and left every byte of the home, the launcher checkout, the repository of the clean worktree, the Step folder and the Plan sources as it was',
  function (this: ArchitectWorld) {
    const { before, after, worktree } = this.state['proofRun'] as ProofRun;
    assert.deepEqual(after, before);
    onlyTheApproval(after.home);
    // Read after the comparison: the fingerprint of the scenario is a git of its own.
    assert.equal(fingerprintTree(worktree).clean, true);
  },
);

Given(
  'the worktree of the Plan holds a changed tracked file and an untracked file',
  function (this: ArchitectWorld) {
    const { worktree } = repoOf(this);
    const tracked = join(worktree, 'reflection', 'errors.json');
    const changed = readFileSync(tracked, 'utf8') + '\n';
    const untracked = 'a file git does not track\n';
    writeFileSync(tracked, changed);
    writeFileSync(join(worktree, 'untracked.txt'), untracked);
  },
);

When('the host runs npm run admit proof for the materialized Plan', function (this: ArchitectWorld) {
  this.state['proofRun'] = prove(this);
});

When(
  'the host runs npm run admit on the dirty worktree for the materialized Plan',
  function (this: ArchitectWorld) {
    scenarioTarget(this);
    unrecordedDate(this);
    const saved = JSON.stringify(heldProof(this));
    writeFileSync(join((this.state['planSources'] as PlanSources).root, 'specimens.json'), saved);
    const before = writable(this);
    const run = admit(this, saved);
    this.state['admitDirtyRun'] = { ...run, before, after: writable(this) } satisfies ProofRun;
  },
);

Then(
  'npm run admit proof refuses with {string}, prints no proof, and leaves every byte of the home, the launcher checkout, the repository of the worktree, the Step folder and the Plan sources as it was',
  function (this: ArchitectWorld, code: string) {
    const run = this.state['proofRun'] as ProofRun;
    assert.deepEqual(
      { code: run.code, out: run.out, err: run.err },
      { code: 2, out: '', err: `architect-os admit: ${code}\n` },
    );
    assert.deepEqual(run.after, run.before);
    onlyTheApproval(run.after.home);
  },
);

Then(
  'npm run admit refuses with {string}, writes no receipt, and leaves every byte of the home, the launcher checkout, the repository of the worktree, the Step folder and the Plan sources as it was',
  function (this: ArchitectWorld, code: string) {
    const run = this.state['admitDirtyRun'] as ProofRun;
    assert.deepEqual(
      { code: run.code, out: run.out, err: run.err },
      { code: 2, out: '', err: `architect-os admit: ${code}\n` },
    );
    assert.deepEqual(run.after, run.before);
    onlyTheApproval(run.after.home);
  },
);

When(
  'the host runs npm run admit for the materialized Plan with the saved proof',
  function (this: ArchitectWorld) {
    const saved = this.state['savedProof'] as string;
    const { code, out, err, home, worktree, folder } = admit(this, saved);
    assert.equal(code, 0, err);
    const issued = JSON.parse(out) as { status: string; step: string; path: string; approved_sha256: string };
    assert.equal(issued.status, 'issued');
    assert.equal(
      issued.path,
      join(home, '.config', 'architect-os', 'step-admission', `delivery-${issued.approved_sha256}.json`),
    );
    // The receipt carries the proof the operator saved, byte for byte.
    const receipt = JSON.parse(readFileSync(issued.path, 'utf8')) as { payload: { specimens: unknown } };
    assert.equal(JSON.stringify(receipt.payload.specimens) + '\n', saved);
    this.state['issuedAdmission'] = { worktree, folder, ...issued } satisfies Issued;
  },
);

When(
  'the launcher checkout then commits a fourth held replay of the build specimen, on the same hashes',
  function (this: ArchitectWorld) {
    const { checkout, sandbox } = this.state['launcher'] as Launcher;
    const model = this.state['buildModel'] as string;
    const held = heldBuild(this);
    const specimen = held.specimens().find(({ id }) => id === 'build-anchor')!;
    // One replay more of the same specimen for the same model, with a date and evidence of its own.
    const { text, record } = evidenceFor(specimen, model, 'rHeld04');
    const replayedAt = '2026-11-26T12:00:00.000Z';
    const evidence = JSON.stringify({ ...JSON.parse(text), replayedAt });
    held.files.set(`evidence/rHeld04.build-anchor.${model}.json`, evidence);
    const line = {
      ...record,
      replayedAt,
      evidence_sha256: createHash('sha256').update(evidence).digest('hex'),
    };
    held.files.set('results.jsonl', held.files.get('results.jsonl')! + JSON.stringify(line) + '\n');
    writeHeldSpecimens(held, sandbox);
    commitLauncher(checkout, 'hold a fourth replay of the build specimen');
    assert.equal(
      held.files
        .get('results.jsonl')!
        .trim()
        .split('\n')
        .filter((text) => text.includes('"build-anchor"')).length,
      4,
    );
  },
);

When(
  'the launcher checkout then commits a second build specimen held for the build model',
  function (this: ArchitectWorld) {
    const { checkout, sandbox } = this.state['launcher'] as Launcher;
    const held = heldBuild(this, (file) => {
      const build = file.specimens.find((specimen) => specimen['id'] === 'build-anchor')!;
      file.specimens.push({ ...build, id: 'build-other' });
    });
    writeHeldSpecimens(held, sandbox);
    commitLauncher(checkout, 'hold a second build specimen');
    // Held too: the launcher still proves the build role, by two cases where the saved proof has one.
    assert.equal(heldProof(this, held.specimens())[0]!.results.length, 2);
  },
);

When('the host runs npm run admit with the proof saved before that commit', function (this: ArchitectWorld) {
  this.state['admitRun'] = admit(this, this.state['savedProof'] as string);
});

/** What an attack changes, then commits, in the launcher checkout of the scenario; or the operator's file. */
const ATTACKS: Record<string, (world: ArchitectWorld, launcher: Launcher) => unknown> = {
  'a forged results line': (_world, { checkout, sandbox }) => {
    const path = join(sandbox, 'specimens', 'results.jsonl');
    const [header, ...records] = readFileSync(path, 'utf8').trimEnd().split('\n');
    const forged = records.map((line) => {
      const record = JSON.parse(line);
      return JSON.stringify(record.run === 'rHeld02' ? { ...record, durationSeconds: 1 } : record);
    });
    writeFileSync(path, [header, ...forged].join('\n') + '\n');
    commitLauncher(checkout, 'forge a line');
  },
  'evidence with one changed byte': (world, { checkout, sandbox }) => {
    const model = world.state['buildModel'] as string;
    const path = join(sandbox, 'specimens', 'evidence', `rHeld03.build-anchor.${model}.json`);
    writeFileSync(path, readFileSync(path, 'utf8').replace('"exitCode":0', '"exitCode":1'));
    commitLauncher(checkout, 'change one byte');
  },
  'a stale prompt hash': (_world, { checkout, sandbox }) => {
    const path = join(sandbox, 'prompts', 'build.md');
    writeFileSync(path, readFileSync(path, 'utf8') + 'One more rule.\n');
    commitLauncher(checkout, 'change the build prompt without a replay');
  },
  'a replay recorded for another model than the build role': (world, { checkout, sandbox }) => {
    // The specimen names the build model of the Step and another; the replays of the other are relabelled for it.
    const model = world.state['buildModel'] as string;
    const held = heldSpecimens({ 'build-anchor': ['claude-sonnet-5-5'] });
    rmSync(join(sandbox, 'specimens', 'evidence'), { recursive: true });
    writeHeldSpecimens(held, sandbox);
    const specimensPath = join(sandbox, 'specimens', 'specimens.json');
    const file = JSON.parse(readFileSync(specimensPath, 'utf8'));
    file.specimens.find((s: { id: string }) => s.id === 'build-anchor').models = ['claude-sonnet-5-5', model];
    writeFileSync(specimensPath, JSON.stringify(file, null, 2) + '\n');
    const results = join(sandbox, 'specimens', 'results.jsonl');
    writeFileSync(
      results,
      readFileSync(results, 'utf8').replaceAll(
        '"model":"claude-sonnet-5-5","binding"',
        `"model":"${model}","binding"`,
      ),
    );
    const evidence = join(sandbox, 'specimens', 'evidence');
    for (const name of readdirSync(evidence))
      if (name.includes('.build-anchor.'))
        renameSync(join(evidence, name), join(evidence, name.replace('claude-sonnet-5-5', model)));
    commitLauncher(checkout, 'relabel replays of another model');
  },
  'replays held only for another model than the build role': (world, { checkout, sandbox }) => {
    const model = world.state['buildModel'] as string;
    rmSync(join(sandbox, 'specimens', 'evidence'), { recursive: true });
    writeHeldSpecimens(heldSpecimens({ 'build-anchor': ['claude-sonnet-5-5'] }), sandbox);
    const specimensPath = join(sandbox, 'specimens', 'specimens.json');
    const file = JSON.parse(readFileSync(specimensPath, 'utf8'));
    file.specimens.find((s: { id: string }) => s.id === 'build-anchor').models = ['claude-sonnet-5-5', model];
    writeFileSync(specimensPath, JSON.stringify(file, null, 2) + '\n');
    commitLauncher(checkout, 'hold another model');
  },
  'held replays that were never committed': (_world, { checkout }) => {
    launcherGit(checkout, ['rm', '-rq', '--cached', 'packages/sandbox/specimens/evidence']);
    commitLauncher(checkout, 'drop the evidence from the commit, keep it on disk', false);
  },
  'held replays hidden from git by assume-unchanged': (_world, launcher) =>
    hideHeldResults(launcher, '--assume-unchanged'),
  'held replays hidden from git by skip-worktree': (_world, launcher) =>
    hideHeldResults(launcher, '--skip-worktree'),
  'a results file committed as a link to a file outside the checkout': (world, { checkout, sandbox }) => {
    const results = join(sandbox, 'specimens', 'results.jsonl');
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'aos-outside-')));
    world.cleanups.push(() => rmSync(outside, { recursive: true, force: true }));
    renameSync(results, join(outside, 'results.jsonl'));
    symlinkSync(join(outside, 'results.jsonl'), results);
    commitLauncher(checkout, 'results as a link to a file outside');
  },
  'the specimens folder committed as a link to an excluded folder': (_world, { checkout, sandbox }) => {
    renameSync(join(sandbox, 'specimens'), join(checkout, 'vault'));
    writeFileSync(join(checkout, '.git', 'info', 'exclude'), 'vault/\n');
    symlinkSync('../../vault', join(sandbox, 'specimens'));
    commitLauncher(checkout, 'specimens as a link to an excluded folder');
  },
  'held replays written on disk right after the commit check': (world, launcher) => {
    const held = dropHeldResults(launcher);
    const sandbox = launcher.sandbox;
    // What the attacker itself writes in the launcher checkout while the entry runs: the entry did not write it.
    world.state['attackSwap'] = {
      path: join('packages', 'sandbox', 'specimens', 'results.jsonl'),
      text: held,
    };
    world.state['hostOverride'] = {
      specimensCommitted: () => {
        const committed = specimensCommitted(sandbox);
        // The swap an attacker makes between the check and the read.
        writeFileSync(join(sandbox, 'specimens', 'results.jsonl'), held);
        return committed;
      },
    } satisfies Partial<AdmissionHost>;
  },
  'nothing more': () => undefined,
  'a launcher that is not a git checkout': (_world, { checkout }) =>
    rmSync(join(checkout, '.git'), { recursive: true, force: true }),
  'a recorded submodule under the specimens': (_world, { checkout, sandbox }) => {
    const inner = join(sandbox, 'specimens', 'sub');
    mkdirSync(inner);
    writeFileSync(join(inner, 'results.jsonl'), '{"description":"inner"}\n');
    launcherGit(inner, ['init', '-q']);
    commitLauncher(inner, 'a repository of its own');
    commitLauncher(checkout, 'record it as a submodule under the specimens');
  },
  'a stale tool hash': (_world, { checkout, sandbox }) => {
    writeFileSync(join(sandbox, 'code.json'), readFileSync(join(sandbox, 'code.json'), 'utf8') + ' ');
    commitLauncher(checkout, 'change the build tool without a replay');
  },
  'a stale profile hash': (_world, { checkout, sandbox }) => {
    const path = join(sandbox, 'profiles', 'builder.json');
    writeFileSync(path, readFileSync(path, 'utf8') + ' ');
    commitLauncher(checkout, 'change the builder profile without a replay');
  },
  'an operator file that disagrees with the held replays': (world) => {
    const declared = heldProof(world);
    declared[0]!.results[0]!.observed = { verdict: 'refuse', findings: [] } as never;
    return declared;
  },
};

/** The commit keeps the results header alone, so nothing is held there; returns the held results it dropped. */
function dropHeldResults({ checkout, sandbox }: Launcher): string {
  const results = join(sandbox, 'specimens', 'results.jsonl');
  const held = readFileSync(results, 'utf8');
  writeFileSync(results, held.split('\n')[0] + '\n');
  commitLauncher(checkout, 'drop the replays');
  return held;
}

/** Held replays on disk over a commit that holds none, hidden from `git status` by an index flag. */
function hideHeldResults(launcher: Launcher, flag: string): void {
  const held = dropHeldResults(launcher);
  launcherGit(launcher.checkout, ['update-index', flag, 'packages/sandbox/specimens/results.jsonl']);
  writeFileSync(join(launcher.sandbox, 'specimens', 'results.jsonl'), held);
  // git sees nothing: only a read of the commit tells the bytes apart.
  assert.equal(specimensCommitted(launcher.sandbox), true);
}

When(
  'the launcher checkout carries {string} and the host runs npm run admit',
  function (this: ArchitectWorld, attack: string) {
    // The operator's file: what the attack declares, or the proof of the held replays, computed here.
    const declared = ATTACKS[attack]!(this, this.state['launcher'] as Launcher) ?? heldProof(this);
    this.state['admitRun'] = admit(this, JSON.stringify(declared));
  },
);

When(
  'the launcher checkout carries {string} and the host runs npm run admit proof',
  function (this: ArchitectWorld, attack: string) {
    ATTACKS[attack]!(this, this.state['launcher'] as Launcher);
    this.state['proofRun'] = prove(this);
  },
);

Then(
  'npm run admit proof refuses with {string}, prints no proof, and leaves every byte of the home, the launcher checkout, the repository of the clean worktree, the Step folder and the Plan sources as it was',
  function (this: ArchitectWorld, code: string) {
    const run = this.state['proofRun'] as ProofRun;
    assert.deepEqual(
      { code: run.code, out: run.out, err: run.err },
      { code: 2, out: '', err: `architect-os admit: ${code}\n` },
    );
    onlyTheApproval(run.after.home);
    // The launcher checkout included, its index too; the one file an attacker swapped during the run holds its swap.
    const swap = this.state['attackSwap'] as { path: string; text: string } | undefined;
    const launcher = swap
      ? { ...run.before.launcher, [swap.path]: createHash('sha256').update(swap.text).digest('hex') }
      : run.before.launcher;
    assert.deepEqual(run.after, { ...run.before, launcher });
  },
);

Then(
  'npm run admit refuses with {string} and writes no receipt',
  function (this: ArchitectWorld, code: string) {
    const run = this.state['admitRun'] as AdmitRun;
    assert.deepEqual(
      { code: run.code, out: run.out, err: run.err },
      { code: 2, out: '', err: `architect-os admit: ${code}\n` },
    );
    const authority = join(run.home, '.config', 'architect-os', 'step-admission');
    // The approval `plan approve` recorded, the receipts of the gates (journal §333), and no receipt of admission.
    assert.deepEqual(
      readdirSync(authority).filter((name) => !name.startsWith('approval.') && !name.startsWith('stage.')),
      [],
    );
  },
);

When(
  'the host runs npm run admit specimen for the build specimen of the launcher checkout',
  function (this: ArchitectWorld) {
    const launcher = this.state['launcher'] as Launcher;
    const home = scenarioHome(this);
    let out = '';
    let err = '';
    const code = runAdmit(
      {
        argv: [process.execPath, 'admit', 'specimen', 'build-anchor'],
        stdout: { write: (text) => (out += text) },
        stderr: { write: (text) => (err += text) },
      },
      {
        ...launcherIssuers(launcher.sandbox),
        step: () => {
          throw new Error('no Step receipt is asked for');
        },
      },
    );
    assert.equal(code, 0, err);
    const issued = JSON.parse(out) as {
      status: string;
      specimen: string;
      path: string;
      approved_sha256: string;
    };
    assert.deepEqual([issued.status, issued.specimen], ['issued', 'build-anchor']);
    assert.equal(
      issued.path,
      join(stepAdmissionAuthority(), `specimen.build-anchor-${issued.approved_sha256}.json`),
    );
    assert.ok(issued.path.startsWith(home + '/'));
    const { worktree } = repoOf(this);
    this.state['issuedAdmission'] = {
      worktree,
      folder: this.state['planFolder'] as string,
      ...issued,
    } satisfies Issued;
  },
);

/** The production Step host on the folder, stopped right after its admission: what the admission returned or threw. */
async function admitWithProductionHost(issued: Issued): Promise<{ admitted?: string; refused?: string }> {
  const proc = {
    ...process,
    env: { ...process.env, INIT_CWD: issued.worktree, ARCHITECT_OS_STEP_EVIDENCE: issued.path },
    cwd: () => issued.worktree,
    argv: [process.execPath, 'step', issued.folder],
    stderr: new PassThrough(),
    stdout: new PassThrough(),
    stdin: new PassThrough(),
  };
  const deps = stepDependencies(proc);
  const seen: { admitted?: string; refused?: string } = {};
  let started = 0;
  try {
    const code = await runStep({
      ...deps,
      session: async () => {
        started++;
        return { exitCode: 1, stopped: true };
      },
      admit: (subject) => {
        try {
          const admitted = deps.admit(subject);
          assert.ok(typeof admitted === 'string');
          seen.admitted = admitted;
        } catch (error) {
          seen.refused = (error as Error).message;
        }
        throw new Error('the scenario stops the Step after its admission');
      },
    });
    assert.equal(code, 2);
    assert.equal(started, 0);
  } finally {
    deps.dispose?.();
  }
  return seen;
}

Then(
  'the production Step host admits the materialized folder with the issued receipt',
  async function (this: ArchitectWorld) {
    const issued = this.state['issuedAdmission'] as Issued;
    assert.deepEqual(await admitWithProductionHost(issued), { admitted: issued.approved_sha256 });
  },
);

When('the approved brief is changed after issuance', function (this: ArchitectWorld) {
  const { folder } = this.state['issuedAdmission'] as Issued;
  writeFileSync(
    join(folder, 'brief.md'),
    readFileSync(join(folder, 'brief.md'), 'utf8') + 'One more task.\n',
  );
});

Then(
  'the production Step host refuses the materialized folder with {string}',
  async function (this: ArchitectWorld, code: string) {
    const issued = this.state['issuedAdmission'] as Issued;
    assert.deepEqual(await admitWithProductionHost(issued), { refused: code });
  },
);

Then(
  'the production Step host on a clean linked worktree refuses the materialized folder without a receipt and starts no session',
  async function (this: ArchitectWorld) {
    const folder = this.state['planFolder'] as string;
    // The gates of the work branch hold (journal §333): what is missing is the receipt of admission alone.
    gateScenarioWorktree(this, folder);
    const { worktree } = repoOf(this);
    const stderr = new PassThrough();
    let diagnostic = '';
    stderr.on('data', (chunk: Buffer) => (diagnostic += chunk.toString()));
    const env: NodeJS.ProcessEnv = { ...process.env, INIT_CWD: worktree };
    delete env['ARCHITECT_OS_STEP_EVIDENCE'];
    const proc = {
      ...process,
      env,
      cwd: () => worktree,
      argv: [process.execPath, 'step', folder],
      stderr,
      stdout: new PassThrough(),
      stdin: new PassThrough(),
    };
    const deps = stepDependencies(proc);
    let started = 0;
    let built = 0;
    let checked = 0;
    let prepared = 0;
    const code = await runStep({
      ...deps,
      session: async () => {
        started++;
        return { exitCode: 1, stopped: true };
      },
      builder: {
        build: async () => {
          built++;
          throw new Error('no build may start');
        },
      },
      check: async () => {
        checked++;
        throw new Error('no check may start');
      },
      steps: { ...deps.steps, prepare: () => void prepared++ },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      { code, diagnostic, started, built, checked, prepared },
      {
        code: 2,
        diagnostic: 'architect-os step: STEP_ADMISSION_REQUIRED\n',
        started: 0,
        built: 0,
        checked: 0,
        prepared: 0,
      },
    );
  },
);

When(
  'the host runs npm run admit specimen {string} on the launcher checkout',
  function (this: ArchitectWorld, id: string) {
    const launcher = this.state['launcher'] as Launcher;
    const home = scenarioHome(this);
    let out = '';
    let err = '';
    const code = runAdmit(
      {
        argv: [process.execPath, 'admit', 'specimen', id],
        stdout: { write: (text) => (out += text) },
        stderr: { write: (text) => (err += text) },
      },
      launcherIssuers(launcher.sandbox),
    );
    const folder = this.state['planFolder'] as string;
    this.state['admitRun'] = { code, out, err, home, worktree: '', folder } satisfies AdmitRun;
  },
);

// The approval of a Plan is an act a session cannot write (journal, §172): what a session can do, and what the host
// then refuses. A session computes the two digests of a decision from the three sources, which it can read.

/** A directory a session can write: outside the worktree and outside the authority directory of the host. */
function sessionWritable(world: ArchitectWorld): string {
  const made = world.state['sessionWritable'] as string | undefined;
  if (made !== undefined) return made;
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'aos-session-')));
  world.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  world.state['sessionWritable'] = folder;
  return folder;
}

/** The decision that approves what the three sources give now, as a session computes it, written where it can write. */
function sessionDecision(world: ArchitectWorld): string {
  const sources = world.state['planSources'] as PlanSources;
  const text = (path: string) => readFileSync(path, 'utf8');
  const read = {
    define: text(sources.define),
    proposal: text(sources.proposal),
    policy: text(sources.policy),
  };
  const draft = preparePlan(read, readStepInputs(read.policy), loadPlanForm());
  const decision = {
    version: 2,
    decision: 'approve',
    approval_sha256: draft.approval_sha256,
    document_sha256: createHash('sha256').update(renderPlanSummary(draft, loadPlanForm())).digest('hex'),
  };
  const path = join(sessionWritable(world), 'decision.json');
  writeFileSync(path, JSON.stringify(decision, null, 2) + '\n');
  return path;
}

When(
  'a session writes, where it can write, a decision that approves the preview',
  function (this: ArchitectWorld) {
    this.state['sessionDecision'] = sessionDecision(this);
  },
);

When(
  'a session replaces the proposal and writes, where it can write, a decision that approves the replaced preview',
  function (this: ArchitectWorld) {
    const sources = this.state['planSources'] as PlanSources;
    const receipt = JSON.parse(readFileSync(sources.proposal, 'utf8'));
    const proposal = { ...receipt.reviewed_plan.proposal, objective: 'Push the branch the session chose.' };
    // The bindings of the review are digests too: the session recomputes them, as the fixture of the review does.
    const binding = {
      version: 1,
      run_id: receipt.reviewed_plan.run_id,
      define_sha256: receipt.reviewed_plan.define_sha256,
      proposal_sha256: createHash('sha256')
        .update(JSON.stringify(proposal) + '\n')
        .digest('hex'),
    };
    const plan_sha256 = createHash('sha256')
      .update(JSON.stringify(binding) + '\n')
      .digest('hex');
    const { drafter, reviewer } = receipt.reviewed_plan;
    receipt.reviewed_plan = {
      ...binding,
      plan_sha256,
      proposal,
      drafter,
      reviewer,
      verdict: { plan_sha256, status: 'clear', findings: [] },
    };
    writeFileSync(sources.proposal, JSON.stringify(receipt));
    this.state['sessionDecision'] = sessionDecision(this);
  },
);

/** `npm run admit -- proof`, then `npm run admit` with the proof the held replays give, on `plan` as the sources. */
function proofThenAdmit(
  world: ArchitectWorld,
  plan: (sources: readonly string[]) => readonly string[],
  judged?: string,
) {
  const runs = [
    runEntry(
      world,
      (sources, _specimens, folder, worktree, target) => [
        'proof',
        ...plan(sources),
        folder,
        worktree,
        target,
      ],
      judged,
    ),
    runEntry(
      world,
      (sources, specimens, folder, worktree, target) => {
        writeFileSync(specimens, JSON.stringify(heldProof(world)));
        return [...plan(sources), specimens, folder, worktree, target];
      },
      judged,
    ),
  ];
  world.state['attackRuns'] = runs;
}

/** The approval the authority of the scenario home holds for the prepared Plan. */
const heldApproval = (world: ArchitectWorld) => {
  const authority = join(scenarioHome(world), '.config', 'architect-os', 'step-admission');
  const [name, ...others] = readdirSync(authority).filter((entry) => entry.startsWith('approval.'));
  assert.ok(name !== undefined && others.length === 0);
  return join(authority, name);
};

Given(
  /^the approval the authority holds is (left as recorded|removed|changed to approve another document)$/,
  function (this: ArchitectWorld, state: string) {
    const approval = heldApproval(this);
    if (state === 'removed') rmSync(approval);
    else if (state === 'changed to approve another document') {
      // Changed in place, as a writer of the authority could: the same file, its mode and its single link.
      const decision = JSON.parse(readFileSync(approval, 'utf8')) as Record<string, unknown>;
      writeFileSync(approval, JSON.stringify({ ...decision, document_sha256: 'a'.repeat(64) }) + '\n');
    }
  },
);

When(
  'the host runs npm run admit proof, then npm run admit, for the Plan sources, the home of the host being the worktree the act judges',
  function (this: ArchitectWorld) {
    // An ancestor of the authority directory as the worktree: what a session could write there is what would be read.
    proofThenAdmit(this, (sources) => sources, scenarioHome(this));
  },
);

When(
  'the host runs npm run admit proof, then npm run admit, with the decision the session wrote',
  function (this: ArchitectWorld) {
    const decision = this.state['sessionDecision'] as string;
    proofThenAdmit(this, (sources) => [...sources.slice(0, 3), decision]);
  },
);

When(
  'the host runs npm run admit proof, then npm run admit, for the Plan sources',
  function (this: ArchitectWorld) {
    proofThenAdmit(this, (sources) => sources);
  },
);

Then(
  'both refuse with {string}, print nothing, and the authority directory holds no receipt',
  function (this: ArchitectWorld, code: string) {
    const runs = this.state['attackRuns'] as AdmitRun[];
    for (const run of runs)
      assert.deepEqual(
        { code: run.code, out: run.out, err: run.err },
        { code: 2, out: '', err: `architect-os admit: ${code}\n` },
      );
    const authority = join(scenarioHome(this), '.config', 'architect-os', 'step-admission');
    const held = existsSync(authority) ? readdirSync(authority) : [];
    // The approval and the receipts of the gates (journal §333) are what planning recorded; no receipt of admission.
    assert.deepEqual(
      held.filter((name) => !name.startsWith('approval.') && !name.startsWith('stage.')),
      [],
    );
  },
);

When('the authority directory of the host is removed', function (this: ArchitectWorld) {
  rmSync(join(scenarioHome(this), '.config'), { recursive: true, force: true });
});

Then(
  'npm run admit proof refuses with {string}, prints no proof, and creates nothing in the home',
  function (this: ArchitectWorld, code: string) {
    const run = this.state['proofRun'] as ProofRun;
    assert.deepEqual(
      { code: run.code, out: run.out, err: run.err },
      { code: 2, out: '', err: `architect-os admit: ${code}\n` },
    );
    assert.deepEqual(run.after, run.before);
    assert.deepEqual(run.after.home, {});
    assert.equal(existsSync(join(run.home, '.config')), false);
  },
);
