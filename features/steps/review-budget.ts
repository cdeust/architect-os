import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { conclusionWithoutAnswer } from '../support/session-answer.js';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * scripts/ci_review_budget.py run as the two reviews run it, with `gh` replaced by a table: each call is answered by
 * its endpoint (the first argument) with the body GitHub returns, through the script's own `--jq` filter run by jq, as
 * gh does; an endpoint the table does not hold fails the run, and so does a list of which only the first page is asked
 * for. The run that counts is 99; the branch and the head it was asked for are BRANCH and HEAD (journal §201: nothing
 * else is taken from the request).
 */
const DRIVER = [
  'import json, os, subprocess, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'import ci_review_budget as module',
  'answers = json.loads(os.environ["ANSWERS"])',
  'def gh(args):',
  '    if args[0] not in answers:',
  '        raise SystemExit("no answer for " + args[0])',
  '    if "--paginate" not in args:',
  '        raise SystemExit("only the first page of " + args[0])',
  '    body = answers[args[0]]',
  '    if "--jq" not in args:',
  '        return body',
  '    jq = args[args.index("--jq") + 1]',
  '    return subprocess.run(["jq", "-c", jq], input=body, capture_output=True, text=True, check=True).stdout',
  'asked = (os.environ["BRANCH"], os.environ["HEAD"])',
  'print(json.dumps(module.budget(gh, "o/r", os.environ["REVIEW_FILE"], asked, 99)))',
].join('\n');

interface Ran {
  code: number | null;
  out: string;
  err: string;
}

const HEAD = 'a'.repeat(40);
/** The branch that the event names, and one whose name means something else in an address. */
const BRANCH = 'feature';
const ODD_BRANCH = 'fix/a&state=closed#é+%41';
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

/** An open pull request of this repository into main, by its owner, as GitHub lists it for its branch. */
const pull = (changed: Record<string, unknown> = {}, labels: string[] = []): Record<string, unknown> => ({
  number: 7,
  state: 'open',
  draft: false,
  created_at: CREATED,
  head: { sha: HEAD, ref: 'feature', repo: { full_name: 'o/r' } },
  base: { ref: 'main', repo: { full_name: 'o/r' } },
  user: { login: 'someone' },
  author_association: 'OWNER',
  title: 'A change',
  body: '',
  labels: labels.map((name) => ({ name })),
  ...changed,
});

/** The delivery App as GitHub gives the author of its pull requests (#384, read on 22 December 2026). */
const APP = {
  user: { login: 'aos-livraison-cdeust[bot]', id: 366754102, type: 'Bot' },
  author_association: 'NONE',
};
const app = (changed: object) => pull({ ...APP, user: { ...APP.user, ...changed } });

type Run = Record<string, unknown>;
type Job = Record<string, unknown>;

/** The one job of a run: how it ended, and how the step of its model did. */
const session =
  (ended: string, model: string) =>
  ({ job, step }: { job: string; step: string }): Job[] => [
    { id: 50, name: job, run_attempt: 1, conclusion: ended, steps: [{ name: step, conclusion: model }] },
  ];

/**
 * The one job that GitHub gives for the sessions of a run that starts none: it does not fill in the name of a matrix it
 * skips. source: read on 24 December 2026, run 51507930935 of cdeust/ai-architect-mcp-codebase.
 */
const neverStarted = ({ job }: { job: string }): Job[] => [
  {
    id: 49,
    name: `${job} (\${{ matrix.part }} of \${{ strategy.job-total }})`,
    run_attempt: 1,
    conclusion: 'skipped',
    steps: [],
  },
];

/**
 * What GitHub lists for a branch: of the pull requests given, those whose head it is, whatever repository it is in. It
 * leaves out by itself those that are closed or go to another branch, and those of a fork, whose owner is another. They
 * are left in here, for the script reads each fact again on what it is given.
 */
const listed = (branch: string, pulls: Record<string, unknown>[]): Record<string, string> => ({
  [`repos/o/r/pulls?state=open&base=main&head=o:${encodeURIComponent(branch)}&per_page=100`]: JSON.stringify(
    pulls.filter(({ head }) => (head as { ref: string }).ref === branch),
  ),
});

