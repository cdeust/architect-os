// The run of features/repository/hosted-passes-target.feature: a repository the loop does not own, whose three approved
// documents were proposed by the scripts of the launcher, then merged one after the other.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { create } from '../../packages/sandbox/features/steps/bound-run.js';
import { foreignDescription, foreignTree } from '../support/foreign-target.js';
import type { ApprovedPlan } from './approved-plan.js';
import { Given, ROOT, Then } from './helpers.js';
import { changePlan, STEP, type Described } from './hosted-passes-plan.js';
import {
  hosted,
  installTarget,
  JOB,
  jobEnvironment,
  playScript,
  type Settled,
  type PlacedTarget,
} from './hosted-passes-run.js';
import { pythonCommands } from './target-environment.js';

const STAGES = ['intent', 'spec', 'plan'] as const;
type Files = ApprovedPlan['stages'][number];
type Run = Settled & { readonly placed: PlacedTarget };

/** The description of the target: its check is a program of the project, played by the environment its commands fill. */
function describe(environment: string): Described {
  const { requires, ...own } = foreignDescription();
  const command = [
    'env',
    'PYTHONPATH=.',
    'PYTHONDONTWRITEBYTECODE=1',
    environment + '/bin/python',
    'tests/check.py',
  ];
  const step = { outcome: 'passed', checks: [{ name: 'tests', command, limitSeconds: 60 }] };
  const prepare = { environment, commands: pythonCommands(environment) };
  return { ...own, prepare, requires: { ...requires, step } } as Described;
}

/** What the check plays: the package it installed, and each module of the project. */
const CHECK = `import importlib, pkgutil
import scales, snakes

assert snakes.length(scales.COUNT) == 14
for found in pkgutil.iter_modules(snakes.__path__):
    importlib.import_module('snakes.' + found.name)
`;

/** What the job of the models leaves for the job that publishes: the files of the stage, and the digest of them all. */
function produced(files: Files, folder: string): Record<string, string> {
  const listed = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1));
  const manifest = createHash('sha256');
  for (const [path, bytes] of listed) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), bytes);
    manifest.update(`${createHash('sha256').update(bytes).digest('hex')}  ${basename(path)}\n`);
  }
  return { STAGE_DIRECTORY: folder, FILES_SHA256: manifest.digest('hex') };
}

/** The job that publishes one approved document, on its own machine; answers the branch it proposed. */
function propose(run: Run, stage: (typeof STAGES)[number], base: string, files: Files): string {
  const job = join(run.lab, stage);
  const event = join(job, 'event.json');
  const output = join(job, 'output');
  mkdirSync(join(job, 'temp'), { recursive: true });
  mkdirSync(join(job, 'root', 'state'), { recursive: true, mode: 0o700 });
  const env = {
    ...create(join(job, 'root'), 'rStages').env,
    ...jobEnvironment(run, job, run.placed.launcher),
  };
  playScript('place-target.mjs', [], env);
  const intent = Object.values(files)[0]!.toString();
  writeFileSync(event, JSON.stringify({ inputs: { step: STEP, intent } }));
  const own =
    stage === 'intent'
      ? { GITHUB_EVENT_PATH: event }
      : { STEP, STAGE: stage, EXECUTION_SHA: base, ...produced(files, join(job, 'files')) };
  const script = stage === 'intent' ? 'prepare-intent.mjs' : 'prepare-spec.mjs';
  playScript(script, [], { ...env, ...own, GITHUB_OUTPUT: output });
  assert.match(readFileSync(output, 'utf8'), new RegExp(`^name=${STEP}\nhead=\\w{40}\n`));
  return stage === 'intent' ? 'intent/' + STEP : `${stage}/${STEP}/${base}`;
}

/** A person merges the proposal into the branch of the Step: GitHub squashes it. */
function merge(origin: string, proposal: string): string {
  gitInFixture(origin, ['checkout', '-q', 'step/' + STEP]);
  gitInFixture(origin, ['merge', '-q', '--squash', proposal]);
  commitAllInFixture(origin, 'Accept ' + proposal);
  return gitInFixture(origin, ['rev-parse', 'HEAD']).trim();
}

/** A bare working repository serves the forge: its checkout is never on a branch a job pushes. */
function openTarget(lab: string, launcher: string, target: Described): string {
  const origin = join(lab, 'origin');
  for (const [path, text] of Object.entries({ ...foreignTree(launcher, target), 'tests/check.py': CHECK })) {
    mkdirSync(dirname(join(origin, path)), { recursive: true });
    writeFileSync(join(origin, path), text);
  }
  gitInFixture(origin, ['init', '-q', '-b', target.destination]);
  commitAllInFixture(origin, 'Settle the loop');
  return gitInFixture(origin, ['rev-parse', 'HEAD']).trim();
}

Given('a target in Python whose intent, Spec and Plan were proposed and merged', JOB, async function () {
  const lab = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-target-')));
  this.cleanups.push(() => rmSync(lab, { recursive: true, force: true }));
  const target = describe(join(lab, 'aos-environment'));
  const launcher = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const opened = { lab, target, destination: openTarget(lab, launcher, target) };
  const run = { ...opened, placed: installTarget(opened, launcher) };
  const { accepted, stages } = await changePlan(target);
  let start = opened.destination;
  for (const [index, stage] of STAGES.entries())
    start = merge(join(lab, 'origin'), propose(run, stage, start, stages[index]!));
  gitInFixture(join(lab, 'origin'), ['checkout', '-q', target.destination]);
  this.state['hosted build'] = { ...run, start, accepted };
});

Given('the target stored no subscription', function () {
  // GitHub gives an absent secret as an empty text.
  this.state['hosted build'] = { ...hosted(this), subscription: '' };
});

Then('the default branch of the target did not move', function () {
  const { lab, target, destination } = hosted(this);
  const tip = gitInFixture(join(lab, 'origin'), ['rev-parse', 'refs/heads/' + target.destination]).trim();
  assert.equal(tip, destination);
});
