import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * scripts/ci_review_budget.py run as the two reviews run it, with `gh` replaced by a table: each call is answered by
 * its endpoint (the first argument) with the body GitHub returns, through the script's own `--jq` filter run by jq, as
 * gh does; an endpoint the table does not hold fails the run. The run that counts is 99; the head it was asked for is
 * HEAD (journal §201: nothing but that commit is taken from the request).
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
  'print(json.dumps(module.budget(gh, "o/r", os.environ["REVIEW_FILE"], os.environ["HEAD"], 99)))',
].join('\n');

interface Ran {
  code: number | null;
  out: string;
  err: string;
}

const HEAD = 'a'.repeat(40);
const EARLIER = 'b'.repeat(40);
const CREATED = '2026-11-20T00:00:00Z';
/** What each review writes, as scripts/ci_review_runs.py holds it; features/descriptive/review-from-main.feature pins it. */
const NAMES: Record<string, { title: string; job: string; step: string }> = {
  'claude-review.yml': { title: 'PR Review', job: 'Claude review', step: 'PR Review' },
  'claude-security-review.yml': {
    title: 'Claude security review',
    job: 'Claude security review',
    step: 'Security review',
  },
};

/** An open pull request of this repository into main, as GitHub lists it for its head commit. */
const pull = (changed: Record<string, unknown> = {}, labels: string[] = []): Record<string, unknown> => ({
  number: 7,
  state: 'open',
  draft: false,
  created_at: CREATED,
  head: { sha: HEAD, ref: 'feature', repo: { full_name: 'o/r' } },
  base: { ref: 'main', repo: { full_name: 'o/r' } },
  user: { login: 'someone' },
  labels: labels.map((name) => ({ name })),
  ...changed,
});

type Run = Record<string, unknown>;

/**
 * The answers of GitHub for the pull requests given and `count` earlier runs of the review file, each a run of the
 * default branch's file bound to the branch `feature` by its title, changed as given, whose model step ended as given.
 */
function answers(
  file: string,
  pulls: Record<string, unknown>[],
  count = 0,
  changed: (run: Run, names: { title: string }) => Run = (run) => run,
  step = 'success',
): Record<string, string> {
  const names = NAMES[file]!;
  const runs = Array.from({ length: count }, (_, at) =>
    changed(
      {
        id: at + 1,
        status: 'completed',
        conclusion: 'success',
        run_attempt: 1,
        created_at: `2026-11-2${at + 1}T00:00:00Z`,
        event: 'workflow_run',
        path: `.github/workflows/${file}`,
        head_branch: 'main',
        head_sha: '9'.repeat(40),
        display_title: `${names.title} feature ${EARLIER}`,
      },
      names,
    ),
  );
  const jobs = { jobs: [{ id: 50, name: names.job, steps: [{ name: names.step, conclusion: step }] }] };
  return {
    [`repos/o/r/commits/${HEAD}/pulls?per_page=100`]: JSON.stringify(pulls),
    [`repos/o/r/actions/workflows/${file}/runs`]: JSON.stringify({ workflow_runs: runs }),
    ...Object.fromEntries(runs.map(({ id }) => [`repos/o/r/actions/runs/${id}/jobs`, JSON.stringify(jobs)])),
  };
}

