import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';
import { RECEIPT_PREDICATE } from './workflows.js';

/**
 * The two workflows copied from cdeust/Cortex, as far as this repository proves them: the resolver of
 * pipeline-after-merge.yml (a merge that waits is not a failure of the default branch, Cortex ADR-1128) and the
 * prompt of claude-review.yml. Since journal §201 the verdict is read from the review run of the default branch's file,
 * never from a comment (Cortex ADR-1130 bound it to the run; the run itself now carries it).
 */
interface Loaded {
  path: string;
  text: string;
}

interface Ended {
  code: number | null;
  out: string;
  err: string;
  outputs: string;
}

const text = (world: Parameters<typeof stored>[0]): string => stored<Loaded>(world, 'workflow').text;

/** The resolver exactly as the workflow embeds it: the body of its first Python heredoc, without its indentation. */
export function resolverSource(workflow: string): string {
  const body = workflow.split("          python3 - <<'PY'\n")[1]?.split('\n          PY')[0];
  assert.notEqual(body, undefined, 'no resolver heredoc in the workflow');
  return (body as string)
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
}

/** Runs main() of the resolver with resolve() replaced by one that raises the refusal: no call leaves the host. */
const DRIVER = [
  'import os, sys',
  'ns = {"__name__": "resolver_scenario"}',
  'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
  'def refuse(*_):',
  '    raise ns["PostMergeError"](os.environ["REFUSAL"])',
  'ns["resolve"] = refuse',
  'sys.exit(ns["main"]())',
].join('\n');

