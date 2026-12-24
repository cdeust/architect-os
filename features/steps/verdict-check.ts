import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { CASES } from '../../tools/workflow-programs/features/steps/cases.js';
import {
  HEAD,
  MERGED,
  type Scenario,
  baseScenario,
} from '../../tools/workflow-programs/features/steps/fixtures.js';
import {
  type Ended,
  type Job,
  MERGED_IN_GIT,
  type Played,
  type Results,
  type Step,
  chain,
  contextOf,
  copyWith,
  jobsOf,
  mergedBy,
  play,
  postedBy,
  startedBy,
} from '../support/merge-chain.js';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * The check of the verdict and the merge after it (features/descriptive/verdict-check.feature;
 * docs/design/journal/407.md): the shape of the jobs of pipeline-after-merge.yml that run a program or start a run, the
 * conditions of its jobs, and whole runs of the chain.
 */
const text = (world: Parameters<typeof stored>[0]): string =>
  stored<{ text: string }>(world, 'workflow').text;

// ---------------------------------------------------------------------------------------------------------------
// The shape of the three jobs that run a program, and of the one that starts a new run (docs/design/journal/430.md).

const KEY = '${{ secrets.AOS_VERDICT_APP_PRIVATE_KEY }}';
const MINT = 'actions/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc';

/** What the four jobs begin with: the programs of the commit GitHub serves the workflow from, and Node. */
const programs = (more = ''): Step[] => [
  {
    name: 'Checkout the programs of the merge chain',
    uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    with: {
      ref: '${{ github.sha }}',
      'fetch-depth': 1,
      'persist-credentials': false,
      'sparse-checkout': `/.nvmrc\n${more}/rattle/tables/\n/tools/workflow-programs/\n`,
      'sparse-checkout-cone-mode': false,
    },
  },
  {
    name: 'Setup Node.js',
    uses: 'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
    with: { 'node-version-file': '.nvmrc', 'package-manager-cache': false },
  },
];
const start = (program: string): string => `node tools/workflow-programs/src/cli.ts ${program}`;
const resolved = (output: string): string => `\${{ needs.resolve.outputs.${output} }}`;
const DECIDED = {
  DECISION: resolved('decision'),
  PR_NUMBER: resolved('pr_number'),
  HEAD_SHA: resolved('head_sha'),
  REVIEW: resolved('review'),
};
const written = (step: string, names: string[]): Record<string, string> =>
  Object.fromEntries(names.map((name) => [name, `\${{ steps.${step}.outputs.${name} }}`]));

/**
 * Each job as decided, its time limit included: without one, a call that never answers holds a job for the six hours
 * GitHub gives it. Its condition is played below, and features/descriptive/workflows.feature holds its runner.
 */
