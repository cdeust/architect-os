import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { fixtureGit, repository } from '../../tools/test-gate/features/steps/repository.js';
import { runHostedGate } from '../../tools/test-gate/src/infrastructure/hosted-gate.js';
import { FULL_THROUGHPUT } from '../../tools/test-gate/src/infrastructure/hosted-lots.js';
import { runScheduledWatch } from '../../tools/watch/src/main.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// A full pass refused by its estimate, played from the lines of .github/workflows/mutation-full.yml in the order of
// its jobs and steps (docs/design/journal/272.md): each `run:` is read from the file and run here, each `if:` and each
// expression is read from the file and resolved here on the outcomes the lines before it left. A line, a condition or
// an expression this file does not know fails the scenario: the workflow cannot change without it.
//
// What only a hosted runner plays is listed, not played: the admission of a job (tools/runtime/gate-job.sh, which
// every command passes through, and the lines that prepare it), the actions, and GitHub's own reading of the file.

const WORKFLOW = '.github/workflows/mutation-full.yml';
const GATE_JOB = 'sh tools/runtime/gate-job.sh -- ';
const HOSTED = GATE_JOB + 'node --import tsx tools/test-gate/src/hosted.ts ';
const REPORT_FILES = GATE_JOB + 'node tools/test-gate/report-files.mjs ';
const TREE_LOCK =
  GATE_JOB + "/usr/bin/python3 -I tools/test-gate/with-tree-lock.py exec bash -e -o pipefail <<'ADMITTED'";
const WATCH = 'node --import tsx tools/watch/src/hosted.ts';
const WEEK_S = 7 * 24 * 60 * 60;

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
interface Step {
  readonly id?: string;
  readonly name?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Record<string, string>;
}
interface Job {
  readonly if?: string;
  readonly needs?: string | readonly string[];
  readonly env?: Record<string, string>;
  readonly outputs?: Record<string, string>;
  readonly steps?: readonly Step[];
}
interface Played {
  result: Outcome;
  readonly outcomes: Record<string, Outcome>;
  readonly outputs: Record<string, Record<string, string>>;
  readonly lines: string[];
}
type Needs = Record<string, { result: Outcome; outputs: Record<string, string> }>;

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
    const proc = spawnSync(
      join(ROOT, 'aos'),
      [
        '--',
        'bash',
        '-ec',
        'mkdir -p "$ARCHITECT_OS_RUN_DIR/reports"; cp "$EXAMPLE"/* "$ARCHITECT_OS_RUN_DIR/reports/"; ' +
          'node tools/test-gate/report-files.mjs ' +
          command,
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, ...env, EXAMPLE: join(scratch, 'reports'), GITHUB_OUTPUT: output },
      },
    );
    return { status: proc.status ?? 1, outputs: outputsOf(output), stderr: proc.stderr };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

interface Pass {
  readonly jobs: Record<string, Played | 'skipped'>;
  readonly intents: Record<string, string>;
  readonly watch: string[];
  readonly claim: Record<string, unknown>;
}