function runResolver(
  workflow: string,
  refusal: string,
  driver = DRIVER,
  pullRequest = '',
  answers: Record<string, unknown> = {},
  calls?: string[],
  payload: object = {},
): Ended {
  const dir = mkdtempSync(join(tmpdir(), 'after-merge-'));
  try {
    const called = join(dir, 'calls');
    writeFileSync(called, '');
    const event = join(dir, 'event.json');
    const output = join(dir, 'output');
    const source = join(dir, 'resolver.py');
    writeFileSync(event, JSON.stringify(payload));
    writeFileSync(output, '');
    writeFileSync(source, resolverSource(workflow));
    const run = spawnSync('python3', ['-c', driver, source], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        GITHUB_EVENT_NAME: 'workflow_run',
        GITHUB_EVENT_PATH: event,
        GITHUB_REPOSITORY: 'o/r',
        GH_TOKEN: 't',
        GITHUB_OUTPUT: output,
        REFUSAL: refusal,
        PULL_REQUEST: pullRequest,
        ANSWERS: JSON.stringify(answers),
        CALLS: called,
      },
    });
    calls?.push(...readFileSync(called, 'utf8').split('\n').filter(Boolean));
    return { code: run.status, out: run.stdout, err: run.stderr, outputs: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

When('its resolver is refused {string}', function (refusal: string) {
  this.state['resolver'] = { refusal, ended: runResolver(text(this), refusal) };
});

const ended = (world: Parameters<typeof stored>[0]): { refusal: string; ended: Ended } =>
  stored<{ refusal: string; ended: Ended }>(world, 'resolver');

Then('the resolver ends green with the notice of the refusal, and writes no output', function () {
  const { refusal, ended: result } = ended(this);
  assert.deepEqual(result, {
    code: 0,
    out: `::notice title=Merge not made::${refusal}\n`,
    err: '',
    outputs: '',
  });
});

Then('the resolver fails with the refusal on its error stream, and writes no output', function () {
  const { refusal, ended: result } = ended(this);
  assert.deepEqual(result, { code: 1, out: '', err: `post-merge: ${refusal}\n`, outputs: '' });
});

Then('the held merges its resolver can raise are:', function (table: DataTable) {
  const raised = [...text(this).matchAll(/"(merge held: [^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(
    [...new Set(raised)].sort(),
    table
      .raw()
      .map((row) => row[0])
      .sort(),
  );
});

/**
 * The jobs after the resolver: close-issues, on the number of the pull request it merged, and test, which dispatches
 * the push entry of the gate on the merge commit when the resolver says the commit is to be tested. A resolver that
 * waits writes no output, so neither runs.
 */
function assertAfterResolver(workflow: string): void {
  const job = (name: string) => workflow.split(`\n  ${name}:\n`)[1]?.split('\n    runs-on:')[0] ?? '';
  assert.ok(
    job('close-issues').includes("needs.resolve.outputs.pr_number != ''"),
    'close-issues runs without a number',
  );
  assert.ok(job('test').includes("needs.resolve.outputs.run_tests == 'true'"), 'test runs without run_tests');
  assert.equal(workflow.match(/^ {4}needs:/gm)?.length, 2, 'another job runs after the resolver');
  assert.equal(
    workflow.match(/^ {4}needs: resolve$/gm)?.length,
    2,
    'a job after the resolver needs another job',
  );
}

Then('its jobs after the resolver run on what the resolver wrote, and on nothing else', function () {
  assertAfterResolver(text(this));
});

/** The job test of pipeline-after-merge.yml, as GitHub would run it: one dispatch of gate-push.yml on main. */
const TEST_JOB = [
  '    permissions:',
  '      actions: write',
  '    steps:',
  '      - name: Dispatch the gate on the merge commit',
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  '          TESTED_SHA: ${{ needs.resolve.outputs.tested_sha }}',
  '        run: |',
  '          set -euo pipefail',
  "          printf '%s' \"$TESTED_SHA\" | grep -Eqx '[0-9a-f]{40}'",
  '          gh api --method POST "repos/$GITHUB_REPOSITORY/actions/workflows/gate-push.yml/dispatches" -f ref=main -f "inputs[sha]=$TESTED_SHA"',
  '',
].join('\n');

function assertDispatchesTheGate(workflow: string): void {
  assertAfterResolver(workflow);
  const job = workflow.split('\n  test:\n')[1]?.split('\n  # ')[0] ?? '';
  assert.ok(
    job.endsWith(TEST_JOB),
    'the job test does not dispatch gate-push.yml on main with the merge commit alone',
  );
  // Every workflow the resolver names in a lookup is a file of this repository: a lookup of pipeline.yml, which
  // does not exist, answered 404 on the one path that read it (an already merged pull request).
  for (const [, named] of workflow.matchAll(/actions\/workflows\/([^/"]+)\/runs/g))
    assert.ok(
      existsSync(join(ROOT, '.github/workflows', named as string)),
      `the resolver names ${named}, not a workflow`,
    );
}

Then(
  'its job test dispatches the push entry of the gate on the merge commit, with no other permission',
  function () {
    assertDispatchesTheGate(text(this));
  },
);

const AFTER_BREAKS: Record<string, (yaml: string) => string> = {
  'without the job test': (yaml) =>
    yaml.replace(/\n {2}test:\n[\s\S]*?(?=\n {2}# GitHub does not close)/, '\n'),
  'whose test runs whatever the resolver wrote': (yaml) =>
    yaml.replace("\n      && needs.resolve.outputs.run_tests == 'true'", ''),
  'whose test dispatches the pull-request entry': (yaml) =>
    yaml.replace('actions/workflows/gate-push.yml/dispatches', 'actions/workflows/gate.yml/dispatches'),
  'whose test dispatches another branch': (yaml) => yaml.replace('-f ref=main', '-f "ref=$GITHUB_HEAD_REF"'),
  'whose test can write the contents': (yaml) =>
    yaml.replace(
      '    permissions:\n      actions: write\n    steps:',
      '    permissions:\n      actions: write\n      contents: write\n    steps:',
    ),
  'whose test takes the commit unchecked': (yaml) =>
    yaml.replace("          printf '%s' \"$TESTED_SHA\" | grep -Eqx '[0-9a-f]{40}'\n", ''),
  'that looks up pipeline.yml': (yaml) =>
    yaml.replace('actions/workflows/gate-push.yml/runs', 'actions/workflows/pipeline.yml/runs'),
};

Then('a copy of pipeline-after-merge.yml {} is rejected', function (kind: string) {
  const breakIt = AFTER_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken resolver named "${kind}"`);
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  assert.throws(() => assertDispatchesTheGate(broken));
});

/**
 * Runs main() of the resolver with the real resolve() and its checks of the pull request, on a source run and a pull
 * request given here: the two readers of the event are replaced, and the client of GitHub refuses every call with a
 * named failure, so a pull request that passes its checks of state ends at the first call (the read of the review),
 * and no call leaves the host.
 */
const PR_DRIVER = [
  'import json, os, sys',
  'ns = {"__name__": "resolver_scenario"}',
  'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
  'class NoAPI:',
  '    def __init__(self, _token):',
  '        pass',
  '    def request(self, *_):',
  '        raise ns["PostMergeError"]("the scenario answers no call of GitHub")',
  '    def records(self, *_):',
  '        raise ns["PostMergeError"]("the scenario answers no call of GitHub")',
  'ns["GitHub"] = NoAPI',
  'ns["_source_run"] = lambda *_: {"head_sha": "0" * 40}',
  'ns["_pull_request"] = lambda *_: (7, {"number": 7, **json.loads(os.environ["PULL_REQUEST"])})',
  'sys.exit(ns["main"]())',
].join('\n');

When('its resolver meets the pull request {string}', function (pullRequest: string) {
  this.state['resolver'] = { refusal: '', ended: runResolver(text(this), '', PR_DRIVER, pullRequest) };
});

/**
 * What the resolver says of the receipt of the review run that decides, when the scenario answers no verification
 * (journal, §219): it reads that run only once a verdict was given, so a merge held on a block, or after an approving
 * review for want of the owner's approval (journal, §404), says it.
 */
const RECEIPT_UNANSWERED =
  '::notice title=Review receipt::refused (the scenario answers no gh attestation verify); observed, not required\n';

Then('the resolver of that pull request waits with the notice {string}', function (notice: string) {
  const read = /^merge held: (?:Claude review verdict is block|the owner )/.test(notice)
    ? RECEIPT_UNANSWERED
    : '';
  assert.deepEqual(ended(this).ended, {
    code: 0,
    out: `${read}::notice title=Merge not made::${notice}\n`,
    err: '',
    outputs: '',
  });
});

Then('the resolver of that pull request fails with {string}', function (refusal: string) {
  assert.deepEqual(ended(this).ended, { code: 1, out: '', err: `post-merge: ${refusal}\n`, outputs: '' });
});

const WAITS = 'WAITING = ("merge held:", "PR head advanced after testing")';

Then('a copy whose resolver waits for nothing fails when refused {string}', function (refusal: string) {
  const broken = text(this).replace(WAITS, 'WAITING = ()');
  assert.notEqual(broken, text(this));
  assert.equal(runResolver(broken, refusal).code, 1);
});

const VERDICT = 'Return "verdict": "approve" when no Blocker is open, "block" otherwise.';
const FROM_THE_RUN = 'The resolver reads the verdict from this run, never from a comment (ADR-1130).';
const NO_TOOL = 'You have no tool to post anything: return your review as the structured output';
const VERDICT_STEPS = [
  '      - name: Verdict approve',
  "        if: steps.publish.outputs.verdict == 'approve'",
  "        run: 'true'",
  '      - name: Verdict block',
  "        if: steps.publish.outputs.verdict == 'block'",
  "        run: 'true'",
  '',
].join('\n');

/**
 * The reviewer returns its verdict and posts nothing; the job that publishes ends with the two steps of the verdict,
 * each on the value the publisher wrote, and after them only the step that reads the fields of the receipt, which may
 * not fail the job while the receipt is observed: the step GitHub marks in success is what the resolver reads
 * (docs/design/journal/201.md, 219.md). The job `attest` comes last, and holds no step of a verdict.
 */
function assertVerdictIsOfTheRun(workflow: string): void {
  const verdict = workflow.indexOf(VERDICT);
  assert.notEqual(verdict, -1, 'no verdict instruction in the prompt');
  assert.ok(
    workflow.indexOf(FROM_THE_RUN, verdict) > verdict,
    'the prompt does not say where the verdict is read',
  );
  assert.ok(workflow.includes(NO_TOOL), 'the prompt does not say the reviewer posts nothing');
  const doc = parse(workflow) as {
    jobs: Record<string, { steps?: { name?: string; 'continue-on-error'?: unknown }[] }>;
  };
  const steps = doc.jobs['publish']?.steps ?? [];
  const names = steps.map((step) => step.name);
  assert.deepEqual(
    names.slice(names.indexOf('Verdict approve')),
    ['Verdict approve', 'Verdict block', 'Read the fields of the receipt'],
    'the job that publishes does not end with the two steps of the verdict, then the fields of the receipt',
  );
  assert.equal(
    steps.at(-1)?.['continue-on-error'],
    true,
    'the fields of the receipt may fail the verdict job',
  );
  assert.ok(
    workflow.includes(VERDICT_STEPS),
    'the two steps of the verdict are not as the resolver reads them',
  );
  assert.equal(Object.keys(doc.jobs).at(-1), 'attest', 'the job that signs the receipt is not the last');
  assert.ok(
    !/update_claude_comment|create_inline_comment/.test(workflow),
    'the reviewer is given a comment tool',
  );
}

Then(
  'its reviewer returns the verdict, and the job that publishes ends with the two steps of the verdict',
  function () {
    assertVerdictIsOfTheRun(text(this));
  },
);

const VERDICT_BREAKS: Record<string, (yaml: string) => string> = {
  'whose step of approval runs whatever the publisher wrote': (yaml) =>
    yaml.replace("        if: steps.publish.outputs.verdict == 'approve'\n", ''),
  'whose step of approval reads the answer of the reviewer': (yaml) =>
    yaml.replace(
      "        if: steps.publish.outputs.verdict == 'approve'\n",
      "        if: contains(needs.review.outputs.review, 'approve')\n",
    ),
  // At the end of the job that publishes, which the job `attest` follows (journal §219).
  'with a step after the steps of the verdict': (yaml) =>
    yaml.replace(
      '\n  # The receipt of the verdict, signed',
      "      - name: Verdict approve\n        run: 'true'\n\n  # The receipt of the verdict, signed",
    ),
  'whose reviewer is given the comment tool': (yaml) =>
    yaml.replace(
      '--allowedTools "Read,Grep,Glob"',
      '--allowedTools "Read,Grep,Glob,mcp__github_comment__update_claude_comment"',
    ),
  'whose prompt asks for a verdict in a comment': (yaml) => yaml.replace(FROM_THE_RUN, ''),
};

Then('a review workflow {} is rejected by the rule of the verdict', function (kind: string) {
  const breakIt = VERDICT_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken review workflow named "${kind}"`);
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  assert.throws(() => assertVerdictIsOfTheRun(broken));
});

/**
 * Runs main() of the resolver with the real resolve(), on a pull request and a source run given here, and a client of
 * GitHub that answers each call from a table (method and path, query included) and records it; a call the table does
 * not hold is a named failure.
 */
const SCRIPTED_DRIVER = [
  'import json, os, sys',
  'ns = {"__name__": "resolver_scenario"}',
  'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
  'answers = json.loads(os.environ["ANSWERS"])',
  'class Scripted:',
  '    records = ns["GitHub"].records',
  '    def __init__(self, _token):',
  '        pass',
  '    def request(self, method, path, body=None):',
  '        with open(os.environ["CALLS"], "a") as calls:',
  '            calls.write(json.dumps([method, path, body], separators=(",", ":")) + "\\n")',
  '        key = method + " " + path',
  '        if key not in answers:',
  '            raise ns["PostMergeError"]("the scenario answers no " + key)',
  '        return answers[key]',
  'ns["GitHub"] = Scripted',
  // The receipt of the review is verified by a program of the host: the scenario answers none, so no call leaves the
  // host (journal, §217); the resolver, observing, says it refused and decides on the step of the verdict.
  'def verify(*_):',
  '    raise ns["PostMergeError"]("the scenario answers no gh attestation verify")',
  'ns["gh_attestation_verify"] = verify',
  'ns["_source_run"] = lambda *_: {"head_sha": "1" * 40}',
  'ns["_pull_request"] = lambda *_: (7, json.loads(os.environ["PULL_REQUEST"]))',
  'sys.exit(ns["main"]())',
].join('\n');

const HEAD = '1'.repeat(40);
const OLDER = '2'.repeat(40);
const MERGED = '3'.repeat(40);
const page = (path: string) => `GET /repos/o/r${path}${path.includes('?') ? '&' : '?'}per_page=100&page=1`;
const CREATED = '2026-12-01T09:00:00Z';
const OPEN_PR = {
  number: 7,
  state: 'open',
  draft: false,
  title: 'a change',
  labels: [],
  created_at: CREATED,
  user: { login: 'someone', type: 'User' },
  head: { sha: HEAD, repo: { full_name: 'o/r' } },
  base: { ref: 'main', repo: { full_name: 'o/r' } },
};
const MERGED_PR = { ...OPEN_PR, state: 'closed', merged: true, merge_commit_sha: MERGED };
/** A run of the default branch's review file, as GitHub lists it: its title names what it reviewed. */
const reviewRun = (id: number, head = HEAD, changed: object = {}) => ({
  id,
  path: '.github/workflows/claude-review.yml',
  event: 'workflow_run',
  head_branch: 'main',
  head_sha: '9'.repeat(40),
  display_title: `PR Review feature ${head}`,
  conclusion: 'success',
  run_attempt: 1,
  ...changed,
});
/** The jobs of a review run whose publisher ended the named steps in success. */
const verdictJobs = (steps: string[], job = 'Claude review verdict') => ({
  jobs: [
    { name: 'Claude review', steps: [{ name: 'PR Review', conclusion: 'success' }] },
    {
      name: job,
      steps: [
        { name: 'Publish the review', conclusion: 'success' },
        ...['Verdict approve', 'Verdict block'].map((name) => ({
          name,
          conclusion: steps.includes(name) ? 'success' : 'skipped',
        })),
      ],
    },
  ],
});

/** A review of a pull request as GitHub lists it: by default the owner of `o/r` approving this head. */
const decision = (changed: object = {}): object => ({
  id: 70,
  user: { login: 'o', type: 'User' },
  state: 'APPROVED',
  commit_id: HEAD,
  ...changed,
});

/**
 * The answers of GitHub for a pull request with the review runs given, each with the jobs given, and no comment read;
 * the owner approved its head unless other reviews are given.
 */
function reviewed(
  runs: [object & { id: number }, object][],
  decisions: object[] = [decision()],
): Record<string, unknown> {
  return {
    [page('/pulls/7/reviews')]: decisions,
    [page(
      `/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D${CREATED}`,
    )]: {
      workflow_runs: runs.map(([run]) => run),
    },
    ...Object.fromEntries(runs.map(([run, jobs]) => [page(`/actions/runs/${run.id}/jobs`), jobs])),
    [page('/pulls/7/commits')]: [],
    'PUT /repos/o/r/pulls/7/merge': { merged: true, sha: MERGED },
    'GET /repos/o/r/pulls/7': { ...OPEN_PR, merged: true, merge_commit_sha: MERGED },
  };
}

const gatePushRuns = (runs: object[]) => ({
  [page(`/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${MERGED}`)]: { workflow_runs: runs },
  'GET /repos/o/r/pulls/7': MERGED_PR,
});
const mainRun = (
  event: string,
  path = '.github/workflows/gate-push.yml',
  status = 'completed',
  conclusion: string | null = 'success',
) => ({ event, path, head_sha: MERGED, head_branch: 'main', status, conclusion });

/** Claude approves this head, and GitHub lists these reviews of the pull request. */
const decided = (decisions: object[], pr: object = OPEN_PR) => ({
  pr,
  answers: reviewed([[reviewRun(11), verdictJobs(['Verdict approve'])]], decisions),
});

const SITUATIONS: Record<string, { pr: object; answers: Record<string, unknown> }> = {
  // The approval of the owner (journal, §404): the last decision of that account, on this head.
  'nobody reviewed on GitHub': decided([]),
  'the owner approved an older head': decided([decision({ commit_id: OLDER })]),
  'the approval of the owner was dismissed': decided([decision({ state: 'DISMISSED' })]),
  'the owner approved this head, then asked for changes': decided([
    decision(),
    decision({ id: 71, state: 'CHANGES_REQUESTED' }),
  ]),
  'the owner asked for changes after a hundred reviews': {
    pr: OPEN_PR,
    answers: {
      ...reviewed(
        [[reviewRun(11), verdictJobs(['Verdict approve'])]],
        Array.from({ length: 100 }, (_, at) => decision({ id: 100 + at })),
      ),
      [page('/pulls/7/reviews').replace(/page=1$/, 'page=2')]: [
        decision({ id: 200, state: 'CHANGES_REQUESTED' }),
      ],
    },
  },
  'the owner only commented on this head': decided([decision({ state: 'COMMENTED' })]),
  'another account approved this head': decided([decision({ user: { login: 'a-writer', type: 'User' } })]),
  'a bot under the name of the owner approved this head': decided([
    decision({ user: { login: 'o', type: 'Bot' } }),
  ]),
  'a deleted account approved this head': decided([decision({ user: null })]),
  'the owner approved an older head, then this one, then commented': decided([
    decision({ commit_id: OLDER, state: 'DISMISSED' }),
    decision({ id: 71 }),
    decision({ id: 72, state: 'COMMENTED' }),
  ]),
  'the delivery App opened it, and the owner approved this head': decided([decision()], {
    ...OPEN_PR,
    user: { login: 'aos-livraison-cdeust[bot]', type: 'Bot' },
  }),
  'the owner opened it': decided([], { ...OPEN_PR, user: { login: 'o', type: 'User' } }),
  'Claude approves this head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11), verdictJobs(['Verdict approve'])]]),
  },
  'Claude blocks this head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11), verdictJobs(['Verdict block'])]]),
  },
  'Claude approved this head, then blocks it in a later review': {
    pr: OPEN_PR,
    answers: reviewed([
      [reviewRun(11), verdictJobs(['Verdict approve'])],
      [reviewRun(12), verdictJobs(['Verdict block'])],
    ]),
  },
  'Claude approves in a run of an older head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11, OLDER), verdictJobs(['Verdict approve'])]]),
  },
  'a run of the review file started by a pull request event approves this head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11, HEAD, { event: 'pull_request' }), verdictJobs(['Verdict approve'])]]),
  },
  'a run of the review file on another branch approves this head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11, HEAD, { head_branch: 'feature' }), verdictJobs(['Verdict approve'])]]),
  },
  'a run of another workflow file with the title of a review approves this head': {
    pr: OPEN_PR,
    answers: reviewed([
      [reviewRun(11, HEAD, { path: '.github/workflows/other.yml' }), verdictJobs(['Verdict approve'])],
    ]),
  },
  'a review run of this head ends both steps of the verdict in success': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11), verdictJobs(['Verdict approve', 'Verdict block'])]]),
  },
  'the review of this head published no verdict': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11), verdictJobs([])]]),
  },
  'another job of the review run of this head ends the step of approval in success': {
    pr: OPEN_PR,
    answers: reviewed([[reviewRun(11), verdictJobs(['Verdict approve'], 'Claude review')]]),
  },
  // The low-risk path of Cortex (ADR-1126), removed in journal §219: such a pull request merged without a review.
  'Dependabot updates uv.lock, minor, in one signed commit, and no review ran': {
    pr: { ...OPEN_PR, user: { login: 'dependabot[bot]', type: 'Bot' } },
    answers: {
      ...reviewed([]),
      [page('/pulls/7/commits')]: [
        {
          author: { login: 'dependabot[bot]' },
          committer: { login: 'web-flow' },
          commit: {
            verification: { verified: true },
            message:
              'Bump x\n\n---\nupdated-dependencies:\n- dependency-name: x\n' +
              '  update-type: version-update:semver-minor\n',
          },
        },
      ],
      [page('/pulls/7/files')]: [{ filename: 'uv.lock' }],
    },
  },
  'a merged pull request whose commit no gate run judged': {
    pr: MERGED_PR,
    answers: gatePushRuns([]),
  },
  'a merged pull request whose commit a dispatched gate run judged': {
    pr: MERGED_PR,
    answers: gatePushRuns([mainRun('workflow_dispatch')]),
  },
  'a merged pull request whose commit a pushed gate run judged': {
    pr: MERGED_PR,
    answers: gatePushRuns([mainRun('push')]),
  },
  'a merged pull request whose commit a pushed gate run judged red': {
    pr: MERGED_PR,
    answers: gatePushRuns([mainRun('push', undefined, 'completed', 'failure')]),
  },
  'a merged pull request whose only dispatched gate run failed': {
    pr: MERGED_PR,
    answers: gatePushRuns([mainRun('workflow_dispatch', undefined, 'completed', 'failure')]),
  },
  'a merged pull request whose dispatched gate run is in progress': {
    pr: MERGED_PR,
    answers: gatePushRuns([mainRun('workflow_dispatch', undefined, 'in_progress', null)]),
  },
  'a merged pull request whose commit only a run of another file judged': {
    pr: MERGED_PR,
    answers: gatePushRuns([mainRun('push', '.github/workflows/pipeline.yml')]),
  },
};

