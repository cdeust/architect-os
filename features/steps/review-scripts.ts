import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { withInput } from '@architect-os/sandbox/child-input';
import { conclusionWithoutAnswer } from '../support/session-answer.js';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * scripts/ci_review_retry.py, which runs again a review that failed on the rate limit, run as its workflow runs it,
 * with `gh` replaced by a table: each call is found by all its arguments but the program of `--jq`, answered with what
 * this program makes of the body that GitHub gives, by `jq` itself, and recorded. For a status, the fields written are
 * left out: the scenario reads them. A call the table does not hold fails the run.
 */
interface Ran {
  code: number | null;
  out: string;
  err: string;
  calls: string[][];
}

const DRIVER = [
  'import json, os, subprocess, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'module = __import__(os.environ["MODULE"])',
  'answers = json.load(sys.stdin)',
  'calls = []',
  'def gh(args):',
  '    calls.append(args)',
  '    written = args.index("-f") if "POST" in args and "-f" in args else len(args)',
  '    asked = [arg for before, arg in zip([""] + args, args[:written]) if "--jq" not in (before, arg)]',
  '    if " ".join(asked) not in answers:',
  '        raise SystemExit("no answer for " + " ".join(asked))',
  '    if "--jq" not in args:',
  '        return ""',
  '    program = ["jq", "-rc", args[args.index("--jq") + 1]]',
  '    body = json.dumps(answers[" ".join(asked)])',
  '    return subprocess.run(program, input=body, capture_output=True, text=True, check=True).stdout',
  'try:',
  '    result = module.sweep(gh, "o/r")',
  'finally:',
  '    print("calls " + json.dumps(calls), file=sys.stderr)',
  'print(json.dumps(result))',
].join('\n');

function runScript(module: string, answers: Record<string, unknown>): Ran {
  const run = withInput(JSON.stringify(answers), (stdin) =>
    spawnSync('python3', ['-c', DRIVER], {
      encoding: 'utf8',
      stdio: [stdin],
      env: {
        PATH: process.env['PATH'] ?? '',
        SCRIPTS: join(ROOT, 'scripts'),
        MODULE: module,
        PYTHONDONTWRITEBYTECODE: '1',
      },
    }),
  );
  // After it, an error of the script writes its own lines.
  const calls = /^calls (.*)$/m.exec(run.stderr)?.[1];
  return {
    code: run.status,
    out: run.stdout,
    err: run.stderr,
    calls: JSON.parse(calls ?? '[]') as string[][],
  };
}

const HEAD = 'a'.repeat(40);

/** A run of the default branch's review file, as scripts/ci_review_runs.py asks GitHub for it: its title names the head. */
const reviewRun = (id: number, changed: object = {}) => ({
  id,
  status: 'completed',
  created_at: '2026-11-21T00:00:00Z',
  event: 'workflow_run',
  path: '.github/workflows/claude-review.yml',
  head_branch: 'main',
  display_title: `PR Review feature ${HEAD}`,
  ...changed,
});

/** How a session ended, and what it left on its job: the step "Classify review failure" writes the category. */
const ENDS = {
  answered: { conclusion: 'success', notes: [] },
  limited: { conclusion: 'failure', notes: [{ title: 'Claude review failure', message: 'RATE_LIMIT' }] },
  refused: { conclusion: 'failure', notes: [{ title: 'Claude review failure', message: 'AUTH' }] },
  other: { conclusion: 'failure', notes: [{ title: 'Another note', message: 'RATE_LIMIT' }] },
  late: { conclusion: 'timed_out', notes: [] },
  lost: { conclusion: 'cancelled', notes: [] },
  never: { conclusion: 'skipped', notes: [] },
  /** Its model ran to the end and gave no answer: the program that keeps the answer says how the session ended. */
  silent: {
    get conclusion() {
      return conclusionWithoutAnswer('claude-review');
    },
    notes: [],
  },
} as const;
type End = keyof typeof ENDS;
/** The sessions that each attempt of a run started, by the number of their part; the first attempt starts them all. */
type Attempts = readonly Readonly<Record<number, End>>[];