/**
 * The answers of GitHub for the pull requests given and the earlier runs of the review file, one per head given, each
 * a run of the default branch's file bound by its title to the branch `feature` and to its head, changed as given,
 * whose jobs are those given (by default one job that succeeded, its model step too).
 */
function answers(
  file: string,
  pulls: Record<string, unknown>[],
  heads: string[] = [],
  changed: (run: Run, names: { title: string }) => Run = (run) => run,
  jobs: (names: { job: string; step: string }) => Job[] = session('success', 'success'),
): Record<string, string> {
  const names = NAMES[file]!;
  const runs = heads.map((head, at) =>
    changed(
      {
        id: at + 1,
        status: 'completed',
        conclusion: 'success',
        run_attempt: 1,
        created_at: `2026-11-2${(at % 9) + 1}T00:00:00Z`,
        event: 'workflow_run',
        path: `.github/workflows/${file}`,
        head_branch: 'main',
        head_sha: '9'.repeat(40),
        display_title: `${names.title} feature ${head}`,
      },
      names,
    ),
  );
  const body = JSON.stringify({ jobs: jobs(names) });
  return {
    ...listed(BRANCH, pulls),
    ...listed(ODD_BRANCH, pulls),
    [`repos/o/r/actions/workflows/${file}/runs`]: JSON.stringify({ workflow_runs: runs }),
    ...Object.fromEntries(
      runs.map(({ id }) => [`repos/o/r/actions/runs/${String(id)}/jobs?filter=all&per_page=100`, body]),
    ),
  };
}

const REVIEW = 'claude-review.yml';
const SECURITY = 'claude-security-review.yml';
/** Heads of earlier pushes of the same pull request, each reviewed once. */
const OLDER = (count: number): string[] =>
  Array.from({ length: count }, (_, at) => String(at + 1).repeat(40));