function meet(workflow: string, situation: string, calls: string[]): Ended {
  const given = SITUATIONS[situation];
  assert.ok(given !== undefined, `no situation named "${situation}"`);
  return runResolver(workflow, '', SCRIPTED_DRIVER, JSON.stringify(given.pr), given.answers, calls);
}

When('its resolver meets a pull request where {string}', function (situation: string) {
  const calls: string[] = [];
  this.state['resolver'] = { refusal: '', ended: meet(text(this), situation, calls) };
  this.state['calls'] = calls;
});

Then('the resolver merges nothing', function () {
  const calls = stored<string[]>(this, 'calls');
  assert.ok(!calls.some((call) => call.startsWith('["PUT"')), `a merge was asked: ${calls.join(' ')}`);
});

/** The merge asked for pins the head checked: GitHub refuses it when the head moved (the REST --match-head-commit). */
function assertPinnedMerge(result: Ended, calls: string[]): void {
  const merges = calls.filter((call) => call.startsWith('["PUT"'));
  assert.deepEqual(merges, [
    JSON.stringify(['PUT', '/repos/o/r/pulls/7/merge', { sha: HEAD, merge_method: 'squash' }]),
  ]);
  assert.equal(result.code, 0, result.err);
}

Then(
  'the resolver merges with the head it checked pinned, and asks for the test of the merge commit',
  function () {
    const { ended: result } = ended(this);
    assertPinnedMerge(result, stored<string[]>(this, 'calls'));
    assert.equal(
      result.outputs,
      `tested_sha=${MERGED}\nrun_tests=true\npr_number=7\nreason=Test the confirmed protected merge commit\n`,
    );
  },
);

