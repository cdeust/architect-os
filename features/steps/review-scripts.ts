import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * scripts/ci_review_retry.py, which runs again a review that failed on the rate limit, run as its workflow runs it,
 * with `gh` replaced by a table: each call is answered by its endpoint (the first argument), with the text `gh --jq`
 * would print, and recorded. An endpoint the table does not hold fails the run.
 */
interface Ran {
  code: number | null;
  out: string;
  err: string;
  calls: string[][];
}

const DRIVER = [
  'import json, os, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'module = __import__(os.environ["MODULE"])',
  'answers = json.loads(os.environ["ANSWERS"])',
  'calls = []',
  'def gh(args):',
  '    calls.append(args)',
  '    if args[0] not in answers:',
  '        raise SystemExit("no answer for " + args[0])',
  '    return answers[args[0]]',
  'try:',
  '    result = module.sweep(gh, "o/r")',
  'finally:',
  '    print(json.dumps(calls), file=sys.stderr)',
  'print(json.dumps(result))',
].join('\n');

function runScript(module: string, answers: Record<string, string>): Ran {
  const run = spawnSync('python3', ['-c', DRIVER], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      SCRIPTS: join(ROOT, 'scripts'),
      MODULE: module,
      ANSWERS: JSON.stringify(answers),
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  const lines = run.stderr.trim().split('\n');
  return {
    code: run.status,
    out: run.stdout,
    err: run.stderr,
    calls: JSON.parse(lines.at(-1) ?? '[]') as string[][],
  };
}

const lines = (rows: object[]): string => rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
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

/** A pull request open, ready, of this repository, whose head has one review run, 41, in the state given. */
function retryAnswers(
  run: object | null,
  notes: object[],
  wait: object | null,
  pull: object = {},
  others: object[] = [],
): Record<string, string> {
  return {
    'repos/o/r/pulls?state=open&per_page=100': lines([
      {
        number: 7,
        draft: false,
        created_at: '2026-11-20T00:00:00Z',
        head: HEAD,
        repo: 'o/r',
        author: 'someone',
        ...pull,
      },
    ]),
    'repos/o/r/actions/workflows/claude-review.yml/runs': lines([
      ...(run === null ? [] : [reviewRun(41, run)]),
      ...others,
    ]),
    'repos/o/r/actions/runs/41/jobs?per_page=100': lines([
      { id: 50, conclusion: 'success' },
      { id: 51, conclusion: 'failure' },
    ]),
    'repos/o/r/check-runs/51/annotations': lines(notes),
    [`repos/o/r/commits/${HEAD}/status`]: lines(wait === null ? [] : [wait]),
    'repos/o/r/actions/runs/41/rerun-failed-jobs': '',
    [`repos/o/r/statuses/${HEAD}`]: '',
  };
}

const LIMIT = { title: 'Claude review failure', message: 'RATE_LIMIT' };
const failed = (attempt: number) => ({ conclusion: 'failure', run_attempt: attempt });

const RETRY: Record<string, Record<string, string>> = {
  'its review failed on the rate limit at attempt 1': retryAnswers(failed(1), [LIMIT], null),
  'its review failed on the rate limit, and a pull request event ran a newer run of the review file':
    retryAnswers(failed(1), [LIMIT], null, {}, [
      reviewRun(42, { conclusion: 'success', run_attempt: 1, event: 'pull_request' }),
    ]),
  'its review failed on the rate limit, and a newer review of another head succeeded': retryAnswers(
    failed(1),
    [LIMIT],
    null,
    {},
    [
      reviewRun(42, {
        conclusion: 'success',
        run_attempt: 1,
        display_title: `PR Review feature ${'b'.repeat(40)}`,
      }),
    ],
  ),
  // Neither git nor JSON takes U+0085 for the end of a line; `splitlines` of Python does.
  'its review failed on the rate limit, and the branch of a newer review holds U+0085': retryAnswers(
    failed(1),
    [LIMIT],
    null,
    {},
    [reviewRun(42, { run_attempt: 1, display_title: `PR Review x\u0085y ${'b'.repeat(40)}` })],
  ),
  'its review failed on the rate limit at attempt 3': retryAnswers(failed(3), [LIMIT], {
    state: 'pending',
    description: 'rate limit: run again, attempt 3 of 4',
  }),
  'its review failed on the rate limit at attempt 4': retryAnswers(failed(4), [LIMIT], {
    state: 'pending',
    description: 'rate limit: run again, attempt 4 of 4',
  }),
  'its review failed on the rate limit at attempt 4, the wait already written': retryAnswers(
    failed(4),
    [LIMIT],
    {
      state: 'failure',
      description: 'rate limit: 4 attempts spent; push again or rerun',
    },
  ),
  'its review failed on an authentication error': retryAnswers(
    failed(1),
    [{ title: 'Claude review failure', message: 'AUTH' }],
    null,
  ),
  'its review failed with the category written by another step': retryAnswers(
    failed(1),
    [{ title: 'Another note', message: 'RATE_LIMIT' }],
    null,
  ),
  'its review is still running': retryAnswers(
    { status: 'in_progress', conclusion: null, run_attempt: 2 },
    [],
    null,
  ),
  'its review succeeded after a wait': retryAnswers({ conclusion: 'success', run_attempt: 2 }, [], {
    state: 'pending',
    description: 'rate limit: run again, attempt 2 of 4',
  }),
  'its review succeeded at once': retryAnswers({ conclusion: 'success', run_attempt: 1 }, [], null),
  'its head has no review run': retryAnswers(null, [], null),
  'it is a draft whose review failed on the rate limit': retryAnswers(failed(1), [LIMIT], null, {
    draft: true,
  }),
  'it comes from a fork and its review failed on the rate limit': retryAnswers(failed(1), [LIMIT], null, {
    repo: 'fork/r',
  }),
};

When('the retry of the Claude review sweeps a pull request where {string}', function (situation: string) {
  const answers = RETRY[situation];
  assert.ok(answers !== undefined, `no situation named "${situation}"`);
  this.state['script'] = runScript('ci_review_retry', answers);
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
            `repos/o/r/statuses/${HEAD} state=${wait.split(': ')[0]} context=Claude review wait description=${wait.split(': ').slice(1).join(': ')}`,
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
