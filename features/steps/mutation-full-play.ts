import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { fixtureGit, repository } from '../../tools/test-gate/features/steps/repository.js';
import { runHostedGate } from '../../tools/test-gate/src/infrastructure/hosted-gate.js';
import { FULL_THROUGHPUT } from '../../tools/test-gate/src/infrastructure/hosted-lots.js';
import { runScheduledWatch } from '../../tools/watch/src/main.js';
import { ROOT } from './helpers.js';

// A full pass refused by its estimate, played from the lines of .github/workflows/mutation-full.yml in the order of
// its jobs and steps (docs/design/journal/272.md): each `run:` is read from the file and run here, each `if:` and each
// expression is read from the file and resolved here on the outcomes the lines before it left. A line, a condition or
// an expression this file does not know fails the scenario: the workflow cannot change without it.
//
// What only a hosted runner plays is listed, not played: the admission of a job (tools/runtime/gate-job.sh, which
// every command passes through, and the lines that prepare it), the actions, and GitHub's own reading of the file.
// The scenarios that judge a played pass are in mutation-full-refused.ts.

export const WORKFLOW = '.github/workflows/mutation-full.yml';
const GATE_JOB = 'sh tools/runtime/gate-job.sh -- ';
const HOSTED = GATE_JOB + 'node --import tsx tools/test-gate/src/hosted.ts ';
const REPORT_FILES = GATE_JOB + 'node tools/test-gate/report-files.mjs ';
const TREE_LOCK =
  GATE_JOB + "/usr/bin/python3 -I tools/test-gate/with-tree-lock.py exec bash -e -o pipefail <<'ADMITTED'";
const WATCH = 'node --import tsx tools/watch/src/hosted.ts';

/** The lines that prepare a hosted job, and the build of Watch: they hold no rule of the refused pass. */
const PREPARES = new Set([
  'sh "$GITHUB_WORKSPACE/tools/runtime/provision-hosted.sh"',
  'git update-ref "$AOS_GATE_DESTINATION" HEAD^1',
  './aos -- node tools/runtime/gate-job.mjs capture',
  GATE_JOB + 'npm ci --ignore-scripts',
  [
    TREE_LOCK,
    '/usr/bin/python3 -I tools/test-gate/with-tree-lock.py candidate npm exec --no -- tsc -b tools/watch',
    'ADMITTED',
    '',
  ].join('\n'),
]);

type Outcome = 'success' | 'failure' | 'skipped';
export interface Step {
  readonly id?: string;
  readonly name?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Record<string, string>;
}
export interface Job {
  readonly if?: string;
  readonly needs?: string | readonly string[];
  readonly env?: Record<string, string>;
  readonly outputs?: Record<string, string>;
  readonly steps?: readonly Step[];
}
export interface Played {
  result: Outcome;
  readonly outcomes: Record<string, Outcome>;
  readonly outputs: Record<string, Record<string, string>>;
  readonly lines: string[];
}
type Needs = Record<string, { result: Outcome; outputs: Record<string, string> }>;
export interface Pass {
  readonly jobs: Record<string, Played | 'skipped'>;
  readonly intents: Record<string, string>;
  readonly watch: string[];
  readonly claim: Record<string, unknown>;
}

/** The conditions of the steps of the file, each by its text: whether the step runs after what came before it. */
const STEP_IF: Record<string, (failed: boolean, played: Played) => boolean> = {
  'success()': (failed) => !failed,
  "(success() || failure()) && (steps.replay.outcome == 'success' || steps.replay.outcome == 'failure')": (
    _,
    p,
  ) => p.outcomes['replay'] === 'success' || p.outcomes['replay'] === 'failure',
  "always() && steps.runtime.outcome == 'success'": (_, p) => p.outcomes['runtime'] === 'success',
  "always() && steps.exports.outcome == 'success'": (_, p) => p.outcomes['exports'] === 'success',
  "${{ success() && steps.hold.outputs.held == 'yes' }}": (failed, p) =>
    !failed && p.outputs['hold']?.['held'] === 'yes',
  "${{ success() && steps.exports.outcome == 'success' }}": (failed, p) =>
    !failed && p.outcomes['exports'] === 'success',
};