/**
 * What GitHub says of the sessions of a run over its attempts. It copies a job that an attempt did not start again into
 * that attempt: another id, the start and the end that it had, and none of its annotations.
 * source: read of GitHub on 24 December 2026, `jobs?filter=all` and the annotations of the runs 51395503630 of
 * cdeust/architect-os (2 annotations on a failed job, 0 on its copy) and 51537229102 of cdeust/ai-architect-mcp-codebase.
 */
function sessionsOf(attempts: Attempts, name: (part: number, of: number) => string): Record<string, unknown> {
  const parts = Object.keys(attempts[0] ?? {}).map(Number);
  // The jobs of the run that are no session are listed with them.
  const jobs: object[] = ['Claude review budget', 'Claude review verdict'].map((job, at) => ({
    id: at + 1,
    name: job,
    run_attempt: 1,
    conclusion: 'success',
    started_at: '2026-11-21T00:00:00Z',
  }));
  const annotations: Record<string, object[]> = {};
  const started = new Map<number, { conclusion: string; started_at: string }>();
  attempts.forEach((ends, before) => {
    for (const part of parts) {
      const id = 1000 * (before + 1) + part;
      const end = ends[part];
      if (end !== undefined) {
        const { conclusion } = ENDS[end];
        started.set(part, { conclusion, started_at: `2026-11-21T0${String(before)}:00:00Z` });
      }
      jobs.push({ id, name: name(part, parts.length), run_attempt: before + 1, ...started.get(part) });
      if (end !== 'answered' && started.get(part)?.conclusion !== 'success')
        annotations[`repos/o/r/check-runs/${String(id)}/annotations?per_page=100 --paginate`] =
          end === undefined ? [] : [...ENDS[end].notes];
    }
  });
  return {
    [JOBS]: { jobs },
    ...annotations,
  };
}

const JOBS = 'repos/o/r/actions/runs/41/jobs?filter=all&per_page=100 --paginate';

interface Swept {
  /** What each attempt of the run 41 started; none when the head has no run. */
  attempts: Attempts;
  run?: object;
  wait?: readonly [state: string, description: string];
  pull?: object;
  others?: object[];
  name?: (part: number, of: number) => string;
}
const RUN = 'https://github.com/o/r/actions/runs/41';

/** A pull request open, ready, of this repository, whose head has one review run, 41, in the state given. */
function retryAnswers({ attempts, run, wait, pull, others, name }: Swept): Record<string, unknown> {
  const held = { conclusion: 'failure', run_attempt: attempts.length, ...run };
  const said = wait && { state: wait[0], description: wait[1], target_url: RUN };
  return {
    'repos/o/r/pulls?state=open&per_page=100 --paginate': [
      {
        number: 7,
        draft: false,
        created_at: '2026-11-20T00:00:00Z',
        head: { sha: HEAD, repo: { full_name: 'o/r' } },
        user: { login: 'someone' },
        ...pull,
      },
    ],
    [[
      'repos/o/r/actions/workflows/claude-review.yml/runs --method GET --paginate',
      '-f event=workflow_run -f branch=main -f created=>=2026-11-20T00:00:00Z -f per_page=100',
    ].join(' ')]: {
      workflow_runs: [...(attempts.length === 0 ? [] : [reviewRun(41, held)]), ...(others ?? [])],
    },
    ...sessionsOf(attempts, name ?? ((part, of) => `Claude review (${String(part)} of ${String(of)})`)),
    [`repos/o/r/commits/${HEAD}/status`]: {
      statuses: [
        { context: 'gate', state: 'failure', description: 'another status', target_url: RUN },
        ...(said === undefined ? [] : [{ context: 'Claude review wait', ...said }]),
      ],
    },
    'repos/o/r/actions/runs/41/rerun-failed-jobs --method POST': '',
    [`repos/o/r/statuses/${HEAD} --method POST`]: '',
  };
}

const again = (attempt: number) =>
  ['pending', `rate limit: run again, attempt ${String(attempt)} of 4`] as const;