const SHAPES: Record<string, Job> = {
  resolve: {
    'timeout-minutes': 5,
    permissions: { contents: 'read', 'pull-requests': 'read', actions: 'read', attestations: 'read' },
    outputs: written('resolve', [
      'decision',
      'merge',
      'pr_number',
      'head_sha',
      'review',
      'proved_surface',
      'tested_sha',
      'run_tests',
      'settled',
    ]),
    steps: [
      ...programs(),
      {
        name: 'Decide on the pull request of the completed run',
        id: 'resolve',
        env: { GH_TOKEN: '${{ github.token }}' },
        run: start('resolve'),
      },
    ],
  },
  verdict: {
    needs: 'resolve',
    'timeout-minutes': 5,
    environment: 'verdict',
    permissions: { contents: 'read', 'pull-requests': 'read', actions: 'read' },
    outputs: written('post', ['posted', 'settled']),
    steps: [
      ...programs(),
      {
        name: 'Mint the installation token, checks only',
        id: 'token',
        uses: MINT,
        with: {
          'client-id': '${{ vars.AOS_VERDICT_APP_CLIENT_ID }}',
          'private-key': KEY,
          'permission-checks': 'write',
        },
      },
      {
        name: 'Post the check of the verdict',
        id: 'post',
        env: {
          GH_TOKEN: '${{ github.token }}',
          CHECKS_TOKEN: '${{ steps.token.outputs.token }}',
          ...DECIDED,
        },
        run: start('verdict'),
      },
    ],
  },
  merge: {
    needs: ['resolve', 'verdict'],
    concurrency: { group: 'merge-into-main', queue: 'max' },
    'timeout-minutes': 5,
    permissions: { contents: 'write', 'pull-requests': 'read', actions: 'read' },
    outputs: written('merge', ['tested_sha', 'run_tests', 'pr_number', 'again', 'settled']),
    steps: [
      ...programs('/rattle/surface.py\n'),
      {
        name: 'Merge the head into main as it is now, in git alone',
        id: 'merged',
        if: "needs.resolve.outputs.decision == 'approve' && github.run_attempt == 1",
        env: { GH_TOKEN: '${{ github.token }}', HEAD_SHA: resolved('head_sha') },
        run: MERGED_IN_GIT,
      },
      {
        name: 'Merge the pull request, its head pinned',
        id: 'merge',
        env: {
          GH_TOKEN: '${{ github.token }}',
          ...DECIDED,
          RUN_SURFACE: '${{ steps.merged.outputs.run_surface }}',
          PROVED_SURFACE: resolved('proved_surface'),
          MAIN_SURFACE: '${{ steps.merged.outputs.main_surface }}',
          MERGED_SURFACE: '${{ steps.merged.outputs.merged_surface }}',
          TESTED_SHA: resolved('tested_sha'),
          RUN_TESTS: resolved('run_tests'),
        },
        run: start('merge'),
      },
    ],
  },
  'decide-again': {
    needs: ['resolve', 'verdict', 'merge', 'test', 'close-issues'],
    'timeout-minutes': 150,
    permissions: { contents: 'read', actions: 'write' },
    steps: [
      ...programs(),
      {
        name: 'Start a new run of this file, as main has it then',
        env: { GH_TOKEN: '${{ github.token }}', NEEDS: '${{ toJSON(needs) }}' },
        run: start('again'),
      },
    ],
  },
};

function assertShapes(workflow: string): void {
  const jobs = jobsOf(workflow);
  for (const [name, shape] of Object.entries(SHAPES)) {
    const { if: _condition, 'runs-on': _runner, ...job } = jobs[name] as Job & Record<string, unknown>;
    assert.deepEqual(job, shape, `the job ${name} is not as journal 407 decided it`);
  }
}

Then('its jobs resolve, verdict, merge and decide-again are as journal 407 decided them', function () {
  assertShapes(text(this));
});

/** Where each job comes among those that check out: the nth occurrence of a text the four share. */
const ORDER: Record<string, number> = { resolve: 1, verdict: 2, merge: 3, 'decide-again': 4 };
const shared = (find: string, replace: string) => (yaml: string, job: string) =>
  copyWith(yaml, find, replace, ORDER[job]);
const once = (find: string, replace: string) => (yaml: string) => copyWith(yaml, find, replace);
const EXTRA = "      - name: Another step\n        run: 'true'\n";
const MINT_STEP = '      - name: Mint the installation token, checks only\n';
const POST_STEP = '      - name: Post the check of the verdict\n';
const VERDICT_RIGHTS =
  '      contents: read # the checkout\n      pull-requests: read # the pull request\n      actions: read';

/** The step of each job that says how the job ended. */
const STEP_OF: Record<string, string> = { resolve: 'resolve', verdict: 'post', merge: 'merge' };