const failed = session('failure', 'failure');
/** The job of a run whose writer refused the input: the step of the model did not run (journal §232). */
const skipped = session('success', 'skipped');
/** Its model answered, and the hand-over of the answer or a clean-up step failed: GitHub calls the job a failure. */
const failedAfter = session('failure', 'success');
type Situation = [file: string, answers: Record<string, string>, branch?: string];
/** A review of this head whose model ran to its end, in a session that gave no answer. */
function withoutAnswer(file: typeof REVIEW | typeof SECURITY, head: string): Situation {
  const conclusion = conclusionWithoutAnswer(file === REVIEW ? 'claude-review' : 'claude-security-review');
  return [
    file,
    answers(file, [pull()], [head], (run) => ({ ...run, conclusion }), session(conclusion, 'success')),
  ];
}
const SITUATIONS: Record<string, Situation> = {
  // claude-review.yml: one model call per head commit, without a count of heads.
  'no run': [REVIEW, answers(REVIEW, [pull()])],
  'one review of this head': [REVIEW, answers(REVIEW, [pull()], [HEAD])],
  'two runs of this head that each reviewed it': [REVIEW, answers(REVIEW, [pull()], [HEAD, HEAD])],
  'four earlier heads reviewed and this head new': [REVIEW, answers(REVIEW, [pull()], OLDER(4))],
  'nine earlier heads reviewed and this head new': [REVIEW, answers(REVIEW, [pull()], OLDER(9))],
  'four earlier heads reviewed, then this head reviewed': [
    REVIEW,
    answers(REVIEW, [pull()], [...OLDER(4), HEAD]),
  ],
  'one review of this head and the label claude-rereview': [
    REVIEW,
    answers(REVIEW, [pull({}, ['claude-rereview'])], [HEAD]),
  ],
  'a run of this head whose input was refused, so no model ran': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => run, skipped),
  ],
  'a run of this head whose model step failed': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => run, failed),
  ],
  'a run of this head whose session failed after its model step succeeded': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, conclusion: 'failure' }), failedAfter),
  ],
  // Read when it is asked for: the program that keeps the answer says how the session ended.
  get 'a run of this head whose session ran its model and gave no answer'() {
    return withoutAnswer(REVIEW, HEAD);
  },
  'a run of this head whose input could not be written, so no session ran': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, conclusion: 'failure' }), neverStarted),
  ],
  'a run of this head whose input could not be written, then was, and was reviewed': [
    REVIEW,
    answers(
      REVIEW,
      [pull()],
      [HEAD],
      (run) => ({ ...run, run_attempt: 2 }),
      (names) => [
        ...neverStarted(names),
        ...session('success', 'success')({ ...names, job: `${names.job} (1 of 1)` }),
      ],
    ),
  ],
  'a run of this head that failed after its session succeeded': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, conclusion: 'failure' })),
  ],
  'a run of this head whose model step succeeded in its first attempt only': [
    REVIEW,
    answers(
      REVIEW,
      [pull()],
      [HEAD],
      (run) => ({ ...run, run_attempt: 2, conclusion: 'failure' }),
      (names) => [
        ...session('success', 'success')(names),
        ...failed(names).map((job) => ({ ...job, id: 51, run_attempt: 2 })),
      ],
    ),
  ],
  'its own run, which reviewed this head in an earlier attempt': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, id: 99, run_attempt: 2 })),
  ],
  'a review of this head bound to another head branch': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run, { title }) => ({
      ...run,
      display_title: `${title} other ${HEAD}`,
    })),
  ],
  // Neither git nor JSON takes U+0085 for the end of a line; `splitlines` of Python does.
  'a review of this head bound to a branch whose name holds U+0085': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run, { title }) => ({
      ...run,
      display_title: `${title} x\u0085y ${HEAD}`,
    })),
  ],
  'a run of another head whose branch name holds U+0085': [
    REVIEW,
    answers(REVIEW, [pull()], [EARLIER], (run, { title }) => ({
      ...run,
      display_title: `${title} x\u0085y ${EARLIER}`,
    })),
  ],
  'a run of this head started by a pull request event': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, event: 'pull_request' })),
  ],
  'a run of this head on another branch than main': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, head_branch: 'feature' })),
  ],
  'a run of another workflow file with the title of a review of this head': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, path: '.github/workflows/other.yml' })),
  ],
  'a run whose title names no head': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run, { title }) => ({ ...run, display_title: `${title} feature` })),
  ],
  'a security review of this head': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({
      ...run,
      display_title: `Claude security review feature ${HEAD}`,
    })),
  ],
  // claude-security-review.yml: one model call per pull request.
  'no security review yet': [SECURITY, answers(SECURITY, [pull()])],
  'one security review of an earlier head': [SECURITY, answers(SECURITY, [pull()], [EARLIER])],
  'one security review of an earlier head and the label claude-rereview': [
    SECURITY,
    answers(SECURITY, [pull({}, ['claude-rereview'])], [EARLIER]),
  ],
  'a security review whose input was refused, so no model ran': [
    SECURITY,
    answers(SECURITY, [pull()], [EARLIER], (run) => run, skipped),
  ],
  'a security review whose model step failed': [
    SECURITY,
    answers(SECURITY, [pull()], [EARLIER], (run) => run, failed),
  ],
  'a security review whose session failed after its model step': [
    SECURITY,
    answers(SECURITY, [pull()], [EARLIER], (run) => run, failedAfter),
  ],
  get 'a security review whose session ran its model and gave no answer'() {
    return withoutAnswer(SECURITY, EARLIER);
  },
  'a security review of another head branch': [
    SECURITY,
    answers(SECURITY, [pull()], [EARLIER], (run, { title }) => ({
      ...run,
      display_title: `${title} other ${EARLIER}`,
    })),
  ],
  'three reviews of claude-review.yml and no security review': [
    SECURITY,
    answers(SECURITY, [pull()], [EARLIER, EARLIER, EARLIER], (run) => ({
      ...run,
      display_title: `PR Review feature ${EARLIER}`,
    })),
  ],
  // Who the repository trusts to start a model call: the association GitHub computes, never a text of the request.
  'a pull request of its owner': [REVIEW, answers(REVIEW, [pull({ author_association: 'OWNER' })])],
  'a pull request of a member': [REVIEW, answers(REVIEW, [pull({ author_association: 'MEMBER' })])],
  'a pull request of a collaborator': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: 'COLLABORATOR' })]),
  ],
  'a trusted pull request and one of a stranger on the same head': [
    REVIEW,
    answers(REVIEW, [pull({ number: 8, author_association: 'NONE' }), pull()]),
  ],
  'a trusted pull request and another one of another branch on the same head': [
    REVIEW,
    answers(REVIEW, [
      pull({ number: 8, head: { sha: HEAD, ref: 'other', repo: { full_name: 'o/r' } } }),
      pull(),
    ]),
  ],
  'a pull request of a branch whose name means something else in an address': [
    REVIEW,
    answers(REVIEW, [pull({ head: { sha: HEAD, ref: ODD_BRANCH, repo: { full_name: 'o/r' } } })]),
    ODD_BRANCH,
  ],
  // The delivery App, to which GitHub gives no association (journal, §404): its login, its number and its type.
  'a pull request of the delivery App': [REVIEW, answers(REVIEW, [pull(APP)])],
  'a security review asked by the delivery App': [SECURITY, answers(SECURITY, [pull(APP)])],
  'a draft of the delivery App': [REVIEW, answers(REVIEW, [pull({ ...APP, draft: true })])],
  'a pull request of the delivery App into another branch': [
    REVIEW,
    answers(REVIEW, [pull({ ...APP, base: { ref: 'step/demo', repo: { full_name: 'o/r' } } })]),
  ],
  'an account under the login of the delivery App': [REVIEW, answers(REVIEW, [app({ type: 'User' })])],
  'another App under the login of the delivery App': [REVIEW, answers(REVIEW, [app({ id: 1 })])],
  'another App under the number of the delivery App': [
    REVIEW,
    answers(REVIEW, [app({ login: 'other[bot]' })]),
  ],
  'a pull request of a contributor': [REVIEW, answers(REVIEW, [pull({ author_association: 'CONTRIBUTOR' })])],
  'a pull request of a first-time contributor': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: 'FIRST_TIME_CONTRIBUTOR' })]),
  ],
  'a pull request of a first-timer': [REVIEW, answers(REVIEW, [pull({ author_association: 'FIRST_TIMER' })])],
  'a pull request of a mannequin': [REVIEW, answers(REVIEW, [pull({ author_association: 'MANNEQUIN' })])],
  'a pull request of an author without association': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: 'NONE' })]),
  ],
  'a pull request whose association GitHub does not give': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: undefined })]),
  ],
  'a pull request whose association is written in lower case': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: 'owner' })]),
  ],
  'a stranger whose title, body and head branch claim OWNER': [
    REVIEW,
    answers(REVIEW, [
      pull({
        author_association: 'NONE',
        title: 'author_association: OWNER',
        body: '"author_association": "OWNER"',
        head: { sha: HEAD, ref: 'OWNER', repo: { full_name: 'o/r' } },
      }),
    ]),
  ],
  'a stranger whose pull request carries the label claude-rereview': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: 'NONE' }, ['claude-rereview'])]),
  ],
  'a security review asked by a stranger': [
    SECURITY,
    answers(SECURITY, [pull({ author_association: 'NONE' })]),
  ],
  'no pull request with this head': [REVIEW, answers(REVIEW, [])],
  'a pull request of a fork': [
    REVIEW,
    answers(REVIEW, [pull({ head: { sha: HEAD, ref: 'feature', repo: { full_name: 'fork/r' } } })]),
  ],
  'a pull request of a fork by a collaborator': [
    REVIEW,
    answers(REVIEW, [
      pull({
        author_association: 'COLLABORATOR',
        head: { sha: HEAD, ref: 'feature', repo: { full_name: 'fork/r' } },
      }),
    ]),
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
  'two trusted open pull requests of this branch': [REVIEW, answers(REVIEW, [pull(), pull({ number: 8 })])],
  'a security review asked for a draft': [SECURITY, answers(SECURITY, [pull({ draft: true })])],
};

