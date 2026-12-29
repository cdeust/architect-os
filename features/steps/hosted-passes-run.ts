// The jobs of a hosted Build as features/repository/hosted-passes.feature plays them: each is a new process on a new
// machine, which holds only what the run uploaded.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { create } from '../../packages/sandbox/features/steps/bound-run.js';
import { REPO, type GhForgeFixture } from '../../tools/deliver/features/steps/gh-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, stored } from './helpers.js';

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
  /** The commit of main the run started from, and the reviewed Plan on the branch of the Step. */
  readonly destination: string;
  readonly start: string;
  ended?: Ended;
  published?: { gh: GhForgeFixture; commit: string };
}
type Job = 'build' | 'gate' | 'deliver';

export const STEP = 'change';
export const TARGET = 'tools/deliver/targets/architect-os.json';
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
const RUNS: Record<Job, string> = { build: 'rBuildJ', gate: 'rGateJb', deliver: 'rPublsh' };

/** A new machine at the path every runner of GitHub has, with a clone of main and nothing of the other jobs. */
function newRunner(
  { lab }: HostedBuild,
  mode: Job,
): { job: string; temp: string; env: Record<string, string> } {
  const job = join(lab, 'job');
  rmSync(job, { recursive: true, force: true });
  mkdirSync(join(job, 'temp'), { recursive: true });
  const checkout = join(job, 'checkout');
  gitInFixture(lab, ['clone', '-q', '--no-local', join(lab, 'origin'), checkout]);
  gitInFixture(checkout, ['remote', 'set-url', 'origin', 'https://github.com/' + REPO]);
  const root = join(job, 'root');
  // What `aos` prepares on a runner: the private state of the runs is under it.
  mkdirSync(join(root, 'state'), { recursive: true, mode: 0o700 });
  return { job, temp: join(job, 'temp'), env: create(root, RUNS[mode]).env };
}

/** The outputs of the job that builds, as the two later jobs receive them. */
export function outputs(build: HostedBuild): { commit: string; digest: string } {
  const file = uploaded(build, 'output');
  if (!existsSync(file)) return { commit: '', digest: '' };
  const [, commit, digest] = /^build_sha=(.*)\nbundle_sha256=(.*)\n$/.exec(readFileSync(file, 'utf8')) ?? [];
  assert.ok(commit && digest, 'the outputs of the job');
  return { commit, digest };
}

/** `until`: which of the two jobs of the publisher plays, the one that waits for the trial or the one that ends the delivery. */
export function play(
  build: HostedBuild,
  mode: Job,
  script: readonly string[],
  until: 'ci' | 'end' = 'end',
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
        RUNNER_TEMP: temp,
        STEP,
        EXECUTION_SHA: build.start,
        STAGE_ATTEMPT: '1',
        GITHUB_RUN_ID: String(RUN),
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_SHA: build.destination,
        BASE_SHA: build.destination,
        ...(mode === 'build'
          ? {
              STAGE: 'build',
              CLAUDE_CODE_OAUTH_TOKEN: 'fixture-subscription',
              GITHUB_OUTPUT: join(temp, 'output'),
            }
          : { BUILD_RESULT: 'success', BUILD_SHA: commit, BUNDLE_SHA256: digest }),
        ...(mode === 'gate' ? { GITHUB_WORKSPACE: ROOT } : {}),
        ...(mode === 'deliver'
          ? {
              APP_SLUG: 'aos-livraison-cdeust',
              DELIVERY_UNTIL: until,
              GH_TOKEN: 'application',
              GITHUB_TOKEN: 'actions',
              GATE_RESULT: 'success',
              STEP_HEAD_SHA: build.start,
              GITHUB_REPOSITORY: REPO,
              GITHUB_REF: 'refs/heads/main',
              GITHUB_EVENT_NAME: 'workflow_run',
              GITHUB_WORKFLOW_REF: REPO + '/.github/workflows/loop-stage.yml@refs/heads/main',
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