/** The conditions of the jobs of the file, each by its text, on the scheduled pass of main. */
const JOB_IF: Record<string, (needs: Needs) => boolean> = {
  "${{ needs.mutation-full-plan.outputs.refused == 'no' }}": (needs) =>
    needs['mutation-full-plan']?.outputs['refused'] === 'no',
  '${{ !cancelled() }}': () => true,
  "${{ !cancelled() && github.event_name == 'schedule' && github.ref == 'refs/heads/main' && github.repository == 'cdeust/architect-os' && needs.mutation-full.result == 'failure' }}":
    (needs) => needs['mutation-full']?.result === 'failure',
};

const GITHUB: Record<string, string> = { run_id: '500', run_attempt: '4' };

/** One operand of an expression of the file: an outcome, an output, a result, or a fact of the run. */
function operand(text: string, played: Played, needs: Needs): string {
  const [root, name, kind, key] = text.split('.');
  if (root === 'steps' && kind === 'outcome') return played.outcomes[name as string] ?? '';
  if (root === 'steps' && kind === 'outputs') return played.outputs[name as string]?.[key as string] ?? '';
  if (root === 'needs' && kind === 'result') return needs[name as string]?.result ?? '';
  if (root === 'needs' && kind === 'outputs') return needs[name as string]?.outputs[key as string] ?? '';
  if (root === 'github' && kind === undefined && (name as string) in GITHUB) return GITHUB[name as string]!;
  throw new Error('an expression of the workflow this scenario does not know: ' + text);
}

/** A value of the file: a literal, or one expression whose operands are joined by `||`, the first that is not empty. */
function value(text: string, played: Played, needs: Needs): string {
  const expression = /^\$\{\{ (.*) \}\}$/.exec(text);
  if (expression === null) {
    assert.ok(!text.includes('${{'), 'an expression of the workflow this scenario does not know: ' + text);
    return text;
  }
  for (const part of (expression[1] as string).split(' || ')) {
    const resolved = operand(part, played, needs);
    if (resolved !== '') return resolved;
  }
  return '';
}

const outputsOf = (file: string) =>
  Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

