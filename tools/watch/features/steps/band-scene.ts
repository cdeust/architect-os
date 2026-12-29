import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { intentFormPath } from '../../src/application/maintain.js';
import { BANDS, LEDGER, METRIC, SPECIMENS } from '../../src/infrastructure/bands-command.js';
import type { HeldRun } from '../../src/infrastructure/in-memory-ci.js';
import { runBandsJob, watchDependencies, type WatchDependencies } from '../../src/main.js';
import { fakeGithub, heldRun } from './ci-runs.js';
import { REPOSITORY, throwawayRoot, type Request, type WatchWorld } from './support.js';

/** A throwaway repository, its fake GitHub and its clock, for the scenarios of the control bands. */

export const NOW = '2026-03-31T05:43:00.000Z';
export const PREFIX = 'ci_test_failure_rate-';
export const HOSTED = {
  GITHUB_REPOSITORY: 'cdeust/architect-os',
  GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/bands.yml@refs/heads/main',
  GITHUB_RUN_ID: '900',
  GITHUB_RUN_ATTEMPT: '2',
};

export interface BandScene {
  root: string;
  runs: HeldRun[];
  token: string | undefined;
  /** The part of an address GitHub answers with 404. */
  missing: string | undefined;
  /** The seconds GitHub asks to wait before each of its first answers, and how long the last command waited. */
  limited?: number[];
  waited?: number[];
  jobFailure?: { page: number; kind: 'gateway' | 'network' };
  /** The addresses the last command asked GitHub for. */
  asked: string[];
  code: number;
  out: string;
  err: string;
}
export const sceneOf = (world: WatchWorld): BandScene => world.state['bands'] as BandScene;
export const queueOf = ({ root }: BandScene): string => join(root, 'run/state/watch-intents');
export const logOf = ({ out }: BandScene): Record<string, unknown>[] =>
  out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const { at, ...facts } = JSON.parse(line) as Record<string, unknown>;
      assert.equal(at, NOW);
      return facts;
    });

/** The outputs of the job, read as GitHub reads the form of several lines. */
export function outputsOf({ root }: BandScene): Record<string, string> {
  const file = join(root, 'outputs');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  return Object.fromEntries(
    [...text.matchAll(/^(\w+)<<(.+)\n([\s\S]*?)\n\2\n/gm)].map(([, name, , value]) => [name, value]),
  );
}

/** What the programs of `rattle/` print, as the hosted jobs read it (docs/design/journal/430.md). */
export const TABLES = ['rattle/tables/scan_rhythm.tsv', 'rattle/tables/github_wait.tsv'];

export function newScene(world: WatchWorld): BandScene {
  const root = throwawayRoot(world);
  for (const path of [BANDS, METRIC, LEDGER, SPECIMENS, intentFormPath(), ...TABLES]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    cpSync(join(REPOSITORY, path), join(root, path));
  }
  mkdirSync(join(root, 'run/state'), { recursive: true });
  const scene = {
    root,
    runs: [],
    token: 'fixture',
    missing: undefined,
    asked: [],
    code: -1,
    out: '',
    err: '',
  };
  world.state['bands'] = scene;
  return scene;
}

/** The number of the next run. GitHub never gives one twice, even after a run is deleted. */
export const nextRun = ({ runs }: Pick<BandScene, 'runs'>): string =>
  String(Math.max(0, ...runs.map(({ id }) => Number(id))) + 1);

/** Adds the runs of one day: one commit an hour, the first ones refused, and the first of these the last to end. */
export function judge(scene: BandScene, day: string, refused: number, judged: number): void {
  for (let hour = 0; hour < judged; hour++) {
    const id = nextRun(scene);
    const conclusion = hour < refused ? 'failure' : 'success';
    const made = heldRun(id, 'gate-push.yml', `${day}T0${hour}:00:00Z`, [conclusion]);
    const completedAt = `${day}T${hour === 0 ? '10' : '09'}:00:00Z`;
    scene.runs.push({ ...made, jobs: made.jobs.map((job) => ({ ...job, completedAt })) });
  }
}

export function replaceDay(scene: BandScene, day: string, refused: number, judged: number): void {
  scene.runs = scene.runs.filter(({ createdAt }) => !createdAt.startsWith(day));
  judge(scene, day, refused, judged);
}

export const edit = ({ root }: BandScene, path: string, change: (text: string) => string): void => {
  const before = readFileSync(join(root, path), 'utf8');
  const after = change(before);
  assert.notEqual(after, before, path);
  writeFileSync(join(root, path), after);
};

export async function run(
  scene: BandScene,
  argv: readonly string[],
  start: (proc: Parameters<typeof runBandsJob>[0], deps: WatchDependencies) => Promise<number>,
  env: NodeJS.ProcessEnv = {},
): Promise<void> {
  scene.out = '';
  scene.err = '';
  const proc = {
    argv: ['node', 'watch', ...argv],
    env: { GH_TOKEN: scene.token, ...env },
    cwd: () => scene.root,
    stdout: { write: (text: string) => (scene.out += text) },
    stderr: { write: (text: string) => (scene.err += text) },
  };
  const requests: Request[] = [];
  const github = fakeGithub(scene.runs, requests);
  const answer = ((input: string, init: RequestInit) => {
    if (scene.missing !== undefined && input.includes(scene.missing))
      return Promise.resolve(new Response('{}', { status: 404 }));
    if (
      scene.jobFailure !== undefined &&
      input.includes('/jobs?') &&
      new URL(input).searchParams.get('page') === String(scene.jobFailure.page)
    ) {
      requests.push({ url: input, init });
      if (scene.jobFailure.kind === 'network') return Promise.reject(new Error('private network error'));
      return Promise.resolve(new Response('private response body', { status: 502 }));
    }
    const after = scene.limited?.shift();
    return after === undefined
      ? github(input, init)
      : Promise.resolve(new Response('{}', { status: 403, headers: { 'retry-after': String(after) } }));
  }) as typeof fetch;
  scene.waited = [];
  const deps = {
    ...watchDependencies(proc),
    root: scene.root,
    fetch: answer,
    clock: () => new Date(NOW),
    wait: (ms: number) => Promise.resolve(scene.waited!.push(ms)),
  };
  scene.code = await start(proc, deps);
  scene.asked = requests.map(({ url }) => url);
}

export const hostedEnv = ({ root }: BandScene): NodeJS.ProcessEnv => ({
  ...HOSTED,
  GITHUB_OUTPUT: join(root, 'outputs'),
  ARCHITECT_OS_RUN_DIR: join(root, 'run'),
});
export const runJob = (scene: BandScene, argv: readonly string[], env: NodeJS.ProcessEnv): Promise<void> =>
  run(scene, argv, runBandsJob, env);