/** The scheduled pass of main, `seconds` after the commit that last changed what decides its estimate. */
async function play(
  world: Parameters<typeof repository>[0],
  seconds: number,
  text = readFileSync(join(ROOT, WORKFLOW), 'utf8'),
): Promise<Pass> {
  const repo = repository(world);
  const jobs = (parse(text) as { jobs: Record<string, Job> }).jobs;
  assert.deepEqual(Object.keys(jobs), [
    'mutation-full-plan',
    'mutation-full-lane',
    'mutation-full',
    'maintain',
  ]);
  const head = fixtureGit(repo.dir, ['rev-parse', 'HEAD']).trim();
  const decides = [FULL_THROUGHPUT, 'tools/test-gate/src/domain/full-pass.ts'];
  const changed = Number(
    fixtureGit(repo.dir, ['log', '-1', '--format=%ct', 'HEAD', '--', ...decides]).trim(),
  );
  const now = new Date((changed + seconds) * 1000);
  const github = (job: string): NodeJS.ProcessEnv => ({
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: 'cdeust/architect-os',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main',
    GITHUB_RUN_ID: GITHUB['run_id'],
    GITHUB_RUN_ATTEMPT: GITHUB['run_attempt'],
    GITHUB_SHA: head,
    GITHUB_JOB: job,
  });
  const needs: Needs = {};
  const pass: Pass = { jobs: {}, intents: {}, watch: [], claim: {} };
  const report = (name: string) =>
    repo.exists('reports/' + name) ? { [name]: repo.read('reports/' + name) } : {};

  for (const [name, job] of Object.entries(jobs)) {
    // A job without `if:` runs on GitHub's implicit `success()`: every job it needs succeeded.
    const runs =
      job.if === undefined
        ? (done: Needs) => [job.needs ?? []].flat().every((need) => done[need]?.result === 'success')
        : JOB_IF[job.if];
    assert.ok(runs !== undefined, 'a condition of a job this scenario does not know: ' + job.if);
    if (!runs(needs)) {
      pass.jobs[name] = 'skipped';
      needs[name] = { result: 'skipped', outputs: {} };
      continue;
    }
    // The lanes are a matrix of another workflow: a pass that starts them is not the refused pass this file plays.
    assert.ok(job.steps !== undefined, name + ' started: the pass was not refused');
    const played: Played = { result: 'success', outcomes: {}, outputs: {}, lines: [] };
    const out = { write: (line: string) => void played.lines.push(line) };
    let failed = false;
    for (const step of job.steps) {
      const key = step.id ?? (step.name as string);
      const condition = STEP_IF[step.if ?? 'success()'];
      assert.ok(condition !== undefined, 'a condition of a step this scenario does not know: ' + step.if);
      if (!condition(failed, played)) {
        played.outcomes[key] = 'skipped';
        continue;
      }
      // The download of the lanes: a refused pass has none, and its judge stops on the refusal before it.
      assert.notEqual(
        key,
        'Fetch reports from the effective producer jobs',
        'the judge of a refused pass fetches lanes',
      );
      const env: NodeJS.ProcessEnv = { ...github(name), ...job.env };
      for (const [variable, text] of Object.entries(step.env ?? {}))
        env[variable] = value(text, played, needs);
      const output = repo.path('reports/github-output-' + name);
      let status = 0;
      if (step.uses !== undefined || PREPARES.has(step.run as string)) {
        // An action or a preparation: played by a hosted runner only. The upload names what it archived.
        if (key === 'runtime') played.outputs[key] = { context_sha: 'hosted' };
        if (key === 'archive')
          played.outputs[key] = { 'artifact-id': '115', 'artifact-digest': '3'.repeat(64) };
      } else if (step.run === HOSTED + 'lanes' || step.run === HOSTED + 'refused') {
        repo.write('reports/github-output-' + name, '');
        status = await runHostedGate(
          [step.run.slice(HOSTED.length)],
          repo.dir,
          out,
          repo.workspace(),
          { ...env, GITHUB_OUTPUT: output },
          now,
        );
        played.outputs[key] = outputsOf(output);
      } else if (step.run === REPORT_FILES + 'announce') {
        const announced = reportFiles(
          'announce',
          { ...report('mutation-lanes.json'), ...report('mutation-full-refusal.json') },
          env,
        );
        status = announced.status;
        played.outputs[key] = announced.outputs;
      } else if (step.run === REPORT_FILES + 'publish') {
        const files =
          name === 'maintain'
            ? pass.intents
            : { ...report('mutation-observation.json'), ...report('mutation-full-refusal.json') };
        const published = reportFiles('publish', files, env);
        status = published.status;
        played.outputs[key] = published.outputs;
      } else if (key === 'admission') {
        // The line of the judge that requires its producers, as the shell of a runner reads it.
        status =
          spawnSync('sh', ['-c', step.run as string], { env: { PATH: process.env['PATH'], ...env } })
            .status ?? 1;
      } else if (key === 'hold') {
        // Maintain, then the lines of the same script that keep at most one draft with the run.
        const script = (step.run as string).split('\n');
        assert.deepEqual(
          [script[0], script[1], script.at(-2), script.at(-1)],
          [TREE_LOCK, WATCH, 'ADMITTED', ''],
        );
        const run = mkdtempSync(join(tmpdir(), 'full-refused-maintain-'));
        try {
          mkdirSync(join(run, 'state'));
          mkdirSync(join(run, 'reports'));
          const write = (line: string) => void pass.watch.push(line);
          status = await runScheduledWatch({
            env: { ...env, ARCHITECT_OS_RUN_DIR: run },
            argv: ['node', 'hosted.ts'],
            stdout: { write },
            stderr: { write },
            cwd: () => ROOT,
          });
          writeFileSync(join(run, 'output'), '');
          if (status === 0)
            status =
              spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script.slice(2, -2).join('\n')], {
                env: {
                  PATH: process.env['PATH'],
                  ARCHITECT_OS_RUN_DIR: run,
                  GITHUB_OUTPUT: join(run, 'output'),
                },
              }).status ?? 1;
          played.outputs[key] = outputsOf(join(run, 'output'));
          for (const kept of readdirSync(join(run, 'reports')))
            pass.intents[kept] = readFileSync(join(run, 'reports', kept), 'utf8');
        } finally {
          rmSync(run, { recursive: true, force: true });
        }
      } else assert.fail('a line of the workflow this scenario does not play: ' + step.run);
      played.outcomes[key] = status === 0 ? 'success' : 'failure';
      failed ||= status !== 0;
    }
    played.result = failed ? 'failure' : 'success';
    pass.jobs[name] = played;
    needs[name] = {
      result: played.result,
      outputs: Object.fromEntries(
        Object.entries(job.outputs ?? {}).map(([output, text]) => [output, value(text, played, needs)]),
      ),
    };
  }
  const observation = needs['mutation-full']?.outputs['observation'] ?? '';
  return { ...pass, claim: observation === '' ? {} : (JSON.parse(observation) as Record<string, unknown>) };
}