const REVIEW = 'claude-review.yml';
const SECURITY = 'claude-security-review.yml';
const SITUATIONS: Record<string, [string, Record<string, string>]> = {
  'no run': [REVIEW, answers(REVIEW, [pull()])],
  'one run reviewed': [REVIEW, answers(REVIEW, [pull()], 1)],
  'three runs reviewed': [REVIEW, answers(REVIEW, [pull()], 3)],
  'three runs reviewed and the label claude-rereview': [
    REVIEW,
    answers(REVIEW, [pull({}, ['claude-rereview'])], 3),
  ],
  'four runs reviewed and the label claude-rereview': [
    REVIEW,
    answers(REVIEW, [pull({}, ['claude-rereview'])], 4),
  ],
  'three runs whose model step failed': [REVIEW, answers(REVIEW, [pull()], 3, (run) => run, 'failure')],
  'three runs that did not end in success': [
    REVIEW,
    answers(REVIEW, [pull()], 3, (run) => ({ ...run, conclusion: 'failure' })),
  ],
  'three runs reviewed of another head branch': [
    REVIEW,
    answers(REVIEW, [pull()], 3, (run, { title }) => ({
      ...run,
      display_title: `${title} other ${EARLIER}`,
    })),
  ],
  'three runs of the review file started by a pull request event': [
    REVIEW,
    answers(REVIEW, [pull()], 3, (run) => ({ ...run, event: 'pull_request' })),
  ],
  'three runs of the review file on another branch than main': [
    REVIEW,
    answers(REVIEW, [pull()], 3, (run) => ({ ...run, head_branch: 'feature' })),
  ],
  'three runs of another workflow file with the title of a review': [
    REVIEW,
    answers(REVIEW, [pull()], 3, (run) => ({ ...run, path: '.github/workflows/other.yml' })),
  ],
  'three runs whose title names no head': [
    REVIEW,
    answers(REVIEW, [pull()], 3, (run, { title }) => ({ ...run, display_title: `${title} feature` })),
  ],
  'three runs whose title is that of the other review': [
    REVIEW,
    answers(REVIEW, [pull()], 3, (run) => ({
      ...run,
      display_title: `Claude security review feature ${EARLIER}`,
    })),
  ],
  'its own run alone': [REVIEW, answers(REVIEW, [pull()], 1, (run) => ({ ...run, id: 99 }))],
  'no pull request with this head': [REVIEW, answers(REVIEW, [], 0)],
  'a pull request of a fork': [
    REVIEW,
    answers(REVIEW, [pull({ head: { sha: HEAD, ref: 'feature', repo: { full_name: 'fork/r' } } })]),
  ],
  'a draft': [REVIEW, answers(REVIEW, [pull({ draft: true })])],
  'a pull request of Dependabot': [REVIEW, answers(REVIEW, [pull({ user: { login: 'dependabot[bot]' } })])],
  'a closed pull request': [REVIEW, answers(REVIEW, [pull({ state: 'closed' })])],
  'a pull request into another branch': [
    REVIEW,
    answers(REVIEW, [pull({ base: { ref: 'release', repo: { full_name: 'o/r' } } })]),
  ],
  'a pull request whose head is another commit': [
    REVIEW,
    answers(REVIEW, [pull({ head: { sha: EARLIER, ref: 'feature', repo: { full_name: 'o/r' } } })]),
  ],
  'two open pull requests with this head': [REVIEW, answers(REVIEW, [pull(), pull({ number: 8 })])],
  'no security review yet': [SECURITY, answers(SECURITY, [pull()])],
  'one security review': [SECURITY, answers(SECURITY, [pull()], 1)],
  'one security review and the label claude-rereview': [
    SECURITY,
    answers(SECURITY, [pull({}, ['claude-rereview'])], 1),
  ],
  'three reviews of claude-review.yml and no security review': [
    SECURITY,
    answers(SECURITY, [pull()], 3, (run) => ({ ...run, display_title: `PR Review feature ${EARLIER}` })),
  ],
  'a security review asked for a draft': [SECURITY, answers(SECURITY, [pull({ draft: true })])],
};

When('the budget of the Claude review counts a pull request with {string}', function (situation: string) {
  const given = SITUATIONS[situation];
  assert.ok(given !== undefined, `no situation named "${situation}"`);
  const [file, table] = given;
  const run = spawnSync('python3', ['-c', DRIVER], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      SCRIPTS: join(ROOT, 'scripts'),
      ANSWERS: JSON.stringify(table),
      REVIEW_FILE: file,
      HEAD,
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  this.state['budget'] = { code: run.status, out: run.stdout, err: run.stderr };
});

interface Budget {
  pr: number | string;
  round: number;
  skip: string;
}

function budgetOf(world: Parameters<typeof stored>[0]): Budget {
  const ran = stored<Ran>(world, 'budget');
  assert.equal(ran.code, 0, ran.err);
  return JSON.parse(ran.out) as Budget;
}

Then('the budget gives round {int}, and skips the review: {string}', function (round: number, skip: string) {
  const result = budgetOf(this);
  assert.deepEqual([result.round, result.skip], [round, skip]);
});

Then('the budget names the pull request {string}', function (number: string) {
  assert.equal(String(budgetOf(this).pr), number);
});

Then('the budget gives the pull request, round 2, the cap and no skip, and nothing else', function () {
  assert.deepEqual(budgetOf(this), { pr: 7, round: 2, cap: 3, skip: 'false' });
});

/**
 * The first job of each review, to the letter but its condition and its name: it reads run metadata and the pull
 * request of the head commit, with no secret and no write scope, and takes of the request the head commit alone.
 */
Then(
  'the budget job of {string} takes the head commit of the event alone, with read permissions',
  function (file: string) {
    const doc = parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as {
      jobs: { budget: { permissions: unknown; steps: { env?: Record<string, string>; run?: string }[] } };
    };
    const { permissions, steps } = doc.jobs.budget;
    // GET .../commits/{sha}/pulls takes "Pull requests" in read; the runs and their jobs, "Actions" in read.
    assert.deepEqual(permissions, { contents: 'read', actions: 'read', 'pull-requests': 'read' });
    const count = steps.at(-1);
    assert.equal(count?.run, 'python3 -I scripts/ci_review_budget.py');
    assert.deepEqual(count?.env, {
      GH_TOKEN: '${{ github.token }}',
      GH_REPO: '${{ github.repository }}',
      REVIEW_FILE: file,
      HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
      RUN_ID: '${{ github.run_id }}',
    });
  },
);
