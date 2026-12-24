import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * scripts/ci_review_budget.py run as the two reviews run it, with `gh` replaced by a table: each call is answered by
 * its endpoint (the first argument) with the body GitHub returns, through the script's own `--jq` filter run by jq, as
 * gh does; an endpoint the table does not hold fails the run. The pull requests are filtered as GitHub filters them, by
 * their state and by `head`, unless the situation says that it did not. The run that counts is 99; the branch and the
 * head it was asked for are those of the request (journal §445).
 */
const DRIVER = [
  'import json, os, subprocess, sys, urllib.parse',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'import ci_review_budget as module',
  'answers = json.loads(os.environ["ANSWERS"])',
  'def pulls(address):',
  '    path, _, query = address.partition("?")',
  '    assert path == "repos/o/r/pulls", address',
  '    asked = urllib.parse.parse_qs(query, strict_parsing=True)',
  '    assert set(asked) == {"state", "head", "per_page"} and asked["per_page"] == ["100"], address',
  '    owner, _, branch = asked["head"][0].partition(":")',
  '    assert asked["state"] == ["open"] and owner == "o" and branch == os.environ["BRANCH"], address',
  '    listed = json.loads(os.environ["PULLS"])',
  '    if "UNFILTERED" in os.environ:',
  '        return listed',
  '    of = lambda pull: (pull["state"], pull["head"]["repo"]["full_name"].partition("/")[0], pull["head"]["ref"])',
  '    return [pull for pull in listed if of(pull) == ("open", owner, branch)]',
  'def gh(args):',
  '    if args[0].startswith("repos/o/r/pulls"):',
  '        answers[args[0]] = json.dumps(pulls(args[0]))',
  '    if args[0] not in answers:',
  '        raise SystemExit("no answer for " + args[0])',
  '    body = answers[args[0]]',
  '    if "--jq" not in args:',
  '        return body',
  '    jq = args[args.index("--jq") + 1]',
  '    return subprocess.run(["jq", "-c", jq], input=body, capture_output=True, text=True, check=True).stdout',
  'asked = [os.environ[name] for name in ("REVIEW_FILE", "BRANCH", "HEAD")]',
  'print(json.dumps(module.budget(gh, "o/r", *asked, 99)))',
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

/** An open pull request of this repository into main, by its owner, as GitHub lists it. */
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

/** The head of a pull request: its commit, its branch and the repository that holds it. */
const from = (ref: string, sha = HEAD, repository = 'o/r') => ({
  head: { sha, ref, repo: { full_name: repository } },
});

interface Given {
  pulls: Record<string, unknown>[];
  table: Record<string, string>;
  branch?: string;
  /** GitHub lists every pull request, whatever the request asked for. */
  unfiltered?: true;
}

/**
 * The answers of GitHub for the pull requests given and the earlier runs of the review file, one per head given, each
 * a run of the default branch's file bound by its title to the branch `feature` and to its head, changed as given,
 * whose jobs are those given (by default one job whose model step succeeded).
 */
function answers(
  file: string,
  pulls: Record<string, unknown>[],
  heads: string[] = [],
  changed: (run: Run, names: { title: string }) => Run = (run) => run,
  jobs: (names: { job: string; step: string }) => Job[] = ({ job, step }) => [
    { id: 50, name: job, run_attempt: 1, steps: [{ name: step, conclusion: 'success' }] },
  ],
): Given {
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
        head_repository: { full_name: 'o/r' },
        display_title: `${names.title} feature ${head}`,
      },
      names,
    ),
  );
  const body = JSON.stringify({ jobs: jobs(names) });
  const filed = file === 'claude-review.yml' ? `claude-review-of-${HEAD}` : 'claude-security-review-of-7';
  const table = {
    [`repos/o/r/actions/artifacts?name=${filed}&per_page=100`]: JSON.stringify({
      artifacts: runs.map(({ id }) => ({ workflow_run: { id } })),
    }),
    ...Object.fromEntries(
      runs.flatMap((run) => [
        [`repos/o/r/actions/runs/${String(run['id'])}`, JSON.stringify(run)],
        [`repos/o/r/actions/runs/${String(run['id'])}/jobs?filter=all&per_page=100`, body],
      ]),
    ),
  };
  return { pulls, table };
}