Given('the gate repository holds the committed throughput of the full pass', function () {
  repository(this).write(FULL_THROUGHPUT, readFileSync(join(ROOT, FULL_THROUGHPUT), 'utf8'));
});

When(
  'the scheduled full pass of main is played from the lines of mutation-full.yml, then again a week later',
  async function () {
    this.state['refused passes'] = [await play(this, 0), await play(this, WEEK_S)];
  },
);

Given(
  'the gate repository file {string} holds {int} functions of one sum each',
  function (file: string, count: number) {
    // Two mutants a function, its body and its sum: enough of them and the lane of the file alone ends past the hour.
    const text = Array.from({ length: count }, (_, at) => `export const sum${at} = (a, b) => a + b;\n`).join(
      '',
    );
    repository(this).write(file, text);
  },
);

const job = (pass: Pass, name: string) => {
  const played = pass.jobs[name];
  assert.ok(played !== undefined && played !== 'skipped', name + ' did not run');
  return played;
};

// The reason is what the planner says of this fixture on the committed throughput; the arithmetic of an estimate is
// pinned term by term in tools/test-gate/features/full-pass.feature, and the record of the refusal is compared with
// the claim below.
Then(
  'each time its plan announces no lane, no lane starts, and its judge is red on the one step that names {string}',
  function (REASON: string) {
    judgedRed(stored<Pass[]>(this, 'refused passes'), REASON);
  },
);

