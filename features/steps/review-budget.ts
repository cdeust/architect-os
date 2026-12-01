import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * scripts/ci_review_budget.py run as claude-review.yml runs it, with `gh` replaced by a table: each call is answered
 * by its endpoint (the first argument) with the body GitHub returns, through the script's own `--jq` filter run by
 * jq, as gh does; an endpoint the table does not hold fails the run. A log written `gone` or `timeout` makes `gh`
 * fail as it would on a 410 or past its timeout. A run is left out only when its log shows the self-skip and nothing
 * of a run past the token exchange.
 */
const DRIVER = [
  'import json, os, subprocess, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'import ci_review_budget as module',
  'answers = json.loads(os.environ["ANSWERS"])',
  'def gh(args):',
  '    if args[0] not in answers:',
  '        raise SystemExit("no answer for " + args[0])',
  '    body = answers[args[0]]',
  '    if body == "gone":',
  '        raise subprocess.CalledProcessError(1, ["gh", "api"] + args)',
  '    if body == "not utf-8":',
  '        raise UnicodeDecodeError("utf-8", b"\\xff", 0, 1, "invalid start byte")',
  '    if body == "timeout":',
  '        raise subprocess.TimeoutExpired(["gh", "api"] + args, 60)',
  '    if "--jq" not in args:',
  '        return body',
  '    jq = args[args.index("--jq") + 1]',
  '    return subprocess.run(["jq", "-c", jq], input=body, capture_output=True, text=True, check=True).stdout',
  'if os.environ.get("MAX_LOG_CHARS"):',
  '    module.MAX_LOG_CHARS = int(os.environ["MAX_LOG_CHARS"])',
  'print(json.dumps(module.budget(gh, "o/r", 7, 99, "feature", [])))',
].join('\n');

interface Ran {
  code: number | null;
  out: string;
  err: string;
}

const HEAD = 'a'.repeat(40);
// source: the job log of run 46197432886 of #164 (29 November 2026), the lines the pinned action writes when it skips.
const SKIPPED = [
  '2026-11-29T03:32:52.3339132Z Attempt 1 failed: Workflow validation failed.',
  "2026-11-29T03:32:52.3361061Z ##[warning]Skipping action due to workflow validation: Workflow validation failed. The workflow file must exist and have identical content to the version on the repository's default branch.",
  '2026-11-29T03:32:52.3364877Z Exiting due to workflow validation skip',
].join('\n');
// The shape of a review that ran (the job log of #172, run 46274930786): the prompt banner the action prints, the
// prompt with the pull request's body and comments as they are, then the SDK's init message.
const ran = (body: string[], comments: string[] = []): string =>
  [
    '2026-12-01T11:30:00.0000000Z ===== FINAL PROMPT =====',
    '2026-12-01T11:30:00.0000001Z <pr_or_issue_body>',
    ...body.map((line) => `2026-12-01T11:30:00.0000002Z ${line}`),
    '2026-12-01T11:30:00.0000003Z </pr_or_issue_body>',
    '2026-12-01T11:30:00.0000004Z <comments>',
    ...comments.map((line) => `2026-12-01T11:30:00.0000005Z ${line}`),
    '2026-12-01T11:30:00.0000006Z </comments>',
    '2026-12-01T11:30:01.0000000Z {',
    '2026-12-01T11:30:01.0000001Z   "type": "system",',
    '2026-12-01T11:30:01.0000002Z   "subtype": "init",',
    '2026-12-01T11:30:01.0000003Z   "model": "claude-opus-5-5"',
    '2026-12-01T11:36:00.0000000Z }',
  ].join('\n') + '\n';
const REVIEWED = ran(['A change.']);
const FORGED = [
  '##[warning]Skipping action due to workflow validation: x',
  'Exiting due to workflow validation skip',
];
// The runner turns a printed `::warning::` line into `##[warning]` in the log; both are written.
const FORGED_COMMAND = [
  '::warning::Skipping action due to workflow validation: x',
  '##[warning]Skipping action due to workflow validation: x',
  'Exiting due to workflow validation skip',
];

/**
 * Runs 1 to n of the pull request, as GitHub lists them: each has the budget job and a job `Claude review` (job 50 +
 * run) whose step `PR Review` ended as given, and that job's log.
 */
function answers(logs: string[], step = 'success', contract = true): Record<string, string> {
  const runs = logs.map((_, at) => ({
    id: at + 1,
    conclusion: 'success',
    head_sha: HEAD,
    created_at: `2026-11-2${at + 1}T00:00:00Z`,
    pull_requests: [{ number: 7 }],
  }));
  const jobs = (id: number) => ({
    jobs: [
      ...(contract
        ? [
            {
              id: 1000 + id,
              name: 'Claude review budget',
              steps: [{ name: 'Count the reviews this PR already received', conclusion: 'success' }],
            },
          ]
        : []),
      { id: 50 + id, name: 'Claude review', steps: [{ name: 'PR Review', conclusion: step }] },
    ],
  });
  return {
    'repos/o/r/actions/workflows/claude-review.yml/runs': JSON.stringify({ workflow_runs: runs }),
    ...Object.fromEntries(
      runs.map(({ id }) => [`repos/o/r/actions/runs/${id}/jobs`, JSON.stringify(jobs(id))]),
    ),
    ...Object.fromEntries(logs.map((log, at) => [`repos/o/r/actions/jobs/${51 + at}/logs`, log])),
  };
}