Then(
  'the resolver of the merged pull request asks for the test of its commit: {string}',
  function (wanted: string) {
    const { ended: result } = ended(this);
    assert.equal(result.code, 0, result.err);
    assert.match(result.outputs, new RegExp(`^tested_sha=${MERGED}\nrun_tests=${wanted}\n`));
  },
);

/**
 * What wakes the resolver (docs/design/journal/209.md). GitHub gives a run of a workflow file that has a `run-name`
 * that text as its `name`: the name of a review run is its title, so a condition or a script that compares it with
 * `PR Review` never holds. The runs below are shaped like those GitHub answered on 9 December 2026 (a review run:
 * 48354215820; a gate run: 48342824438).
 */
const REVIEW_RUN_NAME = `PR Review feature ${HEAD}`;
const WAKING_RUNS: Record<string, Record<string, unknown>> = {
  'a successful run of the gate on a pull request': {
    name: 'gate',
    event: 'pull_request',
    conclusion: 'success',
  },
  'a successful run of the review, named by its title': {
    name: REVIEW_RUN_NAME,
    display_title: REVIEW_RUN_NAME,
    event: 'workflow_run',
    conclusion: 'success',
  },
  'a failed run of the gate on a pull request': {
    name: 'gate',
    event: 'pull_request',
    conclusion: 'failure',
  },
  'a failed run of the review, named by its title': {
    name: REVIEW_RUN_NAME,
    display_title: REVIEW_RUN_NAME,
    event: 'workflow_run',
    conclusion: 'failure',
  },
  'a successful run started by a push': { name: 'gate', event: 'push', conclusion: 'success' },
  "a notice of the owner's approval": {
    name: 'Owner approval',
    event: 'pull_request_review',
    conclusion: 'success',
  },
  'a notice skipped, of a review that approves nothing': {
    name: 'Owner approval',
    event: 'pull_request_review',
    conclusion: 'skipped',
  },
};