function judgedRed(passes: readonly Pass[], REASON: string): void {
  {
    for (const pass of passes) {
      const plan = job(pass, 'mutation-full-plan');
      assert.equal(plan.result, 'success', 'the plan job is red');
      assert.deepEqual(
        plan.outputs['plan'],
        { lanes: '[]', refused: 'yes' },
        'the plan does not announce its refusal',
      );
      assert.deepEqual(
        plan.lines,
        [`${REASON} -> reports/mutation-full-refusal.json\n`],
        'the plan does not state it',
      );
      assert.equal(pass.jobs['mutation-full-lane'], 'skipped', 'lanes start behind a refused plan');
      const judge = job(pass, 'mutation-full');
      assert.equal(judge.result, 'failure', 'the judge of a refused pass is green');
      assert.deepEqual(
        Object.entries(judge.outcomes).filter(([, outcome]) => outcome !== 'success'),
        [
          ['refused', 'failure'],
          ['Fetch reports from the effective producer jobs', 'skipped'],
          ['replay', 'skipped'],
          ['compare', 'skipped'],
        ],
        'the judge is not red on the one step that names the refusal',
      );
      assert.deepEqual(
        judge.lines,
        [`${REASON} -> reports/mutation-full-refusal.json\n`, `porte de test hébergée : ${REASON}\n`],
        'the judge does not name the refusal',
      );
      assert.equal(job(pass, 'maintain').result, 'success', 'Maintain is red');
    }
  }
}

Then(
  'Maintain holds the one intent of the refusal the first time, {string}, and records it as held already the second',
  function (said: string) {
    heldOnce(stored<Pass[]>(this, 'refused passes'), said);
  },
);

function heldOnce(passes: readonly Pass[], said: string): void {
  {
    const [first, later] = passes as [Pass, Pass];
    assert.equal(first.claim['kind'], 'refused-by-estimate', 'the judge exports no claim of the refusal');
    assert.equal(first.claim['standing'], true, 'the refusal is not standing the first time');
    const bounds = first.claim['lowerBounds'] as string[];
    assert.equal(
      said,
      `Refused by its estimate: ${String(first.claim['lanes'])} lanes, ` +
        `${Math.ceil((first.claim['estimateMs'] as number) / 60_000)} minutes estimated, against a target under 60 minutes` +
        (bounds.length === 0 ? '.' : `, on the lower bounds ${bounds.join(', ')}.`),
    );
    assert.equal(bounds.length === 0, (first.claim['estimateMs'] as number) >= 3_600_000);
    assert.deepEqual(
      Object.keys(first.intents),
      ['mutation-full-refused.intent.md'],
      'Maintain holds no intent',
    );
    assert.deepEqual(job(first, 'maintain').outputs['hold'], { held: 'yes' });
    assert.equal(job(first, 'maintain').outcomes['exports'], 'success');
    const text = first.intents['mutation-full-refused.intent.md'] as string;
    assert.ok(text.startsWith('# Intent: Bring the full mutation pass under the hour\n'), text);
    assert.ok(text.includes(said), text);
    assert.equal(
      first.watch.at(-1),
      "queue mutation-full-refused held for the operator's triage: mutation-full-refused.intent.md\n",
    );

    assert.equal(later.claim['standing'], false);
    assert.deepEqual(later.intents, {});
    assert.deepEqual(job(later, 'maintain').outputs['hold'], {});
    assert.equal(job(later, 'maintain').outcomes['exports'], 'skipped');
    assert.equal(
      later.watch.at(-1),
      'finding mutation-full-refused held already, unchanged since the run that held it; no intent\n',
    );
  }
}