const REVIEW = 'claude-review.yml';
const SECURITY = 'claude-security-review.yml';
/** Heads of earlier pushes of the same pull request, each reviewed once. */
const OLDER = (count: number): string[] =>
  Array.from({ length: count }, (_, at) => String(at + 1).repeat(40));
const failed = ({ job, step }: { job: string; step: string }): Job[] => [
  { id: 50, name: job, run_attempt: 1, steps: [{ name: step, conclusion: 'failure' }] },
];
/** The job of a run whose writer refused the input: the step of the model did not run (journal §232). */
const skipped = ({ job, step }: { job: string; step: string }): Job[] => [
  { id: 50, name: job, run_attempt: 1, steps: [{ name: step, conclusion: 'skipped' }] },
];
const SITUATIONS: Record<string, [string, Given]> = {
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
  'a run of this head that failed after its model step succeeded': [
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
      ({ job, step }) => [
        { id: 50, name: job, run_attempt: 1, steps: [{ name: step, conclusion: 'success' }] },
        { id: 51, name: job, run_attempt: 2, steps: [{ name: step, conclusion: 'failure' }] },
      ],
    ),
  ],
  'its own run, which reviewed this head in an earlier attempt': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, id: 99, run_attempt: 2 })),
  ],
  'its own run, which was filed in an earlier attempt and reviewed nothing': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run) => ({ ...run, id: 99, run_attempt: 2 }), failed),
  ],
  'a review of this head bound to another head branch': [
    REVIEW,
    answers(REVIEW, [pull()], [HEAD], (run, { title }) => ({
      ...run,
      display_title: `${title} other ${HEAD}`,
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
    answers(REVIEW, [pull({ number: 8, author_association: 'NONE', ...from('theirs') }), pull()]),
  ],
  'a trusted pull request and another one on the same head': [
    REVIEW,
    answers(REVIEW, [pull({ number: 8, ...from('second') }), pull()]),
  ],
  'a trusted pull request and one of the same branch into another branch': [
    REVIEW,
    answers(REVIEW, [pull({ number: 8, base: { ref: 'release', repo: { full_name: 'o/r' } } }), pull()]),
  ],
  'a trusted pull request from a branch with a name of any characters': [
    REVIEW,
    {
      ...answers(REVIEW, [pull(from('fix/\u00e9t\u00e9&a=b#1+2%25\u2028'))]),
      branch: 'fix/\u00e9t\u00e9&a=b#1+2%25\u2028',
    },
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
    {
      ...answers(REVIEW, [
        pull({
          author_association: 'NONE',
          title: 'author_association: OWNER',
          body: '"author_association": "OWNER"',
          ...from('OWNER'),
        }),
      ]),
      branch: 'OWNER',
    },
  ],
  'a stranger whose pull request carries the label claude-rereview': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: 'NONE' }, ['claude-rereview'])]),
  ],
  'a security review asked by a stranger': [
    SECURITY,
    answers(SECURITY, [pull({ author_association: 'NONE' })]),
  ],
  'no pull request from this branch': [REVIEW, answers(REVIEW, [])],
  'a pull request of a fork': [REVIEW, answers(REVIEW, [pull(from('feature', HEAD, 'fork/r'))])],
  'a pull request of a fork by a collaborator': [
    REVIEW,
    answers(REVIEW, [pull({ author_association: 'COLLABORATOR', ...from('feature', HEAD, 'fork/r') })]),
  ],
  'a pull request from another repository of the same owner': [
    REVIEW,
    answers(REVIEW, [pull(from('feature', HEAD, 'o/other'))]),
  ],
  'a pull request into another repository': [
    REVIEW,
    answers(REVIEW, [pull({ base: { ref: 'main', repo: { full_name: 'o/other' } } })]),
  ],
  'a pull request from another branch on the same head': [REVIEW, answers(REVIEW, [pull(from('second'))])],
  'a pull request from another branch that GitHub lists all the same': [
    REVIEW,
    { ...answers(REVIEW, [pull(from('second'))]), unfiltered: true },
  ],
  'a closed pull request that GitHub lists all the same': [
    REVIEW,
    { ...answers(REVIEW, [pull({ state: 'closed' })]), unfiltered: true },
  ],
  'a draft': [REVIEW, answers(REVIEW, [pull({ draft: true })])],
  'a pull request of Dependabot': [REVIEW, answers(REVIEW, [pull({ user: { login: 'dependabot[bot]' } })])],
  'a closed pull request': [REVIEW, answers(REVIEW, [pull({ state: 'closed' })])],
  'a pull request into another branch': [
    REVIEW,
    answers(REVIEW, [pull({ base: { ref: 'release', repo: { full_name: 'o/r' } } })]),
  ],
  'a pull request whose head is another commit': [REVIEW, answers(REVIEW, [pull(from('feature', EARLIER))])],
  'a security review asked for a draft': [SECURITY, answers(SECURITY, [pull({ draft: true })])],
};