interface Jobs {
  jobs: Record<string, { if?: string; steps?: { if?: string }[] }>;
}

/** Every condition of the workflow, of a job or of a step, with the job it belongs to. */
function conditions(workflow: string): [string, string][] {
  return Object.entries((parse(workflow) as Jobs).jobs).flatMap(([name, job]) =>
    [job.if, ...(job.steps ?? []).map((step) => step.if)]
      .filter((condition): condition is string => typeof condition === 'string')
      .map((condition): [string, string] => [name, condition]),
  );
}

const CONTEXT = /github\.[a-z_]+(?:\.[a-z_]+)*/g;
const CONDITION = /^(?:github\.[a-z_]+(?:\.[a-z_]+)*|'[A-Za-z_ ]*'|==|&&|\|\||[()]|\s+)+$/;

/**
 * The condition of the job resolve, decided as GitHub decides it on a completed run: comparisons of a path of the
 * `github` context with a text, joined by `&&`, `||` and brackets; any other word is refused, not guessed.
 */
function wakes(workflow: string, run: Record<string, unknown>): boolean {
  const condition = (parse(workflow) as Jobs).jobs['resolve']?.if;
  assert.ok(typeof condition === 'string', 'the job resolve has no condition');
  assert.match(
    condition,
    CONDITION,
    'the condition of the job resolve holds a word this scenario cannot decide',
  );
  const github = { event_name: 'workflow_run', event: { workflow_run: run } };
  const read = (path: string): unknown =>
    path
      .split('.')
      .slice(1)
      .reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], github);
  const decided = condition
    .replaceAll('==', '===')
    .replace(CONTEXT, (path) => JSON.stringify(read(path) ?? null));
  return new Function(`return (${decided});`)() === true;
}