// The five copies of the refused path that each break one link of it, committed so that CI plays them (journal 272):
// each is played as the file is, and the play or one of its checks refuses it, by the first line of what it says.
type Doc = { jobs: Record<string, Job & { outputs: Record<string, string>; steps: Step[] }> };
const step = (doc: Doc, job: string, id: string) => {
  const found = doc.jobs[job]!.steps.find((candidate) => candidate.id === id);
  assert.ok(found !== undefined, `${job} has no step ${id}`);
  return found as Step & { env: Record<string, string>; run: string };
};
const REFUSED_BREAKS: Record<string, (doc: Doc) => void> = {
  'an export without the output of refused': (doc) =>
    (step(doc, 'mutation-full', 'exports').env['AOS_FULL_COMPARISON'] =
      '${{ steps.compare.outputs.mutation_observation_sha256 }}'),
  'a plan that hides its refusal': (doc) => delete doc.jobs['mutation-full-plan']!.outputs['refused'],
  'a judge without the step that names the refusal': (doc) => {
    doc.jobs['mutation-full']!.steps = doc.jobs['mutation-full']!.steps.filter(({ id }) => id !== 'refused');
  },
  'an admission that takes skipped lanes': (doc) =>
    (step(doc, 'mutation-full', 'admission').run =
      'test "$PLAN_RESULT" = success && { test "$LANES_RESULT" = success || test "$LANES_RESULT" = skipped; }'),
  'a Maintain without the result of refused': (doc) => {
    const maintain = doc.jobs['maintain']!.steps.find((candidate) => candidate.env?.['AOS_MUTATION_REFUSED']);
    assert.ok(maintain !== undefined, 'Maintain reads no result of refused');
    delete (maintain.env as Record<string, string>)['AOS_MUTATION_REFUSED'];
  },
};

When(
  'the scheduled full pass of main is played twice from a copy of mutation-full.yml with {}',
  async function (fault: string) {
    const edit = REFUSED_BREAKS[fault];
    assert.ok(edit !== undefined, 'no such fault: ' + fault);
    const original = readFileSync(join(ROOT, WORKFLOW), 'utf8');
    const doc = parse(original) as Doc;
    edit(doc);
    const broken = stringify(doc);
    assert.notEqual(broken, stringify(parse(original)));
    try {
      const passes = [await play(this, 0, broken), await play(this, WEEK_S, broken)];
      judgedRed(passes, 'passage complet refusé : 12 lot(s), 86 min estimées, au moins 60');
      heldOnce(
        passes,
        'Refused by its estimate: 12 lanes, 86 minutes estimated, against a target under 60 minutes.',
      );
      admissionRefusesSkippedLanes(broken);
      this.state['refusal of the copy'] = null;
    } catch (error) {
      this.state['refusal of the copy'] =
        error instanceof Error ? error.message.split('\n')[0] : String(error);
    }
  },
);

Then('the copy is refused, saying {string}', function (refusal: string) {
  assert.equal(this.state['refusal of the copy'], refusal);
});

Then(
  'the line of the judge that requires its producers refuses lanes skipped behind a plan that did not refuse the pass',
  function () {
    admissionRefusesSkippedLanes(readFileSync(join(ROOT, WORKFLOW), 'utf8'));
  },
);

function admissionRefusesSkippedLanes(text: string): void {
  {
    const jobs = (parse(text) as { jobs: Record<string, Job> }).jobs;
    const line = jobs['mutation-full']?.steps?.find(({ id }) => id === 'admission')?.run as string;
    const ends = (PLAN_RESULT: string, LANES_RESULT: string, PLAN_REFUSED: string) =>
      spawnSync('sh', ['-c', line], {
        env: { PATH: process.env['PATH'], PLAN_RESULT, LANES_RESULT, PLAN_REFUSED },
      }).status;
    assert.equal(ends('success', 'skipped', 'yes'), 0);
    assert.equal(ends('success', 'success', 'no'), 0);
    for (const [plan, lanes, refused] of [
      ['success', 'skipped', 'no'],
      ['success', 'skipped', ''],
      ['failure', 'skipped', 'yes'],
      ['success', 'failure', 'yes'],
      ['success', 'cancelled', 'yes'],
    ] as const)
      assert.notEqual(
        ends(plan, lanes, refused),
        0,
        'the admission takes ' + [plan, lanes, refused].join(' '),
      );
  }
}