const SHAPE_BREAKS: Record<string, (yaml: string, job: string) => string> = {
  'checks out the head of the run that woke it': shared(
    'ref: ${{ github.sha }}',
    'ref: ${{ github.event.workflow_run.head_sha }}',
  ),
  'checks out the branch of the run that woke it': shared(
    'ref: ${{ github.sha }}',
    'ref: ${{ github.event.workflow_run.head_branch }}',
  ),
  'checks out no commit it names': shared('          ref: ${{ github.sha }}\n', ''),
  'keeps the credentials of the checkout': shared('          persist-credentials: false\n', ''),
  'checks out with the action at a tag': shared(
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    'actions/checkout@v7',
  ),
  'checks out the whole repository': (yaml, job) => {
    const [head = '', ...rest] = yaml.split(/ {10}sparse-checkout: \|\n(?: {12}\/.+\n)+/);
    assert.equal(rest.length, 4, 'the four jobs no longer check out a part of the repository each');
    const lists = [...yaml.matchAll(/ {10}sparse-checkout: \|\n(?: {12}\/.+\n)+/g)].map(([list]) => list);
    const joined = (kept: string[]): string => rest.reduce((text, part, at) => text + kept[at] + part, head);
    return joined(lists.map((list, at) => (at + 1 === ORDER[job] ? '' : list)));
  },
  'restores a cache of packages': shared('package-manager-cache: false', 'package-manager-cache: true'),
  'installs the packages': shared(
    '          package-manager-cache: false\n',
    '          package-manager-cache: false\n      - run: npm ci\n',
  ),
  'has no time limit': (yaml, job) => {
    const at = yaml.indexOf('    timeout-minutes: ', yaml.indexOf(`\n  ${job}:\n`));
    return yaml.slice(0, at) + yaml.slice(yaml.indexOf('\n', at) + 1);
  },
  'may write the contents': once('contents: read # the checkout', 'contents: write # the checkout'),
  'may write the pull requests': (yaml, job) =>
    job === 'resolve'
      ? copyWith(yaml, 'pull-requests: read #', 'pull-requests: write #')
      : copyWith(yaml, 'pull-requests: read #', 'pull-requests: write #', ORDER[job]),
  'names no environment': once('    environment: verdict\n', ''),
  'runs in another environment': once('    environment: verdict\n', '    environment: delivery\n'),
  'may write the runs of the workflows': once(
    VERDICT_RIGHTS,
    VERDICT_RIGHTS.replace('actions: read', 'actions: write'),
  ),
  'mints with the action at a tag': once(MINT, 'actions/create-github-app-token@v3'),
  'mints a token that may write the contents': once(
    '          permission-checks: write\n',
    '          permission-checks: write\n          permission-contents: write\n',
  ),
  'mints a token with every right of the App': once('          permission-checks: write\n', ''),
  'keeps its token after the job': once(
    '          permission-checks: write\n',
    '          permission-checks: write\n          skip-token-revoke: true\n',
  ),
  'has a step between the token and the post': once(POST_STEP, EXTRA + POST_STEP),
  'mints the token before its program is in place': (yaml) => {
    const at = yaml.indexOf(MINT_STEP);
    const mint = yaml.slice(at, yaml.indexOf(POST_STEP));
    const without = copyWith(yaml, mint, '');
    const checkout = '      - name: Checkout the programs of the merge chain\n';
    return copyWith(without, checkout, mint + checkout, ORDER['verdict']);
  },
  'puts the key of the App in a variable': once(
    '          CHECKS_TOKEN: ${{ steps.token.outputs.token }}\n',
    `          CHECKS_TOKEN: \${{ steps.token.outputs.token }}\n          APP_KEY: ${KEY}\n`,
  ),
  'posts with GITHUB_TOKEN': once(
    'CHECKS_TOKEN: ${{ steps.token.outputs.token }}',
    'CHECKS_TOKEN: ${{ github.token }}',
  ),
  'reads with the token of the App': once(
    'GH_TOKEN: ${{ github.token }}\n          CHECKS_TOKEN:',
    'GH_TOKEN: ${{ steps.token.outputs.token }}\n          CHECKS_TOKEN:',
  ),
  'says it posted whatever its post did': once('posted: ${{ steps.post.outputs.posted }}', "posted: 'true'"),
  'puts the decision in its command': once(
    start('verdict'),
    `${start('verdict')} \${{ needs.resolve.outputs.decision }}`,
  ),
  'reads the token of the App': once(
    'GH_TOKEN: ${{ github.token }}\n          DECISION:',
    'GH_TOKEN: ${{ needs.verdict.outputs.token }}\n          DECISION:',
  ),
  'passes on the head as the tested commit': once(
    'TESTED_SHA: ${{ needs.resolve.outputs.tested_sha }}',
    'TESTED_SHA: ${{ needs.resolve.outputs.head_sha }}',
  ),
  'checks out no table of the decisions': shared('            /rattle/tables/\n', ''),
  'merges beside another merge': once(
    '    concurrency:\n      group: merge-into-main\n      queue: max\n',
    '',
  ),
  'loses its place to a later merge': once('      queue: max\n', ''),
  'merges on no proof': once('          PROVED_SURFACE: ${{ needs.resolve.outputs.proved_surface }}\n', ''),
  'takes the proved decisions for those of main': once(
    'MAIN_SURFACE: ${{ steps.merged.outputs.main_surface }}',
    'MAIN_SURFACE: ${{ needs.resolve.outputs.proved_surface }}',
  ),
  'merges what the gate proved, whatever git makes of it': once(
    'MERGED_SURFACE: ${{ steps.merged.outputs.merged_surface }}',
    'MERGED_SURFACE: ${{ needs.resolve.outputs.proved_surface }}',
  ),
  'makes the merge in reach of the modules of its directory': once(
    'python3 -I rattle/surface.py merged',
    'python3 rattle/surface.py merged',
  ),
  'goes on when git does not make the merge': once(
    '        id: merged\n',
    '        id: merged\n        continue-on-error: true\n',
  ),
  'takes the decisions of main for its own': once(
    'RUN_SURFACE: ${{ steps.merged.outputs.run_surface }}',
    'RUN_SURFACE: ${{ steps.merged.outputs.main_surface }}',
  ),
  'does not say that a new run decides': once('      again: ${{ steps.merge.outputs.again }}\n', ''),
  'does not say that it refuses': (yaml, job) =>
    copyWith(yaml, `      settled: \${{ steps.${STEP_OF[job]}.outputs.settled }}\n`, ''),
  'says that it refuses whatever stopped it': (yaml, job) =>
    copyWith(yaml, `settled: \${{ steps.${STEP_OF[job]}.outputs.settled }}`, "settled: 'true'"),
  'is not told what the jobs came to': once('          NEEDS: ${{ toJSON(needs) }}\n', ''),
  'is told of one job alone': once('toJSON(needs)', 'toJSON(needs.merge)'),
  'starts nothing': once(
    'actions: write # the start of the new run',
    'actions: read # the start of the new run',
  ),
  'may merge too': once(
    'contents: read # the checkout\n      actions: write # the start',
    'contents: write # the checkout\n      actions: write # the start',
  ),
  'reads no review': (yaml) =>
    copyWith(yaml, '          REVIEW: ${{ needs.resolve.outputs.review }}\n', '', 2),
};

