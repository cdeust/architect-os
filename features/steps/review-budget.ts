import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * scripts/ci_review_budget.py run as claude-review.yml runs it, with `gh` replaced by a table: each call is answered
 * by its endpoint (the first argument) with the body GitHub returns, through the script's own `--jq` filter run by
 * jq, as gh does; an endpoint the table does not hold fails the run. A run counts when its action step succeeded and its job log does not hold the line of the self-skip.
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
  '    if "--jq" not in args:',
  '        return body',
  '    jq = args[args.index("--jq") + 1]',
  '    return subprocess.run(["jq", "-c", jq], input=body, capture_output=True, text=True, check=True).stdout',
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
const REVIEWED = '2026-12-01T11:30:00.0000000Z Running Claude Code\n2026-12-01T11:36:00.0000000Z Done\n';
// The words of the line, written by the model into its output, not by the runner after a timestamp.
const QUOTED =
  '2026-12-01T11:30:00.0000000Z {"type":"assistant","text":"##[warning]Skipping action due to workflow validation: no"}\n';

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
  'three runs reviewed whose model wrote the words of the skip': answers([QUOTED, QUOTED, QUOTED]),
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