When('the budget of the Claude review counts a pull request with {string}', function (situation: string) {
  const given = SITUATIONS[situation];
  assert.ok(given !== undefined, `no situation named "${situation}"`);
  const [file, { pulls, table, branch = 'feature', unfiltered }] = given;
  const run = spawnSync('python3', ['-c', DRIVER], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      SCRIPTS: join(ROOT, 'scripts'),
      ANSWERS: JSON.stringify(table),
      PULLS: JSON.stringify(pulls),
      ...(unfiltered ? { UNFILTERED: 'yes' } : {}),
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

Then(
  /^the budget gives the pull request, (skip|no skip), (the head|the pull request|nothing) to file its run under, and nothing else$/,
  function (skip: string, under: string) {
    const names: Record<string, string> = {
      'the head': `claude-review-of-${HEAD}`,
      'the pull request': 'claude-security-review-of-7',
      nothing: '',
    };
    assert.deepEqual(budgetOf(this), { pr: 7, skip: String(skip === 'skip'), filed: names[under] });
  },
);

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
 * would overlap are run one after the other, so the second finds the review of the first and calls no model. The key
 * holds the repository of the head, which a fork cannot choose: a fork's branch of the same name waits in its own group
 * and cannot push a waiting review of this repository out of the queue (journal §232).
 */
Then('the reviews of one head branch wait for each other, and none is cancelled', function () {
  for (const [file, group] of [
    [
      REVIEW,
      'claude-review-${{ github.event.workflow_run.head_repository.full_name }}-${{ github.event.workflow_run.head_branch }}',
    ],
    [
      SECURITY,
      'claude-security-review-${{ github.event.workflow_run.head_repository.full_name }}-${{ github.event.workflow_run.head_branch }}',
    ],
  ] as const) {
    const doc = parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as {
      concurrency: unknown;
    };
    assert.deepEqual(doc.concurrency, { group, 'cancel-in-progress': false }, file);
  }
});

/**
 * main() of the budget, as the job runs it, beside a `gh` that fails, says nothing for longer than a call may take, or
 * gives an answer of another shape. Either way one named line, exit 1, nothing told to the job and no traceback.
 */
const FAILING_DRIVER = [
  'import os, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'import ci_review_budget as module',
  'if "SECONDS" in os.environ:',
  '    module.runs_module.GH_TIMEOUT_SECONDS = float(os.environ["SECONDS"])',
  'sys.exit(module.main())',
].join('\n');
const REFUSES = 'echo "gh: Not Found (HTTP 404)" >&2; exit 4';
const FAILURES: Record<string, { gh: string; seconds?: string; event?: Record<string, string> }> = {
  refuses: { gh: REFUSES },
  'would refuse, for an event that names no branch': { gh: REFUSES, event: { HEAD_BRANCH: '' } },
  'would refuse, for an event that names no commit': { gh: REFUSES, event: { HEAD_SHA: 'main' } },
  'gets no answer': { gh: 'echo "gh: Bad Gateway (HTTP 502)" >&2; exit 4' },
  'is past the limit of the hour': { gh: 'echo "gh: API rate limit exceeded (HTTP 403)" >&2; exit 4' },
  'times out': { gh: 'exec sleep 60', seconds: '0.2' },
  'lists no pull request': { gh: ':' },
  'gives an answer of another shape': { gh: 'echo "not json"' },
};

When('the budget meets a gh that {string}', function (how: string) {
  const dir = mkdtempSync(join(tmpdir(), 'aos-review-budget-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'output'), '');
  const failure = FAILURES[how];
  assert.ok(failure !== undefined, how);
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ "$1" = api ] || exit 9\n${failure.gh}\n`);
  chmodSync(join(dir, 'gh'), 0o755);
  const run = spawnSync('python3', ['-c', FAILING_DRIVER], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env['PATH'] ?? ''}`,
      SCRIPTS: join(ROOT, 'scripts'),
      ...(failure.seconds === undefined ? {} : { SECONDS: failure.seconds }),
      HEAD_BRANCH: 'feature',
      REVIEW_FILE: REVIEW,
      GH_REPO: 'o/r',
      HEAD_SHA: HEAD,
      RUN_ID: '99',
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, 'output'),
      PYTHONDONTWRITEBYTECODE: '1',
      ...failure.event,
    },
  });
  this.state['failed-budget'] = {
    code: run.status,
    out: run.stdout,
    err: run.stderr,
    output: readFileSync(join(dir, 'output'), 'utf8'),
  };
});