Then(
  'a copy whose job {word} {string} is not as journal 407 decided it',
  function (job: string, kind: string) {
    const breakIt = SHAPE_BREAKS[kind];
    assert.ok(breakIt !== undefined, `no broken copy named "${kind}"`);
    assertShapes(text(this));
    const broken = breakIt(text(this), job);
    assert.throws(
      () => assertShapes(broken),
      (error: Error) =>
        error instanceof assert.AssertionError && error.message.startsWith(`the job ${job} is not as`),
    );
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The conditions of the jobs after the resolver.

/**
 * How the job verdict ended, by the words of the tables, and whether it says it posted: a job that fails or is
 * cancelled after its post (the revocation of its token, its time limit) says so; a stale decision ends in success
 * without it.
 */
const VERDICT_ENDS: Record<string, Ended> = {
  success: { result: 'success', outputs: { posted: 'true' } },
  'success, posting nothing': { result: 'success', outputs: { posted: '' } },
  failure: { result: 'failure', outputs: { posted: '' } },
  'failure, after posting': { result: 'failure', outputs: { posted: 'true' } },
  cancelled: { result: 'cancelled', outputs: { posted: '' } },
  'cancelled, after posting': { result: 'cancelled', outputs: { posted: 'true' } },
  skipped: { result: 'skipped', outputs: {} },
};

/** The jobs that run after the resolver for a row of the table: what it wrote, the attempt, the jobs kept. */
async function after(workflow: string, row: Record<string, string>): Promise<string> {
  const decision = row['decision'] === 'none (a wait)' ? '' : (row['decision'] ?? '');
  const tests = row['tests'] ?? '';
  const outputs: Record<string, string> =
    decision === '' ? {} : { decision, merge: row['merge'] ?? '', pr_number: '7', head_sha: HEAD };
  if (decision === 'already-merged') Object.assign(outputs, { tested_sha: MERGED, run_tests: tests });
  const ends = (name: string, result: string): Ended => {
    if (name === 'verdict') {
      const ended = VERDICT_ENDS[result];
      assert.ok(ended !== undefined, `no ending of the job verdict named "${result}"`);
      return ended;
    }
    // `again`: what decides changed on main, so the merge wrote that and nothing else.
    const merged: Record<string, string> =
      tests === 'again' ? { again: 'true' } : { tested_sha: MERGED, run_tests: tests, pr_number: '7' };
    return { result, outputs: name === 'merge' ? merged : {} };
  };
  const kept: Results = { resolve: { result: row['resolve ends'] ?? '', outputs } };
  for (const word of (row['kept from the attempt before'] ?? '').split(' ').filter(Boolean)) {
    const [name, result] = word.split(':') as [string, string];
    kept[name] = ends(name, result);
  }
  const last = Object.fromEntries((row['a later job ends'] ?? '').split(' ').map((word) => word.split(':')));
  const { ran } = await chain(workflow, { run_attempt: row['attempt'] }, kept, (name) =>
    ends(name, (name === 'verdict' ? row['verdict ends'] : (last[name] as string | undefined)) || 'success'),
  );
  return ran.join(' ') || 'none';
}

Then('after the resolver, the jobs that run are:', async function (table: DataTable) {
  for (const row of table.hashes()) {
    assert.equal(await after(text(this), row), row['jobs that run'], JSON.stringify(row));
  }
});

const POSTED = "\n          && needs.verdict.result == 'success' && needs.verdict.outputs.posted == 'true')";
const ON_A_RERUN = "\n        || (github.run_attempt != 1 && needs.resolve.outputs.decision != '')";
const CHAIN_BREAKS: Record<string, (yaml: string) => string> = {
  'whose verdict posts on a re-run': once(
    '    if: >-\n      github.run_attempt == 1\n      && (',
    '    if: >-\n      (',
  ),
  'whose verdict posts on any decision': once(
    "(needs.resolve.outputs.decision == 'approve' || needs.resolve.outputs.decision == 'block')",
    "needs.resolve.outputs.decision != 'already-merged'",
  ),
  'whose verdict posts nothing while the merge waits': once(
    "(needs.resolve.outputs.decision == 'approve' || needs",
    "((needs.resolve.outputs.decision == 'approve' && needs.resolve.outputs.merge == 'true') || needs",
  ),
  'whose verdict runs whatever the resolver ended': once(
    '    if: >-\n      github.run_attempt == 1\n',
    '    if: >-\n      !cancelled() && github.run_attempt == 1\n',
  ),
  'whose merge does not wait for the verdict': once(POSTED, ')'),
  'whose merge runs on a block': once(
    "(needs.resolve.outputs.decision == 'approve' && needs.resolve.outputs.merge == 'true'\n          && ",
    '(',
  ),
  'whose merge runs while the merge waits': once(" && needs.resolve.outputs.merge == 'true'\n", '\n'),
  'whose merge is skipped on a re-run': once(ON_A_RERUN, ''),
  'whose merge runs on a re-run of a wait': once(ON_A_RERUN, '\n        || github.run_attempt != 1'),
  'whose merge runs on a re-run of an approval alone': once(
    ON_A_RERUN,
    ON_A_RERUN.replace("decision != ''", "decision == 'approve'"),
  ),
  'whose merge runs unless the verdict failed': once(
    "needs.verdict.result == 'success'",
    "needs.verdict.result != 'failure'",
  ),
  'whose merge runs though nothing was posted': once(" && needs.verdict.outputs.posted == 'true'", ''),
  'whose merge runs whatever the verdict ended': once("needs.verdict.result == 'success' && ", ''),
  'whose merge runs whatever the resolver ended': once(
    "      !cancelled()\n      && needs.resolve.result == 'success'\n      && ((",
    '      !cancelled()\n      && ((',
  ),
  'whose merge needs the resolver alone': once('    needs: [resolve, verdict]\n', '    needs: resolve\n'),
  'whose merge has no function of status': once(
    '    needs: [resolve, verdict]\n    if: >-\n      !cancelled()\n      && ',
    '    needs: [resolve, verdict]\n    if: >-\n      ',
  ),
  'whose close-issues follows the resolver': once(
    "  close-issues:\n    needs: merge\n    if: >-\n      !cancelled()\n      && needs.merge.result == 'success'\n      && needs.merge.outputs.pr_number",
    "  close-issues:\n    needs: resolve\n    if: >-\n      !cancelled()\n      && needs.resolve.result == 'success'\n      && needs.resolve.outputs.pr_number",
  ),
  'whose decide-again leaves a merge that asks for it': once(
    "(needs.merge.outputs.again == 'true'\n        || ",
    '(',
  ),
  'whose decide-again leaves a job that failed': once("\n        || contains(needs.*.result, 'failure')", ''),
  'whose decide-again leaves a job without a machine': once(
    "\n        || contains(needs.*.result, 'cancelled')",
    '',
  ),
  'whose decide-again runs after a job skipped': once(
    "contains(needs.*.result, 'cancelled')",
    "contains(needs.*.result, 'skipped')",
  ),
  'whose decide-again follows the merge alone': once(
    '  decide-again:\n    needs: [resolve, verdict, merge, test, close-issues]\n',
    '  decide-again:\n    needs: merge\n',
  ),
  'whose decide-again has no function of status': once(
    '    needs: [resolve, verdict, merge, test, close-issues]\n    if: >-\n      !cancelled()\n      && ',
    '    needs: [resolve, verdict, merge, test, close-issues]\n    if: >-\n      ',
  ),
  'whose test has no function of status': once(
    '  test:\n    needs: merge\n    if: >-\n      !cancelled()\n      && ',
    '  test:\n    needs: merge\n    if: >-\n      ',
  ),
  'whose close-issues has no function of status': once(
    '  close-issues:\n    needs: merge\n    if: >-\n      !cancelled()\n      && ',
    '  close-issues:\n    needs: merge\n    if: >-\n      ',
  ),
};

/** What a copy does on a row: the jobs that run, or that its condition reads a job it does not need. */
async function acted(workflow: string, row: Record<string, string>): Promise<string> {
  try {
    return await after(workflow, row);
  } catch (error) {
    assert.match((error as Error).message, /which the job does not need/);
    return 'a condition GitHub refuses';
  }
}

Then(
  'a copy {string} does not run the jobs the committed one runs:',
  async function (kind: string, table: DataTable) {
    const breakIt = CHAIN_BREAKS[kind];
    assert.ok(breakIt !== undefined, `no broken chain named "${kind}"`);
    const broken = breakIt(text(this));
    const differing: string[] = [];
    for (const row of table.hashes()) {
      assert.equal(await after(text(this), row), row['jobs that run'], JSON.stringify(row));
      if ((await acted(broken, row)) !== row['jobs that run']) differing.push(JSON.stringify(row));
    }
    assert.notDeepEqual(differing, [], `the copy ${kind} runs the jobs the committed one runs on every row`);
  },
);

// ---------------------------------------------------------------------------------------------------------------
// Whole runs of the chain.

/** The changes a situation names: one case of the programs, or several joined by ` + `, in that order. */
const changesOf = (situation: string): ((scenario: Scenario) => void)[] =>
  situation.split(' + ').map((name) => {
    const change = CASES[name];
    assert.ok(change !== undefined, `no case of tools/workflow-programs named "${name}"`);
    return change;
  });

function scenarioOf(situation: string): Scenario {
  const scenario = baseScenario();
  for (const change of changesOf(situation)) change(scenario);
  return scenario;
}

const policyOf = ({ reviewRequired }: Scenario) =>
  reviewRequired === undefined ? {} : { policy: { reviewRequired } };

When('the chain runs on {string}', async function (situation: string) {
  const scenario = scenarioOf(situation);
  this.state['github'] = contextOf(scenario);
  this.state['played'] = await play(text(this), scenario, policyOf(scenario));
});

When(
  'the chain runs on {string}, and {string} comes before its job {word}',
  async function (situation: string, meanwhile: string, job: string) {
    const scenario = scenarioOf(situation);
    this.state['played'] = await play(text(this), scenario, policyOf(scenario), {
      [job]: (now) => changesOf(meanwhile).forEach((change) => change(now)),
    });
  },
);

When(
  'the chain runs on {string}, and GitHub cancels its job {word}',
  async function (situation: string, job: string) {
    const scenario = scenarioOf(situation);
    this.state['played'] = await play(text(this), scenario, policyOf(scenario), {}, { [job]: 'cancelled' });
  },
);

/** The last word of the last program that decided: its error, or the last line of its log. */
const lastWord = ({ programs }: Played): string => {
  const { 'decide-again': _after, ...deciding } = programs;
  const last = Object.values(deciding).at(-1);
  return last?.stderr.at(-1) ?? last?.stdout.at(-1) ?? '';
};

Then(
  'it posts {string}, merges {string}, runs the jobs {string}, starts {string} and ends saying {string}',
  function (posts: string, merges: string, jobs: string, starts: string, says: string) {
    const played = stored<Played>(this, 'played');
    assert.deepEqual(
      {
        posts: postedBy(played),
        merges: mergedBy(played) ? 'yes' : 'no',
        jobs: played.ran.join(' '),
        starts: startedBy(played),
        says: lastWord(played),
      },
      { posts, merges, jobs, starts, says },
    );
  },
);

// ---------------------------------------------------------------------------------------------------------------
// What wakes the resolver again: the events of a pull request that start a run of a workflow whose completion it
// waits for, directly or through a chain of workflow_run.

interface Triggered {
  name?: string;
  on?: Record<string, { types?: string[]; workflows?: string[] } | null>;
}

/** By default a pull_request workflow runs on opened, synchronize and reopened ("Events that trigger workflows"). */
const PULL_REQUEST_DEFAULT = ['opened', 'synchronize', 'reopened'];

function wakers(): string[][] {
  const directory = join(ROOT, '.github/workflows');
  const read = readdirSync(directory)
    .filter((file) => file.endsWith('.yml'))
    .map((file) => ({ file, on: parse(readFileSync(join(directory, file), 'utf8')) as Triggered }));
  const found: string[][] = [];
  const walk = (names: string[]): void => {
    for (const { file, on } of read.filter((each) => names.includes(each.on.name ?? ''))) {
      for (const event of ['pull_request', 'pull_request_review']) {
        if (event in (on.on ?? {}))
          found.push([file, event, (on.on?.[event]?.types ?? PULL_REQUEST_DEFAULT).join(' ')]);
      }
      walk(on.on?.['workflow_run']?.workflows ?? []);
    }
  };
  walk(
    read.find(({ file }) => file === 'pipeline-after-merge.yml')?.on.on?.['workflow_run']?.workflows ?? [],
  );
  return found.sort();
}

Then('the events of a pull request that wake the resolver again are:', function (table: DataTable) {
  assert.deepEqual(wakers(), table.raw().sort());
});
