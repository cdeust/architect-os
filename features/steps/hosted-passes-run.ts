// The jobs of a hosted Build as features/repository/hosted-passes.feature plays them: each is a new process on a new
// machine, which holds only what the run uploaded.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { create } from '../../packages/sandbox/features/steps/bound-run.js';
import type { GhForgeFixture } from '../../tools/deliver/features/steps/gh-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { gitTo } from '../support/foreign-target.js';
import type { ApprovedPlan } from './approved-plan.js';
import { ROOT, stored } from './helpers.js';
import { GROUNDING, STEP, type Described } from './hosted-passes-plan.js';

/** What one job printed and how it ended (features/fixtures/hosted-passes.mjs). */
export interface Ended {
  readonly status?: number;
  readonly refusal?: string;
  readonly started: string[];
  /** The brief of each builder, and of each review. */
  readonly briefs: string[];
  readonly reviewed: string[];
  readonly commands: string[];
  readonly said: string[];
  /** The line Step prints for each pass on the other stream of the job. */
  readonly summaries: Record<string, unknown>[];
  readonly printed?: { stdout: string; stderr: string };
}

/** The run on GitHub: its repository, what its jobs uploaded, and the runner of the job in progress. */
export interface HostedBuild {
  readonly lab: string;
  /** The target the run works on, and what puts it on a machine beside the launcher when it is another repository. */
  readonly target: Described;
  readonly placed?: PlacedTarget;
  /** The commit of the default branch the run started from, and the reviewed Plan on the branch of the Step. */
  readonly destination: string;
  readonly start: string;
  /** The digests of the intent a person accepted. */
  readonly accepted: ApprovedPlan['accepted'];
  /** What the repository of the target stored as the subscription of the model sessions. */
  readonly subscription?: string;
  ended?: Ended;
  published?: { gh: GhForgeFixture; commit: string };
}
export interface PlacedTarget {
  /** The commit of the launcher the target calls. */
  readonly launcher: string;
  /** The folder of the job that installed the project: its target, its archive. */
  readonly temp: string;
  readonly environment: string;
  readonly sha256: string;
}
type Job = 'build' | 'deliver';

export const RUN = 7;
/** A process per job, and in the longest three passes of real Git, issuer and compiler work. */
export const JOB = { timeout: 180_000 };
export const hosted = (world: ArchitectWorld) => stored<HostedBuild>(world, 'hosted build');
export const uploaded = ({ lab }: HostedBuild, name: string) => join(lab, 'artifacts', name);

/** What an artifact keeps of a folder: the bytes and the names, never the modes nor the owners. */
function transfer(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [source, copy] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) transfer(source, copy);
    else if (entry.isSymbolicLink()) cpSync(source, copy, { verbatimSymlinks: true });
    else writeFileSync(copy, readFileSync(source));
  }
}

/** The run `aos` admits on the machine of each job. */
const RUNS: Record<Job, string> = { build: 'rBuildJ', deliver: 'rPublsh' };