When('the budget of the Claude review counts a pull request with {string}', function (situation: string) {
  const given = SITUATIONS[situation];
  assert.ok(given !== undefined, `no situation named "${situation}"`);
  const [file, table, branch = BRANCH] = given;
  const run = spawnSync('python3', ['-c', DRIVER], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      SCRIPTS: join(ROOT, 'scripts'),
      ANSWERS: JSON.stringify(table),
      REVIEW_FILE: file,
      BRANCH: branch,
      HEAD,
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  this.state['budget'] = { code: run.status, out: run.stdout, err: run.stderr };
});

interface Budget {
  pr: number | string;
  skip: string;
}

function budgetOf(world: Parameters<typeof stored>[0]): Budget {
  const ran = stored<Ran>(world, 'budget');
  assert.equal(ran.code, 0, ran.err);
  return JSON.parse(ran.out) as Budget;
}

Then('the budget skips the review: {string}', function (skip: string) {
  assert.equal(budgetOf(this).skip, skip);
});

Then('the budget names the pull request {string}', function (number: string) {
  assert.equal(String(budgetOf(this).pr), number);
});

Then('the budget gives the pull request and no skip, and nothing else', function () {
  assert.deepEqual(budgetOf(this), { pr: 7, skip: 'false' });
});

/** The table of scripts/ci_review_runs.py: what one model call is spent on, and who may start one. */
Then(
  'the reader of the review runs spends one call per head on the review, one per pull request on the security review, and trusts the owner, members, collaborators and the delivery App alone',
  function () {
    const ran = spawnSync(
      'python3',
      [
        '-c',
        [
          'import json, os, sys',
          'sys.path.insert(0, os.environ["SCRIPTS"])',
          'import ci_review_runs as m',
          'print(json.dumps({"reviews": m.REVIEWS, "trusted": sorted(m.TRUSTED), "app": m.DELIVERY_APP}))',
        ].join('\n'),
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'] ?? '',
          SCRIPTS: join(ROOT, 'scripts'),
          PYTHONDONTWRITEBYTECODE: '1',
        },
      },
    );
    assert.equal(ran.status, 0, ran.stderr);
    const table = JSON.parse(ran.stdout) as {
      reviews: Record<string, Record<string, unknown>>;
      trusted: string[];
      app: unknown;
    };
    assert.deepEqual(table.trusted, ['COLLABORATOR', 'MEMBER', 'OWNER']);
    assert.deepEqual(table.app, APP.user);
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(table.reviews).map(([file, names]) => [file, Object.keys(names).sort()]),
      ),
      {
        'claude-review.yml': ['job', 'once', 'step', 'title'],
        'claude-security-review.yml': ['job', 'once', 'step', 'title'],
      },
      'the reader of the review runs holds a count or a label again',
    );
    assert.equal(table.reviews['claude-review.yml']!['once'], 'head');
    assert.equal(table.reviews['claude-security-review.yml']!['once'], 'pull');
  },
);