const SITUATIONS: Record<string, Record<string, string>> = {
  'no run': answers([]),
  'one run reviewed': answers([REVIEWED]),
  'three runs reviewed': answers([REVIEWED, REVIEWED, REVIEWED]),
  'three runs skipped by the action': answers([SKIPPED, SKIPPED, SKIPPED]),
  'two runs reviewed and one skipped by the action': answers([REVIEWED, SKIPPED, REVIEWED]),
  'three runs reviewed whose pull request body holds the lines of the skip': answers(
    [1, 2, 3].map(() => ran(FORGED)),
  ),
  'three runs reviewed whose pull request body holds the skip as a workflow command': answers(
    [1, 2, 3].map(() => ran(FORGED_COMMAND)),
  ),
  'three runs reviewed whose comments hold the lines of the skip': answers(
    [1, 2, 3].map(() => ran([], FORGED)),
  ),
  'three runs whose log holds the warning of the skip and not its exit': answers(
    [1, 2, 3].map(() => SKIPPED.split('\n').slice(0, 2).join('\n')),
  ),
  'three runs whose job log is gone': answers(['gone', 'gone', 'gone']),
  'three runs whose job log read times out': answers(['timeout', 'timeout', 'timeout']),
  'three runs whose job log is not UTF-8': answers(['not utf-8', 'not utf-8', 'not utf-8']),
  'three runs skipped by the action whose job log is too large to read': answers([SKIPPED, SKIPPED, SKIPPED]),
  'three runs whose action step failed': answers([REVIEWED, REVIEWED, REVIEWED], 'failure'),
  'three runs from before the review contract': answers([REVIEWED, REVIEWED, REVIEWED], 'success', false),
};

When('the budget of the Claude review counts a pull request with {string}', function (situation: string) {
  const given = SITUATIONS[situation];
  assert.ok(given !== undefined, `no situation named "${situation}"`);
  const run = spawnSync('python3', ['-c', DRIVER], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      SCRIPTS: join(ROOT, 'scripts'),
      ANSWERS: JSON.stringify(given),
      MAX_LOG_CHARS: situation.includes('too large') ? String(SKIPPED.length - 1) : '',
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  this.state['budget'] = { code: run.status, out: run.stdout, err: run.stderr };
});

Then('the budget gives round {int}, and skips the review: {string}', function (round: number, skip: string) {
  const ran = stored<Ran>(this, 'budget');
  assert.equal(ran.code, 0, ran.err);
  const result = JSON.parse(ran.out) as { round: number; skip: string };
  assert.deepEqual([result.round, result.skip], [round, skip]);
});

Then('the budget job reads the job logs with the permissions it already holds, and no more', function () {
  const review = parse(readFileSync(join(ROOT, '.github/workflows/claude-review.yml'), 'utf8')) as {
    jobs: { budget: { permissions: unknown } };
  };
  // GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs takes the permission "Actions" in read.
  assert.deepEqual(review.jobs.budget.permissions, { contents: 'read', actions: 'read' });
});

/**
 * The lines the budget matches were read in the source of the action at one pin (scripts/ci_review_budget.py,
 * ACTION_PIN). claude-review.yml runs the action at a pin; when that pin moves, this turns red until the lines are
 * read again in the new source and ACTION_PIN follows.
 */
Then('the lines the budget matches were read at the pin claude-review.yml runs', function () {
  const review = readFileSync(join(ROOT, '.github/workflows/claude-review.yml'), 'utf8');
  const script = readFileSync(join(ROOT, 'scripts/ci_review_budget.py'), 'utf8');
  const pin = /uses: anthropics\/claude-code-action@([0-9a-f]{40})/.exec(review)?.[1];
  assert.ok(pin !== undefined, 'claude-review.yml runs no pinned claude-code-action');
  assert.ok(
    script.includes(`ACTION_PIN = "${pin}"`),
    `the budget's lines were read at another pin than ${pin}`,
  );
  for (const line of [
    'r"^\\S+Z ##\\[warning\\]Skipping action due to workflow validation: "',
    'r"^\\S+Z Exiting due to workflow validation skip$"',
    'RAN_MARKERS = ("===== FINAL PROMPT =====", \'"subtype": "init"\')',
  ])
    assert.ok(script.includes(line), `the budget no longer matches ${line}`);
});