const times = (count: number, end: End): Attempts => Array.from({ length: count }, () => ({ 1: end }));
const MIXED = [
  'failure',
  'rate limit on part 2 of 3; part 3 of 3 failed for another reason; push again or rerun',
] as const;
/** As many sessions as GitHub admits in a matrix, one part in two on the limit and the others on another failure. */
const MANY = Object.fromEntries(
  Array.from({ length: 256 }, (_, index) => [index + 1, index % 2 === 0 ? 'limited' : 'refused'] as const),
);

const RETRY: Record<string, Swept> = {
  'its review failed on the rate limit at attempt 1': { attempts: [{ 1: 'limited' }] },
  'its review failed on the rate limit, and a pull request event ran a newer run of the review file': {
    attempts: [{ 1: 'limited' }],
    others: [reviewRun(42, { conclusion: 'success', run_attempt: 1, event: 'pull_request' })],
  },
  'its review failed on the rate limit, and a newer review of another head succeeded': {
    attempts: [{ 1: 'limited' }],
    others: [
      reviewRun(42, {
        conclusion: 'success',
        run_attempt: 1,
        display_title: `PR Review feature ${'b'.repeat(40)}`,
      }),
    ],
  },
  // Neither git nor JSON takes U+0085 for the end of a line; `splitlines` of Python does.
  'its review failed on the rate limit, and the branch of a newer review holds U+0085': {
    attempts: [{ 1: 'limited' }],
    others: [reviewRun(42, { run_attempt: 1, display_title: `PR Review x\u0085y ${'b'.repeat(40)}` })],
  },
  'its review failed on the rate limit at attempt 3': { attempts: times(3, 'limited'), wait: again(3) },
  'its review failed on the rate limit at attempt 4': { attempts: times(4, 'limited'), wait: again(4) },
  'its review failed on the rate limit at attempt 4, the wait already written': {
    attempts: times(4, 'limited'),
    wait: ['failure', 'rate limit on part 1 of 1: 4 attempts spent; push again or rerun'],
  },
  'its review, from before the parts, failed on the rate limit at attempt 4': {
    attempts: times(4, 'limited'),
    name: () => 'Claude review',
  },
  'two of its three parts stopped on the rate limit': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'limited' }],
  },
  'two of its three parts stopped on the rate limit, and one of them again at each attempt': {
    attempts: [
      { 1: 'answered', 2: 'limited', 3: 'limited' },
      { 2: 'limited', 3: 'answered' },
      { 2: 'limited' },
    ],
    wait: again(3),
  },
  'two of its three parts are on the rate limit at attempt 4': {
    attempts: [
      { 1: 'answered', 2: 'limited', 3: 'limited' },
      ...Array.from({ length: 3 }, () => ({ 2: 'limited', 3: 'limited' }) as const),
    ],
    wait: again(4),
  },
  'one part stopped on the rate limit and another failed for good': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'refused' }],
  },
  'one part stopped on the rate limit and another failed for good, the wait already written': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'refused' }],
    wait: MIXED,
  },
  'one part stopped on the rate limit and another went over its time': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'late' }],
  },
  'one part stopped on the rate limit and another lost its machine': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'lost' }],
  },
  'one part stopped on the rate limit and another gave no answer': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'silent' }],
  },
  'one part stopped on the rate limit and another failed for good at attempt 4': {
    attempts: [
      { 1: 'answered', 2: 'limited', 3: 'limited' },
      { 2: 'limited', 3: 'limited' },
      { 2: 'limited', 3: 'limited' },
      { 2: 'limited', 3: 'refused' },
    ],
    wait: again(4),
  },
  'a person started again the part that had failed for good, and it answered': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'refused' }, { 3: 'answered' }],
    wait: MIXED,
  },
  'a person started again the part on the rate limit, and it answered': {
    attempts: [{ 1: 'answered', 2: 'limited', 3: 'refused' }, { 2: 'answered' }],
    wait: MIXED,
  },
  'a part that waited for the rate limit failed for good at attempt 2': {
    attempts: [{ 1: 'answered', 2: 'limited' }, { 2: 'refused' }],
    wait: again(2),
  },
  'a part that waited for the rate limit gave no answer at attempt 2': {
    attempts: [{ 1: 'answered', 2: 'limited' }, { 2: 'silent' }],
    // The job that publishes them succeeds: the run ends as its sessions did.
    run: {
      get conclusion() {
        return ENDS.silent.conclusion;
      },
    },
    wait: again(2),
  },
  'its parts answered after a wait, and what publishes them failed': {
    attempts: [{ 1: 'answered', 2: 'limited' }, { 2: 'answered' }],
    wait: again(2),
  },
  // GitHub gives a matrix that it skips one job, whose name it does not fill in: read on 24 December 2026, run
  // 51507930935 of cdeust/ai-architect-mcp-codebase.
  'a newer review of it, after a wait, failed before any session': {
    attempts: [{ 1: 'never' }],
    name: () => 'Claude review (${{ matrix.part }} of ${{ strategy.job-total }})',
    wait: again(2),
  },
  'its parts are 256, one in two on the rate limit and the others failed for good': { attempts: [MANY] },
  'its review failed on an authentication error': { attempts: [{ 1: 'refused' }] },
  'its review failed with the category written by another step': { attempts: [{ 1: 'other' }] },
  'its review is still running': {
    attempts: times(2, 'limited'),
    run: { status: 'in_progress', conclusion: null },
    wait: again(2),
  },
  'its review succeeded after a wait': {
    attempts: [{ 1: 'limited' }, { 1: 'answered' }],
    run: { conclusion: 'success' },
    wait: again(2),
  },
  'its review succeeded at once': { attempts: times(1, 'answered'), run: { conclusion: 'success' } },
  'its head has no review run': { attempts: [] },
  'it is a draft whose review failed on the rate limit': {
    attempts: [{ 1: 'limited' }],
    pull: { draft: true },
  },
  'it comes from a fork and its review failed on the rate limit': {
    attempts: [{ 1: 'limited' }],
    pull: { head: { sha: HEAD, repo: { full_name: 'fork/r' } } },
  },
};

