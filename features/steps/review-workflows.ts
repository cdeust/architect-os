import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * The two workflows copied from cdeust/Cortex, as far as this repository proves them: the resolver of
 * pipeline-after-merge.yml (a merge that waits is not a failure of the default branch, Cortex ADR-1128) and the
 * prompt of claude-review.yml (a verdict is read only from a comment that links the review run, Cortex ADR-1130).
 */
interface Loaded {
  path: string;
  text: string;
}

export interface Ended {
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

/** Where the first step of the job resolve checks the review files out, under the workspace of the run. */
export const VERDICT_FILE = '.github/claude-review/verdict.json';

/**
 * A workspace as the job resolve has it when the resolver starts: the review files of the default branch under
 * `control`, with the committed line of a verdict or the text given in its place (null: no file).
 */
export function resolverWorkspace(dir: string, verdictFile?: string | null): string {
  const workspace = join(dir, 'workspace');
  mkdirSync(join(workspace, 'control/.github/claude-review'), { recursive: true });
  const words = verdictFile === undefined ? readFileSync(join(ROOT, VERDICT_FILE), 'utf8') : verdictFile;
  if (words !== null) writeFileSync(join(workspace, 'control', VERDICT_FILE), words);
  return workspace;
}

export function runResolver(
  workflow: string,
  refusal: string,
  driver = DRIVER,
  pullRequest = '',
  answers: Record<string, unknown> = {},
  calls?: string[],
  verdictFile?: string | null,
): Ended {
  const dir = mkdtempSync(join(tmpdir(), 'after-merge-'));
  try {
    const called = join(dir, 'calls');
    writeFileSync(called, '');
    const event = join(dir, 'event.json');
    const output = join(dir, 'output');
    const source = join(dir, 'resolver.py');
    writeFileSync(event, '{}');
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
        GITHUB_WORKSPACE: resolverWorkspace(dir, verdictFile),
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

Then('the resolver of that pull request waits with the notice {string}', function (notice: string) {
  assert.deepEqual(ended(this).ended, {
    code: 0,
    out: `::notice title=Merge not made::${notice}\n`,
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

const VERDICT = 'End the tracking comment with exactly two lines:';
const RUN_LINK =
  '"[View job run](${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }})"';
// The two lines of a verdict, from the file the resolver and the guard read (features/descriptive/verdict-line.feature).
const WORDS = JSON.parse(readFileSync(join(ROOT, VERDICT_FILE), 'utf8')) as Record<string, string>;
const VERDICT_WORDS = `then "${WORDS['label']}: ${WORDS['approve']}" or "${WORDS['label']}: ${WORDS['block']}"`;

/**
 * The prompt asks for the link of the run, then the verdict, as the last two lines of the tracking comment: the only
 * comment that may carry a verdict, since the guard of the comments (.github/claude-review/comment-guard.py) refuses
 * one anywhere else, and the one the resolver reads (ADR-1130).
 */
function assertVerdictLinksItsRun(workflow: string): void {
  const verdict = workflow.indexOf(VERDICT);
  assert.notEqual(verdict, -1, 'no verdict instruction in the prompt');
  const link = workflow.indexOf(RUN_LINK, verdict);
  assert.ok(link > verdict, 'no run link in the verdict instruction');
  assert.ok(workflow.indexOf(VERDICT_WORDS, link) > link, 'the verdict does not follow the run link');
}

Then('its prompt ends the tracking comment with the link of the run, then the verdict', function () {
  assertVerdictLinksItsRun(text(this));
});

Then('a review workflow without the link of the run is rejected', function () {
  const broken = text(this).replace(RUN_LINK, '');
  assert.notEqual(broken, text(this));
  assert.throws(() => assertVerdictLinksItsRun(broken));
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
  'ns["_source_run"] = lambda *_: {"head_sha": "1" * 40}',
  'ns["_pull_request"] = lambda *_: (7, json.loads(os.environ["PULL_REQUEST"]))',
  'sys.exit(ns["main"]())',
].join('\n');

const HEAD = '1'.repeat(40);
const OLDER = '2'.repeat(40);
const MERGED = '3'.repeat(40);
const page = (path: string) => `GET /repos/o/r${path}${path.includes('?') ? '&' : '?'}per_page=100&page=1`;
const OPEN_PR = {
  number: 7,
  state: 'open',
  draft: false,
  title: 'a change',
  labels: [],
  user: { login: 'someone', type: 'User' },
  head: { sha: HEAD, repo: { full_name: 'o/r' } },
  base: { ref: 'main', repo: { full_name: 'o/r' } },
};
const MERGED_PR = { ...OPEN_PR, state: 'closed', merged: true, merge_commit_sha: MERGED };
const CLAUDE = { login: 'claude[bot]', id: 209825114, type: 'Bot' };
const verdict = (
  user: object,
  run: number,
  word: string,
  updated = '2026-12-01T10:00:00Z',
  label = 'Verdict',
) => ({
  user,
  updated_at: updated,
  body: `Review.\n[View job run](https://github.com/o/r/actions/runs/${run})\n${label}: ${word}\n`,
});
/** The marker the publisher writes, from its own function: the resolver and the publisher cannot drift apart. */
function publisherMarker(run: number): string {
  const driver = [
    'import importlib.util, sys',
    'spec = importlib.util.spec_from_file_location("request", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'sys.modules["request"] = module',
    'spec.loader.exec_module(module)',
    'print(module.marker(sys.argv[2]))',
  ].join('\n');
  const result = spawnSync(
    'python3',
    ['-I', '-c', driver, join(ROOT, '.github/claude/request.py'), String(run)],
    {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
/** A comment the publisher of the @claude bot posted (.github/claude/request.py): the body, then its marker. */
const published = (comment: { body: string }, run = 77) => ({
  ...comment,
  body: `${comment.body}\n${publisherMarker(run)}`,
});
// NP-4 of the playbook comparison: two dated comments of claude[bot], the review's block first, a later approve.
const LATER = '2026-12-01T11:00:00Z';

/** The answers of GitHub for a pull request whose head has one review run, 11, and the comments and reviews given. */
function reviewed(comments: object[], reviews: object[], runHead = HEAD): Record<string, unknown> {
  return {
    [page(`/actions/workflows/claude-review.yml/runs?head_sha=${HEAD}`)]: {
      workflow_runs: [{ id: 11, head_sha: runHead, conclusion: 'success' }],
    },
    [page('/actions/runs/11/jobs')]: {
      jobs: [{ name: 'Claude review', steps: [{ name: 'PR Review', conclusion: 'success' }] }],
    },
    [page('/issues/7/comments')]: comments,
    [page('/pulls/7/reviews')]: reviews,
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

const SITUATIONS: Record<string, { pr: object; answers: Record<string, unknown> }> = {
  'Claude approves this head': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'approve')], []),
  },
  'Claude blocks this head': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'block')], []),
  },
  // The second line of a verdict of features/descriptive/verdict-line.feature: Decision, accept, hold.
  'Claude writes "Decision: accept" on this head': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'accept', undefined, 'Decision')], []),
  },
  'Claude writes "Decision: hold" on this head': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'hold', undefined, 'Decision')], []),
  },
  'an account named claude[bot] with another id approves this head': {
    pr: OPEN_PR,
    answers: reviewed([verdict({ ...CLAUDE, id: 1 }, 11, 'approve')], []),
  },
  'a user named claude[bot] approves this head': {
    pr: OPEN_PR,
    answers: reviewed([verdict({ ...CLAUDE, type: 'User' }, 11, 'approve')], []),
  },
  'Claude blocks this head, then the @claude bot approves it later with the link of the review run': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'block'), published(verdict(CLAUDE, 11, 'approve', LATER))], []),
  },
  'the @claude bot alone approves this head with the link of the review run': {
    pr: OPEN_PR,
    answers: reviewed([published(verdict(CLAUDE, 11, 'approve', LATER))], []),
  },
  'Claude approves this head, then the @claude bot blocks it later with the link of the review run': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'approve'), published(verdict(CLAUDE, 11, 'block', LATER))], []),
  },
  'Claude blocks this head, then a later comment of claude[bot] without the marker approves it': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'block'), verdict(CLAUDE, 11, 'approve', LATER)], []),
  },
  'Claude approves in a run of an older head': {
    pr: OPEN_PR,
    answers: reviewed([verdict(CLAUDE, 11, 'approve')], [], OLDER),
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

export function meet(
  workflow: string,
  situation: string,
  calls: string[],
  verdictFile?: string | null,
): Ended {
  const given = SITUATIONS[situation];
  assert.ok(given !== undefined, `no situation named "${situation}"`);
  return runResolver(
    workflow,
    '',
    SCRIPTED_DRIVER,
    JSON.stringify(given.pr),
    given.answers,
    calls,
    verdictFile,
  );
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

const RESOLVER_BREAKS: Record<string, [(yaml: string) => string, string]> = {
  'that reads Claude by its login alone': [
    (yaml) =>
      yaml.replace(
        'if not _is(user, CLAUDE) or MENTION_MARKER.search(body):',
        'if user.get("login") != "claude[bot]" or MENTION_MARKER.search(body):',
      ),
    'an account named claude[bot] with another id approves this head',
  ],
  'that reads a verdict in a comment of the @claude bot': [
    (yaml) =>
      yaml.replace('if not _is(user, CLAUDE) or MENTION_MARKER.search(body):', 'if not _is(user, CLAUDE):'),
    'Claude blocks this head, then the @claude bot approves it later with the link of the review run',
  ],
  'that reads Claude without its type': [
    (yaml) =>
      yaml.replace(
        'CLAUDE = {"login": "claude[bot]", "id": 209825114, "type": "Bot"}',
        'CLAUDE = {"login": "claude[bot]", "id": 209825114}',
      ),
    'a user named claude[bot] approves this head',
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