Then('the budget says {string}, and that nothing is to be reviewed', function (line: string) {
  assert.deepEqual(this.state['failed-budget'], {
    code: 0,
    out: `::notice title=Claude review not run::${line}\n`,
    err: '',
    output: 'pr=\nskip=true\nfiled=\n',
  });
});
Then(
  'the budget stops with the line {string}, {string}, and no traceback',
  function (line: string, then: string) {
    const ran = stored<{ code: number | null; out: string; err: string; output: string }>(
      this,
      'failed-budget',
    );
    assert.equal(ran.code, 1, ran.err);
    const again = then === 'and starts again' ? '::notice title=No answer::GITHUB\n' : '';
    assert.ok(again !== '' || then === 'and nothing else', then);
    assert.equal(ran.out, `::error title=Claude review budget::${line}\n${again}`);
    assert.doesNotMatch(ran.err, /Traceback/, ran.err);
    assert.equal(ran.output, '', 'the job was told something');
  },
);

/**
 * The first job of each review, to the letter but its condition and its name: it reads run metadata and the pull
 * request, with no secret and no write scope, and takes of the request its branch and its head commit alone.
 */
Then(
  'the budget job of {string} takes the head branch and the head commit of the event alone, with read permissions',
  function (file: string) {
    const doc = parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as {
      jobs: {
        budget: {
          permissions: unknown;
          steps: { env?: object; if?: string; run?: string; uses?: string; with?: object }[];
        };
      };
    };
    const { permissions, steps } = doc.jobs.budget;
    // GET .../pulls takes "Pull requests" in read; the runs and their jobs, "Actions" in read.
    assert.deepEqual(permissions, { contents: 'read', actions: 'read', 'pull-requests': 'read' });
    const [count, left] = steps.slice(-2);
    assert.equal(count?.run, 'python3 -I scripts/ci_review_budget.py');
    assert.deepEqual(count?.env, {
      GH_TOKEN: '${{ github.token }}',
      GH_REPO: '${{ github.repository }}',
      REVIEW_FILE: file,
      HEAD_BRANCH: '${{ github.event.workflow_run.head_branch }}',
      HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
      RUN_ID: '${{ github.run_id }}',
    });
    // A run that calls a model files itself before it does: a review the next reader cannot find gives no verdict.
    assert.deepEqual(
      { if: left?.if, ...left?.with },
      {
        if: "steps.count.outputs.filed != ''",
        name: '${{ steps.count.outputs.filed }}',
        path: 'scripts/ci_review_runs.py',
        'if-no-files-found': 'error',
      },
    );
    assert.match(String(left?.uses), /^actions\/upload-artifact@[0-9a-f]{40}$/);
  },
);