/** `report-files.mjs <command>` in an admitted run whose reports hold `files`, as a job that kept them would. */
function reportFiles(command: string, files: Record<string, string>, env: NodeJS.ProcessEnv) {
  const scratch = mkdtempSync(join(tmpdir(), 'full-refused-'));
  try {
    mkdirSync(join(scratch, 'reports'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(scratch, 'reports', name), text);
    const output = join(scratch, 'output');
    writeFileSync(output, '');
    const script =
      'mkdir -p "$ARCHITECT_OS_RUN_DIR/reports"; cp "$EXAMPLE"/* "$ARCHITECT_OS_RUN_DIR/reports/"; ' +
      'node tools/test-gate/report-files.mjs ' +
      command;
    const proc = spawnSync(join(ROOT, 'aos'), ['--', 'bash', '-ec', script], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...env, EXAMPLE: join(scratch, 'reports'), GITHUB_OUTPUT: output },
    });
    return { status: proc.status ?? 1, outputs: outputsOf(output), stderr: proc.stderr };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** What every job of one pass shares: its repository, its clock, its commit and what the jobs before left. */
interface Context {
  readonly repo: ReturnType<typeof repository>;
  readonly now: Date;
  readonly head: string;
  readonly needs: Needs;
  readonly pass: Pass;
}
/** One job being played. */
interface JobRun {
  readonly context: Context;
  readonly name: string;
  readonly job: Job;
  readonly played: Played;
}
/** One step being played, with its key and its environment resolved. */
interface StepRun {
  readonly run: JobRun;
  readonly step: Step;
  readonly key: string;
  readonly env: NodeJS.ProcessEnv;
}

/** The jobs of the file, in its order, which must be the four of the refused path. */
export function jobsOf(text: string): Record<string, Job> {
  const jobs = (parse(text) as { jobs: Record<string, Job> }).jobs;
  assert.deepEqual(Object.keys(jobs), [
    'mutation-full-plan',
    'mutation-full-lane',
    'mutation-full',
    'maintain',
  ]);
  return jobs;
}

/** The pass `seconds` after the commit that last changed what decides its estimate. */
function contextOf(repo: Context['repo'], seconds: number): Context {
  const head = fixtureGit(repo.dir, ['rev-parse', 'HEAD']).trim();
  const decides = [FULL_THROUGHPUT, 'tools/test-gate/src/domain/full-pass.ts'];
  const changed = Number(
    fixtureGit(repo.dir, ['log', '-1', '--format=%ct', 'HEAD', '--', ...decides]).trim(),
  );
  const pass: Pass = { jobs: {}, intents: {}, watch: [], claim: {} };
  return { repo, now: new Date((changed + seconds) * 1000), head, needs: {}, pass };
}

function githubEnv(context: Context, job: string): NodeJS.ProcessEnv {
  return {
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: 'cdeust/architect-os',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main',
    GITHUB_RUN_ID: GITHUB['run_id'],
    GITHUB_RUN_ATTEMPT: GITHUB['run_attempt'],
    GITHUB_SHA: context.head,
    GITHUB_JOB: job,
  };
}

/** The scheduled pass of main, `seconds` after the commit that last changed what decides its estimate. */
export async function play(
  world: Parameters<typeof repository>[0],
  seconds: number,
  text = readFileSync(join(ROOT, WORKFLOW), 'utf8'),
): Promise<Pass> {
  const context = contextOf(repository(world), seconds);
  for (const [name, job] of Object.entries(jobsOf(text))) await playJob(context, name, job);
  const observation = context.needs['mutation-full']?.outputs['observation'] ?? '';
  const claim = observation === '' ? {} : (JSON.parse(observation) as Record<string, unknown>);
  return { ...context.pass, claim };
}

async function playJob(context: Context, name: string, job: Job): Promise<void> {
  // A job without `if:` runs on GitHub's implicit `success()`: every job it needs succeeded.
  const runs =
    job.if === undefined
      ? (done: Needs) => [job.needs ?? []].flat().every((need) => done[need]?.result === 'success')
      : JOB_IF[job.if];
  assert.ok(runs !== undefined, 'a condition of a job this scenario does not know: ' + job.if);
  if (!runs(context.needs)) {
    context.pass.jobs[name] = 'skipped';
    context.needs[name] = { result: 'skipped', outputs: {} };
    return;
  }
  // The lanes are a matrix of another workflow: a pass that starts them is not the refused pass this file plays.
  assert.ok(job.steps !== undefined, name + ' started: the pass was not refused');
  const run: JobRun = {
    context,
    name,
    job,
    played: { result: 'success', outcomes: {}, outputs: {}, lines: [] },
  };
  let failed = false;
  for (const step of job.steps) failed = (await playStep(run, step, failed)) || failed;
  run.played.result = failed ? 'failure' : 'success';
  context.pass.jobs[name] = run.played;
  const outputs = Object.entries(job.outputs ?? {}).map(([output, text]) => [
    output,
    value(text, run.played, context.needs),
  ]);
  context.needs[name] = { result: run.played.result, outputs: Object.fromEntries(outputs) };
}

/** Plays one step after what came before it in its job; whether it failed. */
async function playStep(run: JobRun, step: Step, failed: boolean): Promise<boolean> {
  const key = step.id ?? (step.name as string);
  const condition = STEP_IF[step.if ?? 'success()'];
  assert.ok(condition !== undefined, 'a condition of a step this scenario does not know: ' + step.if);
  if (!condition(failed, run.played)) {
    run.played.outcomes[key] = 'skipped';
    return false;
  }
  // The download of the lanes: a refused pass has none, and its judge stops on the refusal before it.
  assert.notEqual(
    key,
    'Fetch reports from the effective producer jobs',
    'the judge of a refused pass fetches lanes',
  );
  const env: NodeJS.ProcessEnv = { ...githubEnv(run.context, run.name), ...run.job.env };
  for (const [variable, text] of Object.entries(step.env ?? {}))
    env[variable] = value(text, run.played, run.context.needs);
  const status = await statusOf({ run, step, key, env });
  run.played.outcomes[key] = status === 0 ? 'success' : 'failure';
  return status !== 0;
}

/** Runs the line of a step as its runner would, or lists it when only a hosted runner plays it; its status. */
function statusOf(s: StepRun): number | Promise<number> {
  const line = s.step.run;
  if (s.step.uses !== undefined || PREPARES.has(line as string)) return prepared(s);
  if (line === HOSTED + 'lanes' || line === HOSTED + 'refused')
    return hostedCommand(s, line.slice(HOSTED.length));
  if (line === REPORT_FILES + 'announce') return announced(s);
  if (line === REPORT_FILES + 'publish') return published(s);
  if (s.key === 'admission') return admitted(s);
  if (s.key === 'hold') return held(s);
  assert.fail('a line of the workflow this scenario does not play: ' + line);
}

/** An action or a preparation: played by a hosted runner only. The upload names what it archived. */
function prepared({ run, key }: StepRun): number {
  if (key === 'runtime') run.played.outputs[key] = { context_sha: 'hosted' };
  if (key === 'archive')
    run.played.outputs[key] = { 'artifact-id': '115', 'artifact-digest': '3'.repeat(64) };
  return 0;
}

async function hostedCommand({ run, key, env }: StepRun, command: string): Promise<number> {
  const { repo, now } = run.context;
  const output = repo.path('reports/github-output-' + run.name);
  repo.write('reports/github-output-' + run.name, '');
  const out = { write: (line: string) => void run.played.lines.push(line) };
  const status = await runHostedGate([command], {
    root: repo.dir,
    out,
    workspace: repo.workspace(),
    env: { ...env, GITHUB_OUTPUT: output },
    now,
  });
  run.played.outputs[key] = outputsOf(output);
  return status;
}

/** The report `name` the job kept, if it kept it. */
function report(context: Context, name: string): Record<string, string> {
  return context.repo.exists('reports/' + name) ? { [name]: context.repo.read('reports/' + name) } : {};
}

function announced({ run, key, env }: StepRun): number {
  const files = {
    ...report(run.context, 'mutation-lanes.json'),
    ...report(run.context, 'mutation-full-refusal.json'),
  };
  const result = reportFiles('announce', files, env);
  run.played.outputs[key] = result.outputs;
  return result.status;
}

function published({ run, key, env }: StepRun): number {
  const files =
    run.name === 'maintain'
      ? run.context.pass.intents
      : {
          ...report(run.context, 'mutation-observation.json'),
          ...report(run.context, 'mutation-full-refusal.json'),
        };
  const result = reportFiles('publish', files, env);
  run.played.outputs[key] = result.outputs;
  return result.status;
}

/** The line of the judge that requires its producers, as the shell of a runner reads it. */
function admitted({ step, env }: StepRun): number {
  return (
    spawnSync('sh', ['-c', step.run as string], { env: { PATH: process.env['PATH'], ...env } }).status ?? 1
  );
}

/** Maintain, then the lines of the same script that keep at most one draft with the run. */
async function held(s: StepRun): Promise<number> {
  const script = (s.step.run as string).split('\n');
  assert.deepEqual([script[0], script[1], script.at(-2), script.at(-1)], [TREE_LOCK, WATCH, 'ADMITTED', '']);
  const directory = mkdtempSync(join(tmpdir(), 'full-refused-maintain-'));
  try {
    return await maintainIn(s, directory, script.slice(2, -2).join('\n'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function maintainIn(s: StepRun, directory: string, keep: string): Promise<number> {
  const { run, key, env } = s;
  const pass = run.context.pass;
  mkdirSync(join(directory, 'state'));
  mkdirSync(join(directory, 'reports'));
  const write = (line: string) => void pass.watch.push(line);
  let status = await runScheduledWatch({
    env: { ...env, ARCHITECT_OS_RUN_DIR: directory },
    argv: ['node', 'hosted.ts'],
    stdout: { write },
    stderr: { write },
    cwd: () => ROOT,
  });
  const output = join(directory, 'output');
  writeFileSync(output, '');
  const keepEnv = { PATH: process.env['PATH'], ARCHITECT_OS_RUN_DIR: directory, GITHUB_OUTPUT: output };
  if (status === 0)
    status = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', keep], { env: keepEnv }).status ?? 1;
  run.played.outputs[key] = outputsOf(output);
  for (const kept of readdirSync(join(directory, 'reports')))
    pass.intents[kept] = readFileSync(join(directory, 'reports', kept), 'utf8');
  return status;
}