/** No file of the review path names the label that raised the cap (journal §232): it is removed at its cause. */
Then('no workflow, script or review file names the label claude-rereview', function () {
  const roots = ['.github', 'scripts'];
  const named: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && readFileSync(join(ROOT, path), 'utf8').includes('claude-rereview'))
        named.push(path);
    }
  };
  for (const root of roots) walk(root);
  assert.deepEqual(named, []);
});

/**
 * One review admission at a time per head branch of a repository, never cancelled: two requests of one head whose runs
 * would overlap are run one after the other, so the second finds the review of the first and calls no model. `queue: max`
 * keeps all that wait: without it GitHub keeps the last one alone, and cancels a review that no other replaces. The key
 * holds the repository of the head, which a fork cannot choose: a fork's branch of the same name waits in its own group
 * and cannot push a waiting review of this repository out of the queue (journal §232).
 */
function assertQueue(file: string, text: string): void {
  const head = 'github.event.workflow_run.head_';
  assert.deepEqual(
    (parse(text) as { concurrency: unknown }).concurrency,
    {
      group: `${file.replace('.yml', '')}-\${{ ${head}repository.full_name }}-\${{ ${head}branch }}`,
      queue: 'max',
      'cancel-in-progress': false,
    },
    file,
  );
}
const reviewText = (file: string): string => readFileSync(join(ROOT, '.github/workflows', file), 'utf8');
Then('the reviews of one head branch wait for each other, and none is cancelled', function () {
  for (const file of [REVIEW, SECURITY]) assertQueue(file, reviewText(file));
});
const QUEUE_BREAKS: Record<string, [from: string, to: string]> = {
  'cancels a review that waits': ['  queue: max\n', ''],
  'cancels the review that runs': ['  cancel-in-progress: false\n', '  cancel-in-progress: true\n'],
  'lets a fork wait in the group of a branch': [
    '-${{ github.event.workflow_run.head_repository.full_name }}-',
    '-',
  ],
};
Then('a copy of {word} that {} is refused', function (file: string, kind: string) {
  const change = QUEUE_BREAKS[kind];
  assert.ok(change !== undefined, `no copy named "${kind}"`);
  const text = reviewText(file);
  assert.ok(text.includes(change[0]), `${file} no longer has: ${change[0]}`);
  assert.throws(
    () =>
      assertQueue(
        file,
        text.replace(change[0], () => change[1]),
      ),
    assert.AssertionError,
  );
});