When('the retry of the Claude review sweeps a pull request where {string}', function (situation: string) {
  const swept = RETRY[situation];
  assert.ok(swept !== undefined, `no situation named "${situation}"`);
  this.state['script'] = runScript('ci_review_retry', retryAnswers(swept));
});

When(
  'the retry of the Claude review sweeps a pull request where GitHub gives a session without its {string}',
  function (field: string) {
    const answers = retryAnswers({ attempts: [{ 1: 'limited' }] });
    const { jobs } = answers[JOBS] as { jobs: Record<string, unknown>[] };
    const session = jobs.find(({ name }) => name === 'Claude review (1 of 1)');
    assert.ok(session !== undefined && field in session, `a session has no field "${field}"`);
    delete session[field];
    this.state['script'] = runScript('ci_review_retry', answers);
  },
);
Then('the retry stops with the error {string}, having started and written nothing', function (error: string) {
  const ran = stored<Ran>(this, 'script');
  assert.equal(ran.code, 1);
  assert.ok(ran.err.includes(`RetryError: ${error}\n`), ran.err);
  assert.deepEqual(writes(ran), []);
});

const writes = (ran: Ran): string[][] =>
  ran.calls
    .filter((call) => call.includes('POST'))
    .map((call) => [call[0] ?? '', ...call.slice(call.indexOf('-f'))]);

Then(
  'the retry runs the review again: {string}, and writes the wait {string}',
  function (again: string, wait: string) {
    const ran = stored<Ran>(this, 'script');
    assert.equal(ran.code, 0, ran.err);
    const done = writes(ran);
    const reran = done.some(([endpoint]) => endpoint === 'repos/o/r/actions/runs/41/rerun-failed-jobs');
    assert.equal(reran ? 'yes' : 'no', again);
    const statuses = done
      .filter(([endpoint]) => endpoint === `repos/o/r/statuses/${HEAD}`)
      .map((call) => call.filter((arg) => arg !== '-f').join(' '));
    assert.deepEqual(
      statuses,
      wait === ''
        ? []
        : [
            `repos/o/r/statuses/${HEAD} state=${wait.split(': ')[0]} context=Claude review wait ` +
              `description=${wait.split(': ').slice(1).join(': ')} target_url=${RUN}`,
          ],
    );
  },
);