/** Plays a script of the launcher as a step of a job. */
export function playScript(name: string, args: readonly string[], env: Record<string, string | undefined>) {
  const file = join(ROOT, 'scripts', name);
  const ended = spawnSync(process.execPath, ['--import', 'tsx', file, ...args], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
  assert.equal(ended.status, 0, ended.stderr);
  return ended;
}

/** What a job knows of the run before the documents of the Step are approved. */
export type Settled = Pick<HostedBuild, 'lab' | 'target' | 'destination'>;

/**
 * What GitHub and the runner give a job of the run, on a machine whose folder is `job`. `called`: the commit of the
 * launcher a target calls.
 */
export function jobEnvironment({ lab, target, destination }: Settled, job: string, called?: string) {
  const { repository, destination: trunk } = target;
  return {
    PATH: gitTo(job, join(lab, 'origin'), 'https://github.com/' + repository) + delimiter + process.env.PATH,
    RUNNER_TEMP: join(job, 'temp'),
    GITHUB_SHA: destination,
    GITHUB_REF: 'refs/heads/' + trunk,
    GITHUB_REPOSITORY: repository,
    GITHUB_TOKEN: 'actions',
    GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/loop-stage.yml@refs/heads/${trunk}`,
    // The launcher is the checkout of the job: the one of this repository when the target is another one.
    GITHUB_WORKSPACE: called ? ROOT : join(job, 'checkout'),
    ...(called && { AOS_LAUNCHER: called }),
  };
}

/** A new machine at the path every runner of GitHub has, with a clone of main and nothing of the other jobs. */
function newRunner(
  build: HostedBuild,
  mode: Job,
): { job: string; temp: string; env: Record<string, string> } {
  const { lab, destination, start, target, placed } = build;
  const job = join(lab, 'job');
  rmSync(job, { recursive: true, force: true });
  mkdirSync(join(job, 'temp'), { recursive: true });
  const root = join(job, 'root');
  // What `aos` prepares on a runner: the private state of the runs is under it.
  mkdirSync(join(root, 'state'), { recursive: true, mode: 0o700 });
  const env = { ...create(root, RUNS[mode]).env, ...jobEnvironment(build, job, placed?.launcher) };
  if (placed) placeTarget(placed, mode, env);
  else {
    const checkout = join(job, 'checkout');
    gitInFixture(lab, ['clone', '-q', '--no-local', join(lab, 'origin'), checkout]);
    // The run keeps the commit of main it started from, wherever main is when a job starts.
    gitInFixture(checkout, ['checkout', '-q', '--detach', destination]);
    gitInFixture(checkout, ['remote', 'set-url', 'origin', 'https://github.com/' + target.repository]);
  }
  const workflow_run = {
    event: 'push',
    path: '.github/workflows/loop-entry.yml',
    conclusion: 'success',
    head_branch: 'step/' + STEP,
    head_sha: start,
    head_repository: { full_name: target.repository },
  };
  writeFileSync(join(job, 'event.json'), JSON.stringify({ workflow_run }));
  return { job, temp: join(job, 'temp'), env };
}

/** The steps of a job on a target: its checkout and, before a Build, the environment another job installed. */
function placeTarget(placed: PlacedTarget, mode: Job, env: Record<string, string>): void {
  playScript('place-target.mjs', [], env);
  rmSync(placed.environment, { recursive: true, force: true });
  if (mode !== 'build') return;
  transfer(join(placed.temp, 'environment'), join(env['RUNNER_TEMP']!, 'environment'));
  playScript('target-environment.mjs', ['restore'], { ...env, ENVIRONMENT_SHA256: placed.sha256 });
}

/**
 * The job `loop / prepare target`, which has no secret: it installs the project of the target, and gives the digest of
 * what it uploads.
 */
export function installTarget(build: Settled, launcher: string): PlacedTarget {
  const job = join(build.lab, 'installer');
  mkdirSync(join(job, 'temp'), { recursive: true });
  mkdirSync(join(job, 'root', 'state'), { recursive: true, mode: 0o700 });
  const placed = { launcher, temp: join(job, 'temp'), environment: build.target.prepare!.environment };
  const output = join(job, 'output');
  const env = {
    ...create(join(job, 'root'), 'rInstal').env,
    ...jobEnvironment(build, job, launcher),
  };
  playScript('place-target.mjs', [], env);
  playScript('target-environment.mjs', ['prepare'], { ...env, GITHUB_OUTPUT: output });
  return { ...placed, sha256: readFileSync(output, 'utf8').trim().replace('sha256=', '') };
}

/** The outputs of the job that builds, as the two later jobs receive them. */
export function outputs(build: HostedBuild): { commit: string; digest: string } {
  const file = uploaded(build, 'output');
  if (!existsSync(file)) return { commit: '', digest: '' };
  const [, commit, digest] = /^build_sha=(.*)\nbundle_sha256=(.*)\n$/.exec(readFileSync(file, 'utf8')) ?? [];
  assert.ok(commit && digest, 'the outputs of the job');
  return { commit, digest };
}

/**
 * `until`: which of the two jobs of the publisher plays, the one that waits for the trial or the one that ends the delivery.
 * `attempt`: the one of the run that plays it; the first one built.
 */
export function play(
  build: HostedBuild,
  mode: Job,
  script: readonly string[],
  until: 'ci' | 'end' = 'end',
  attempt = 1,
): Ended {
  const { job, temp, env } = newRunner(build, mode);
  if (mode !== 'build') transfer(uploaded(build, 'candidate'), join(temp, 'candidate'));
  const { commit, digest } = outputs(build);
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-test-module-mocks',
      '--disable-warning=ExperimentalWarning',
      '--import',
      'tsx',
      'features/fixtures/hosted-passes.mjs',
      mode,
      job,
      JSON.stringify(script),
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...env,
        STEP,
        EXECUTION_SHA: build.start,
        STAGE_ATTEMPT: '1',
        GITHUB_RUN_ID: String(RUN),
        GITHUB_RUN_ATTEMPT: String(attempt),
        BASE_SHA: build.destination,
        GITHUB_API_URL: 'https://api.github.com',
        GITHUB_EVENT_NAME: 'workflow_run',
        GITHUB_EVENT_PATH: join(job, 'event.json'),
        INTENT_SOURCE_SHA256: build.accepted.source_sha256,
        INTENT_FEATURE_SHA256: build.accepted.feature_sha256,
        DEFINE_GROUNDING_SHA256: GROUNDING,
        ...(mode === 'build'
          ? {
              STAGE: 'build',
              CLAUDE_CODE_OAUTH_TOKEN: build.subscription ?? 'fixture-subscription',
              GITHUB_OUTPUT: join(temp, 'output'),
            }
          : { BUILD_RESULT: 'success', BUILD_SHA: commit, BUNDLE_SHA256: digest }),
        ...(mode === 'deliver'
          ? {
              APP_SLUG: build.target.requires.identity.app,
              DELIVERY_UNTIL: until,
              GH_TOKEN: 'application',
              STEP_HEAD_SHA: build.start,
            }
          : {}),
      },
    },
  );
  assert.ifError(run.error);
  const stopped = script.at(-1) === 'the end of its time';
  assert.deepEqual([run.status, run.signal], stopped ? [null, 'SIGKILL'] : [0, null], run.stderr);
  if (mode === 'build') {
    for (const name of ['refused-build', 'candidate'])
      if (existsSync(join(temp, name))) transfer(join(temp, name), uploaded(build, name));
    if (existsSync(join(temp, 'output'))) cpSync(join(temp, 'output'), uploaded(build, 'output'));
  }
  return { ...(JSON.parse(run.stdout) as Ended), ...(run.signal && { refusal: run.signal }) };
}