Then('its job resolve, on {}, runs: {string}', function (run: string, wanted: string) {
  const given = WAKING_RUNS[run];
  assert.ok(given !== undefined, `no run named "${run}"`);
  assert.equal(String(wakes(text(this), given)), wanted);
});

/** No condition tells a run by what its workflow file may rewrite: its name and its title are its `run-name`. */
function assertNoConditionReadsARunName(workflow: string): void {
  const found = conditions(workflow);
  assert.ok(
    found.some(([job]) => job === 'resolve'),
    'the job resolve has no condition',
  );
  for (const [job, condition] of found)
    assert.ok(
      !/workflow_run\s*(?:\.\s*(?:name|display_title)\b|\[)/.test(condition),
      `a condition of the job ${job} reads the name or the title of a run: ${condition}`,
    );
}

Then('no condition of its jobs reads the name or the title of a run', function () {
  assertNoConditionReadsARunName(text(this));
});

const NAME_TEST = " && github.event.workflow_run.name == 'PR Review'";
const WAKE_BREAKS: Record<string, (yaml: string) => string> = {
  'tells a review run by its name': (yaml) =>
    yaml.replace(
      "        || github.event.workflow_run.event == 'workflow_run'\n",
      `        || (github.event.workflow_run.event == 'workflow_run'${NAME_TEST})\n`,
    ),
  'tells a review run by its title': (yaml) =>
    yaml.replace(
      "        || github.event.workflow_run.event == 'workflow_run'\n",
      "        || startsWith(github.event.workflow_run.display_title, 'PR Review ')\n",
    ),
};

Then(
  'a copy of pipeline-after-merge.yml whose job resolve {} is refused by the rule of the names',
  function (kind: string) {
    const breakIt = WAKE_BREAKS[kind];
    assert.ok(breakIt !== undefined, `no broken condition named "${kind}"`);
    const broken = breakIt(text(this));
    assert.notEqual(broken, text(this));
    assert.doesNotThrow(() => assertNoConditionReadsARunName(text(this)));
    assert.throws(() => assertNoConditionReadsARunName(broken), /reads the name or the title of a run/);
  },
);

Then(
  'a copy of pipeline-after-merge.yml whose job resolve tells a review run by its name skips it',
  function () {
    const review = WAKING_RUNS['a successful run of the review, named by its title']!;
    const broken = WAKE_BREAKS['tells a review run by its name']!(text(this));
    assert.equal(wakes(text(this), review), true);
    assert.equal(wakes(broken, review), false);
  },
);

/**
 * Runs the reader of the source run of the resolver, the real one, on the event given and a client of GitHub that
 * answers each call from a table; it prints the run the resolver would merge on, or the refusal, and apart from it
 * what the resolver wrote on its output meanwhile. The reader ends by verifying the receipt of the gate run it read
 * (journal, §206): the table answers that verification too (`VERIFY`), so the reader never starts the program `gh`
 * of the host, and what it reads depends on no machine and on no network.
 */
const VERIFY = 'gh attestation verify';
const SOURCE_DRIVER = [
  'import contextlib, io, json, os, sys',
  'ns = {"__name__": "resolver_scenario"}',
  'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
  'answers = json.loads(os.environ["ANSWERS"])',
  'def verify(_path, _identity):',
  `    if "${VERIFY}" not in answers:`,
  `        raise ns["PostMergeError"]("the scenario answers no ${VERIFY}")`,
  `    return answers["${VERIFY}"]`,
  'ns["gh_attestation_verify"] = verify',
  'class Scripted:',
  '    records = ns["GitHub"].records',
  '    def request(self, method, path, body=None):',
  '        key = method + " " + path',
  '        if key not in answers:',
  '            raise ns["PostMergeError"]("the scenario answers no " + key)',
  '        return answers[key]',
  'event = json.loads(open(os.environ["GITHUB_EVENT_PATH"]).read())',
  'said = io.StringIO()',
  'try:',
  '    with contextlib.redirect_stdout(said):',
  '        run = ns["_source_run"](event, "o/r", Scripted())',
  '    source = json.dumps([run["id"], run["woken_late"]])',
  'except ns["PostMergeError"] as refusal:',
  '    source = str(refusal)',
  'print(json.dumps({"source": source, "said": said.getvalue()}))',
].join('\n');

const GATE_RUN = {
  id: 31,
  run_attempt: 1,
  name: 'gate',
  path: '.github/workflows/gate.yml',
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  head_branch: 'feature',
  head_sha: HEAD,
  head_repository: { full_name: 'o/r' },
};
/** The review run as the API of GitHub answers it: its name is its title. */
const REVIEW_RUN = {
  ...reviewRun(21),
  name: REVIEW_RUN_NAME,
  run_attempt: 1,
  status: 'completed',
  head_repository: { full_name: 'o/r' },
};
/** The notice of the owner's approval as the API answers it: a run of the pull request's file, on its head. */
const APPROVAL_RUN = {
  id: 41,
  name: 'Owner approval',
  path: '.github/workflows/owner-approval.yml',
  event: 'pull_request_review',
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  head_branch: 'feature',
  head_sha: HEAD,
  head_repository: { full_name: 'o/r' },
};
const gateJob = (id: number, name: string) => ({
  id,
  name,
  run_id: GATE_RUN.id,
  run_attempt: 1,
  head_sha: HEAD,
  status: 'completed',
  conclusion: 'success',
});
/**
 * One verified attestation as `gh attestation verify --format json` gives it, as far as the resolver reads it: the
 * type and the predicate of its statement, the file that signed it and the attempt of the run it was signed in.
 */
export const verifiedAttestation = (
  type: string,
  predicate: unknown,
  signer: string,
  invocation: string,
): unknown => ({
  verificationResult: {
    statement: { predicateType: type, predicate },
    signature: { certificate: { subjectAlternativeName: signer, runInvocationURI: invocation } },
  },
});
/** The receipt of the gate run above: its two verdict jobs green, signed in it by gate-run.yml of main. */
const GATE_RECEIPT = verifiedAttestation(
  RECEIPT_PREDICATE,
  {
    repository: 'o/r',
    event: GATE_RUN.event,
    base_ref: 'main',
    head_sha: HEAD,
    run_id: GATE_RUN.id,
    run_attempt: GATE_RUN.run_attempt,
    jobs: { 'gate-linux': 'success', 'gate-macos': 'success' },
  },
  'https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main',
  `https://github.com/o/r/actions/runs/${GATE_RUN.id}/attempts/${GATE_RUN.run_attempt}`,
);
/** What the resolver says of that receipt, before the words that tell whether a merge needs it. */
const RECEIPT_VERIFIED = `::notice title=Gate receipt::receipt of run ${GATE_RUN.id} attempt ${GATE_RUN.run_attempt} verified`;
const SOURCE_ANSWERS: Record<string, unknown> = {
  [VERIFY]: [GATE_RECEIPT],
  'GET /repos/o/r/actions/runs/21': REVIEW_RUN,
  'GET /repos/o/r/actions/runs/31': GATE_RUN,
  'GET /repos/o/r/actions/runs/41': APPROVAL_RUN,
  [page(`/actions/workflows/gate.yml/runs?head_sha=${HEAD}&event=pull_request&status=success`)]: {
    workflow_runs: [GATE_RUN],
  },
  [page('/actions/runs/31/jobs?filter=all')]: { jobs: [gateJob(1, 'gate-linux'), gateJob(2, 'gate-macos')] },
};
const { display_title: _title, ...REVIEW_EVENT_WITHOUT_TITLE } = REVIEW_RUN;
/** The notice read again by its number with a change, or a gate run bound to pull requests into the bases given. */
const noticed = (changed: object) => ({
  run: APPROVAL_RUN,
  answers: { ...SOURCE_ANSWERS, 'GET /repos/o/r/actions/runs/41': { ...APPROVAL_RUN, ...changed } },
});
const boundTo = (...bases: string[]) => ({
  run: GATE_RUN,
  answers: {
    ...SOURCE_ANSWERS,
    'GET /repos/o/r/actions/runs/31': {
      ...GATE_RUN,
      pull_requests: bases.map((ref, at) => ({ number: at + 7, base: { ref } })),
    },
  },
});
const WAKING_EVENTS: Record<string, { run: object; answers?: Record<string, unknown> }> = {
  'the gate run of a pull request': { run: GATE_RUN },
  'a review run named by its title': { run: REVIEW_RUN },
  'a review run whose event carries no title': { run: REVIEW_EVENT_WITHOUT_TITLE },
  "a notice of the owner's approval": { run: APPROVAL_RUN },
  'a notice of an approval, before the gate succeeded': {
    run: APPROVAL_RUN,
    answers: {
      ...SOURCE_ANSWERS,
      [page(`/actions/workflows/gate.yml/runs?head_sha=${HEAD}&event=pull_request&status=success`)]: {
        workflow_runs: [],
      },
    },
  },
  'a run of another file started by a review': noticed({ path: '.github/workflows/other.yml' }),
  'a notice that did not succeed': noticed({ conclusion: 'skipped' }),
  "a notice from another repository's branch": noticed({ head_repository: { full_name: 'fork/r' } }),
  'the gate run of a pull request into main': boundTo('main'),
  'the gate run of a pull request from a fork': {
    run: { ...GATE_RUN, head_repository: { full_name: 'fork/r' } },
  },
  'the gate run of a pull request into a branch of the loop': boundTo('step/demo'),
  'the gate run of two pull requests, one into main': boundTo('step/demo', 'main'),
  'a run of another file started by workflow_run': {
    run: REVIEW_RUN,
    answers: {
      ...SOURCE_ANSWERS,
      'GET /repos/o/r/actions/runs/21': { ...REVIEW_RUN, path: '.github/workflows/other.yml' },
    },
  },
};

function sourceOf(workflow: string, woken: string): string {
  const given = WAKING_EVENTS[woken];
  assert.ok(given !== undefined, `no waking event named "${woken}"`);
  const event = { repository: { full_name: 'o/r' }, workflow_run: given.run };
  const result = runResolver(
    workflow,
    '',
    SOURCE_DRIVER,
    '',
    given.answers ?? SOURCE_ANSWERS,
    undefined,
    event,
  );
  assert.equal(result.code, 0, result.err);
  const { source, said } = JSON.parse(result.out) as { source: string; said: string };
  // A run is read only with its receipt verified, and the resolver says so in one line; a refusal says nothing.
  if (source.startsWith('[')) {
    assert.match(said, /^[^\n]*\n$/, 'the resolver wrote more than the line of the receipt');
    assert.ok(said.startsWith(RECEIPT_VERIFIED), `the receipt of the source run is not verified: ${said}`);
  } else {
    assert.equal(said, '');
  }
  return source;
}

When('its resolver is woken by {string}', function (woken: string) {
  this.state['source'] = sourceOf(text(this), woken);
});

Then('the resolver reads as its source: {string}', function (wanted: string) {
  assert.equal(stored<string>(this, 'source'), wanted);
});

const SOURCE_BREAKS: Record<string, [(yaml: string) => string, string]> = {
  'that tells a review run by its name': [
    (yaml) => yaml.replace('source.get("event") == REVIEW_EVENT', 'source.get("name") == "PR Review"'),
    'a review run named by its title',
  ],
  'that reads the title of a review in the event': [
    (yaml) =>
      yaml.replace(
        'source = pipeline_of(waker, repository, api)',
        'source = pipeline_of(source, repository, api)',
      ),
    'a review run whose event carries no title',
  ],
  'that takes an approval for a gate run': [
    (yaml) => yaml.replace(' or source.get("event") == APPROVAL_EVENT\n', '\n'),
    "a notice of the owner's approval",
  ],
};

Then(
  'a copy of its resolver {string} does not read the source the committed one reads',
  function (kind: string) {
    const entry = SOURCE_BREAKS[kind];
    assert.ok(entry !== undefined, `no broken resolver named "${kind}"`);
    const [breakIt, woken] = entry;
    const broken = breakIt(text(this));
    assert.notEqual(broken, text(this));
    assert.equal(sourceOf(text(this), woken), '[31, true]');
    assert.notEqual(sourceOf(broken, woken), '[31, true]');
  },
);

const RESOLVER_BREAKS: Record<string, [(yaml: string) => string, string]> = {
  'that reads a review run whatever its event': [
    (yaml) => yaml.replace('                  or run.get("event") != REVIEW_EVENT\n', ''),
    'a run of the review file started by a pull request event approves this head',
  ],
  'that reads a review run whatever its branch': [
    (yaml) => yaml.replace('                  or run.get("head_branch") != REVIEW_BRANCH\n', ''),
    'a run of the review file on another branch approves this head',
  ],
  'that reads a review run whatever its file': [
    (yaml) =>
      yaml.replace(
        '                  run.get("path") != REVIEW_PATH\n                  or run.get("event")',
        '                  run.get("event")',
      ),
    'a run of another workflow file with the title of a review approves this head',
  ],
  'that reads the step of approval in any job': [
    (yaml) => yaml.replace('                  if job.get("name") == VERDICT_JOB\n', ''),
    'another job of the review run of this head ends the step of approval in success',
  ],
  "that asks for no approval of the owner's": [
    (yaml) =>
      yaml.replace(
        '              _owner_approves(pr, head, repository, api)\n              # `sha`',
        '              # `sha`',
      ),
    'nobody reviewed on GitHub',
  ],
  'that takes an approval of any head': [
    (yaml) =>
      yaml.replace(
        '                  and decisions[-1].get("commit_id") == head,\n',
        '                  ,\n',
      ),
    'the owner approved an older head',
  ],
  'that takes the approval of any account': [
    (yaml) => yaml.replace('if (review.get("user") or {}).get("login") == owner\n', 'if True\n'),
    'another account approved this head',
  ],
  'that takes a bot for the owner': [
    (yaml) => yaml.replace('                  and (review.get("user") or {}).get("type") == "User"\n', ''),
    'a bot under the name of the owner approved this head',
  ],
  'that reads the first page of a list alone': [
    (yaml) => yaml.replace('if len(rows) < 100:', 'if True:'),
    'the owner asked for changes after a hundred reviews',
  ],
  'that takes the first decision of the owner instead of the last': [
    (yaml) => yaml.replace('and decisions[-1]["state"]', 'and decisions[0]["state"]'),
    'the owner approved this head, then asked for changes',
  ],
  'that takes a comment for the last decision of the owner': [
    (yaml) => yaml.replace('                  and review.get("state") in DECISIONS\n', ''),
    'the owner approved an older head, then this one, then commented',
  ],
  'that takes the first verdict instead of the latest': [
    (yaml) => yaml.replace('latest, verdict = max(verdicts)', 'latest, verdict = min(verdicts)'),
    'Claude approved this head, then blocks it in a later review',
  ],
};

Then('a copy of its resolver {string} does not end as the committed one does', function (kind: string) {
  const entry = RESOLVER_BREAKS[kind];
  assert.ok(entry !== undefined, `no broken resolver named "${kind}"`);
  const [breakIt, situation] = entry;
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  const committed = meet(text(this), situation, []);
  const copied = meet(broken, situation, []);
  assert.notDeepEqual(copied, committed);
});

Then('a copy of its resolver whose merge does not pin the head is rejected', function () {
  const broken = text(this).replace('{"sha": head, "merge_method": "squash"}', '{"merge_method": "squash"}');
  assert.notEqual(broken, text(this));
  const calls: string[] = [];
  const result = meet(broken, 'Claude approves this head', calls);
  assert.throws(() => assertPinnedMerge(result, calls));
});