Then('the step names the retry reads are those claude-review.yml writes', function () {
  const review = parse(readFileSync(join(ROOT, '.github/workflows/claude-review.yml'), 'utf8')) as {
    jobs: { review: { name: string; steps: { name: string; run?: string }[] } };
  };
  const script = readFileSync(join(ROOT, 'scripts/ci_review_retry.py'), 'utf8');
  const job = review.jobs.review;
  // The name of the job comes from the one reader of the review runs, which the budget and the resolver share
  // (features/descriptive/review-from-main.feature pins its table against the workflows).
  assert.ok(
    script.includes('.jobs[] | select({runs_module.of_job(REVIEW_FILE)})'),
    'the retry reads another job',
  );
  assert.ok(
    readFileSync(join(ROOT, 'scripts/ci_review_runs.py'), 'utf8').includes(
      `"job": "${job.name.replace(/ \(\$\{\{ matrix\.part .*$/, '')}"`,
    ),
    'the reader of the review runs names another job',
  );
  const classify = job.steps.find((step) => step.name === 'Classify review failure')?.run ?? '';
  assert.ok(classify.includes('"rate_limit": "RATE_LIMIT"'), 'the review writes no category RATE_LIMIT');
  assert.ok(classify.includes('print(f"::notice title=Claude review failure::{category}")'));
  assert.ok(
    script.includes('FAILURE_TITLE = "Claude review failure"') &&
      script.includes('RATE_LIMIT = "RATE_LIMIT"'),
  );
});

/** The workflow of the retry: a schedule alone, from main, the permissions it names and no secret. */
function assertRetryWorkflow(text: string): void {
  const doc = parse(text) as {
    on: Record<string, unknown>;
    permissions: unknown;
    jobs: Record<
      string,
      { permissions?: unknown; steps: { run?: string; with?: Record<string, unknown> }[] }
    >;
  };
  assert.deepEqual(Object.keys(doc.on), ['schedule'], 'the retry runs on another event than its schedule');
  assert.deepEqual(doc.permissions, {}, 'the retry grants permissions at the level of the workflow');
  assert.deepEqual(Object.keys(doc.jobs), ['retry'], 'the retry has another job');
  assert.deepEqual(
    doc.jobs['retry']?.permissions,
    { contents: 'read', actions: 'write', checks: 'read', 'pull-requests': 'read', statuses: 'write' },
    'the retry has other permissions',
  );
  assert.ok(!text.includes('secrets.'), 'the retry uses a secret');
  const steps = doc.jobs['retry']?.steps ?? [];
  // A schedule runs from the default branch, whose last commit is the commit of the run (journal §201).
  assert.equal(
    steps[0]?.with?.['ref'],
    '${{ github.sha }}',
    'the retry runs a script that is not the one of the commit of its run',
  );
  assert.equal(steps.at(-1)?.run, 'python3 -I scripts/ci_review_retry.py', 'the retry runs another command');
}

Then('the retry workflow runs on its schedule alone, with the permissions it names', function () {
  assertRetryWorkflow(readFileSync(join(ROOT, '.github/workflows/claude-review-retry.yml'), 'utf8'));
});

const RETRY_BREAKS: Record<string, (yaml: string) => string> = {
  'triggered by a pull request too': (yaml) => yaml.replace('on:\n', 'on:\n  pull_request_target:\n'),
  'with a write permission on the contents': (yaml) =>
    yaml.replace('      contents: read\n', '      contents: write\n'),
  'with a secret': (yaml) => yaml.replace('${{ github.token }}', '${{ secrets.PAT }}'),
  'running the script of the pull request': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: refs/pull/7/head\n'),
  'running the script of a branch by its name': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: main\n'),
};

Then('a copy of the retry workflow {} is rejected', function (kind: string) {
  const breakIt = RETRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken retry named "${kind}"`);
  const committed = readFileSync(join(ROOT, '.github/workflows/claude-review-retry.yml'), 'utf8');
  const broken = breakIt(committed);
  assert.notEqual(broken, committed);
  assert.throws(() => assertRetryWorkflow(broken));
});