/**
 * main() of the budget, as the job runs it, with `gh` replaced: it fails with an exit code, or gives an answer of
 * another shape. Either way one named line, exit 1, nothing told to the job and no traceback.
 */
const FAILING_DRIVER = [
  'import os, subprocess, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'import ci_review_budget as module',
  'def gh(args):',
  '    if os.environ["HOW"] == "fails":',
  '        raise subprocess.CalledProcessError(4, ["gh", "api"] + args)',
  '    if os.environ["HOW"] == "times out":',
  '        raise subprocess.TimeoutExpired(["gh", "api"] + args, 60)',
  '    return "not json\\n"',
  'module.runs_module.gh_api = gh',
  'sys.exit(module.main())',
].join('\n');

When('the budget meets a gh that {string}', function (how: string) {
  const dir = mkdtempSync(join(tmpdir(), 'aos-review-budget-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'output'), '');
  const run = spawnSync('python3', ['-c', FAILING_DRIVER], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      SCRIPTS: join(ROOT, 'scripts'),
      HOW: how,
      REVIEW_FILE: REVIEW,
      GH_REPO: 'o/r',
      HEAD_BRANCH: BRANCH,
      HEAD_SHA: HEAD,
      RUN_ID: '99',
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, 'output'),
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  this.state['failed-budget'] = {
    code: run.status,
    out: run.stdout,
    err: run.stderr,
    output: readFileSync(join(dir, 'output'), 'utf8'),
  };
});

Then('the budget stops with the one line {string}, and no traceback', function (line: string) {
  const ran = stored<{ code: number | null; out: string; err: string; output: string }>(
    this,
    'failed-budget',
  );
  assert.equal(ran.code, 1, ran.err);
  assert.equal(ran.out, `::error title=Claude review budget::${line}\n`);
  assert.doesNotMatch(ran.err, /Traceback/, ran.err);
  assert.equal(ran.output, '', 'the job was told something');
});

/**
 * The first job of each review, to the letter but its condition and its name: it reads run metadata and the pull
 * request of the head branch, with no secret and no write scope, and takes of the request its branch and its commit alone.
 */
Then(
  'the budget job of {string} takes the branch and the commit of the event alone, with read permissions',
  function (file: string) {
    const doc = parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as {
      jobs: { budget: { permissions: unknown; steps: { env?: Record<string, string>; run?: string }[] } };
    };
    const { permissions, steps } = doc.jobs.budget;
    // GET .../pulls takes "Pull requests" in read; the runs and their jobs, "Actions" in read.
    assert.deepEqual(permissions, { contents: 'read', actions: 'read', 'pull-requests': 'read' });
    const count = steps.at(-1);
    assert.equal(count?.run, 'python3 -I scripts/ci_review_budget.py');
    assert.deepEqual(count?.env, {
      GH_TOKEN: '${{ github.token }}',
      GH_REPO: '${{ github.repository }}',
      REVIEW_FILE: file,
      HEAD_BRANCH: '${{ github.event.workflow_run.head_branch }}',
      HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
      RUN_ID: '${{ github.run_id }}',
    });
  },
);
