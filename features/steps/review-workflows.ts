import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { runAfterMerge } from '../../tools/workflow-programs/features/steps/after-merge.js';
import { IssuesGitHub } from '../../tools/workflow-programs/features/steps/issues-github.js';
import {
  HEAD,
  type Json,
  MERGED,
  MERGED_AT,
  PUSH_RUNS,
  type Scenario,
  askedAgain,
  baseScenario,
  page,
  pullRequest,
  reviewRun,
} from '../../tools/workflow-programs/features/steps/fixtures.js';
import {
  type Job,
  type Played,
  givenTo,
  jobsOf,
  mergedBy,
  play,
  postedBy,
  runs,
} from '../support/merge-chain.js';
import { Then, When, stored } from './helpers.js';

/**
 * The two workflows copied from cdeust/Cortex, as far as this repository proves them: the merge chain of
 * pipeline-after-merge.yml, played through its YAML over a GitHub in memory (features/support/merge-chain.ts), and the
 * prompt of claude-review.yml. Since journal §201 the verdict is read from the review run of the default branch's file,
 * never from a comment (Cortex ADR-1130 bound it to the run; the run itself now carries it). What the programs of the
 * chain decide on each answer of GitHub is judged by tools/workflow-programs/features (journal §407).
 */
interface Loaded {
  path: string;
  text: string;
}

const text = (world: Parameters<typeof stored>[0]): string => stored<Loaded>(world, 'workflow').text;

/**
 * The jobs after the merge: close-issues, on the numbers of the pull requests that were merged, and test, which dispatches
 * the push entry of the gate on each merge commit that is to be tested: those of this run, and those that the resolver
 * found merged by a run before it. When each job runs is played by verdict-check.feature.
 */
function assertAfterMerge(workflow: string): void {
  const job = (name: string) => workflow.split(`\n  ${name}:\n`)[1]?.split('\n    runs-on:')[0] ?? '';
  assert.ok(
    job('close-issues').includes(
      "&& (needs.resolve.outputs.merged_numbers != '' || needs.merge.outputs.pr_number != '')",
    ),
    'close-issues runs without a number',
  );
  assert.ok(
    job('test').includes(
      "&& (needs.resolve.outputs.untested_shas != '' || needs.merge.outputs.tested_sha != '')",
    ),
    'test runs without a commit',
  );
  assert.deepEqual(
    Object.entries(jobsOf(workflow)).map(([name, { needs }]) => [name, needs]),
    [
      ['resolve', undefined],
      ['verdict', 'resolve'],
      ['merge', ['resolve', 'verdict']],
      ['test', ['resolve', 'merge']],
      ['close-issues', ['resolve', 'merge']],
      ['decide-again', ['resolve', 'verdict', 'merge', 'test', 'close-issues']],
    ],
    'the jobs of the chain do not follow one another as decided',
  );
}

Then('its jobs after the merge run on what the merge wrote, and on nothing else', function () {
  assertAfterMerge(text(this));
});

/** The job test of pipeline-after-merge.yml from its permissions on: the program `test` of `github.sha`, on each commit. */
const TEST_JOB = [
  '    permissions:',
  '      contents: read # the checkout',
  '      actions: write # the runs of the gate, and the start of one',
  '    outputs:',
  '      settled: ${{ steps.test.outputs.settled }}',
  '    steps:',
  '      - name: Checkout the programs of the merge chain',
  '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  '        with:',
  '          ref: ${{ github.sha }}',
  '          fetch-depth: 1',
  '          persist-credentials: false',
  '          sparse-checkout: |',
  '            /.nvmrc',
  '            /rattle/tables/',
  '            /tools/workflow-programs/',
  '          sparse-checkout-cone-mode: false',
  '      - name: Setup Node.js',
  '        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0',
  '        with:',
  '          node-version-file: .nvmrc',
  '          package-manager-cache: false',
  '      - name: Dispatch the gate on the merge commit',
  '        id: test',
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  '          TESTED_SHAS: ${{ needs.resolve.outputs.untested_shas }} ${{ needs.merge.outputs.tested_sha }}',
  '        run: node tools/workflow-programs/src/cli.ts test',
  '',
].join('\n');

function assertDispatchesTheGate(workflow: string): void {
  assertAfterMerge(workflow);
  const job = workflow.split('\n  test:\n')[1]?.split('\n  # ')[0] ?? '';
  assert.ok(
    job.endsWith(TEST_JOB),
    'the job test does not dispatch gate-push.yml on main with the merge commit alone',
  );
}

Then(
  'its job test dispatches the push entry of the gate on the merge commit, with no other permission',
  function () {
    assertDispatchesTheGate(text(this));
  },
);

/** The program of the job test, on commits that the gate did not judge. */
When('its job test is given the commits {string}', async function (commits: string) {
  const gitHub = new IssuesGitHub();
  const { code } = await runAfterMerge('test', gitHub, { TESTED_SHAS: commits });
  this.state['dispatched'] = { status: code, writes: gitHub.writes };
});

Then('it ends with {int} and dispatched the gate on {string}', function (code: number, commits: string) {
  const path = '/repos/o/r/actions/workflows/gate-push.yml/dispatches';
  assert.deepEqual(stored(this, 'dispatched'), {
    status: code,
    writes: commits
      .split(' ')
      .filter(Boolean)
      .map((sha) => `POST ${path} ${JSON.stringify({ ref: 'main', inputs: { sha } })}`),
  });
});

/** A copy with the first such text of the job test replaced. */
const ofTest = (yaml: string, find: string, replace: string): string => {
  const at = yaml.indexOf(find, yaml.indexOf('\n  test:\n'));
  return yaml.slice(0, at) + replace + yaml.slice(at + find.length);
};
const AFTER_BREAKS: Record<string, (yaml: string) => string> = {
  'without the job test': (yaml) =>
    yaml.replace(/\n {2}test:\n[\s\S]*?(?=\n {2}# GitHub does not close)/, '\n'),
  'whose test runs whatever the resolver wrote': (yaml) =>
    yaml.replace(
      "\n      && (needs.resolve.outputs.untested_shas != '' || needs.merge.outputs.tested_sha != '')",
      '',
    ),
  'whose test leaves the commits of a lost run': (yaml) =>
    yaml.replace('TESTED_SHAS: ${{ needs.resolve.outputs.untested_shas }} ', () => 'TESTED_SHAS: '),
  'whose test and issues follow the merge alone': (yaml) =>
    yaml.replaceAll('    needs: [resolve, merge]\n', '    needs: merge\n'),
  'whose test runs another program': (yaml) => yaml.replace('src/cli.ts test\n', 'src/cli.ts again\n'),
  'whose test runs the programs of the pull request': (yaml) =>
    ofTest(yaml, 'ref: ${{ github.sha }}', 'ref: ${{ github.event.workflow_run.head_sha }}'),
  'whose test can write the contents': (yaml) =>
    ofTest(yaml, '      contents: read # the checkout\n', '      contents: write\n'),
  'whose test does not say that it is settled': (yaml) =>
    ofTest(yaml, '    outputs:\n      settled: ${{ steps.test.outputs.settled }}\n', ''),
};

Then('a copy of pipeline-after-merge.yml {} is rejected', function (kind: string) {
  const breakIt = AFTER_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken copy named "${kind}"`);
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  assert.throws(() => assertDispatchesTheGate(broken));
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

const OLDER = '2'.repeat(40);
const OPEN_PR = pullRequest();
const MERGED_PR = {
  ...OPEN_PR,
  state: 'closed',
  merged: true,
  merged_at: MERGED_AT,
  merge_commit_sha: MERGED,
};
/** A review run of the head given; its title names what it reviewed. */
const reviewOf = (id: number, head = HEAD, changed: Record<string, unknown> = {}) => ({
  ...reviewRun(id, { display_title: `PR Review feature ${head}`, ...changed }),
  id,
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
 * The answers of GitHub for a pull request with the review runs given, each with the jobs given; the owner approved its
 * head unless other reviews are given.
 */
function reviewed(
  given: [object & { id: number }, object][],
  decisions: object[] = [decision()],
): Record<string, unknown> {
  return {
    [page('/pulls/7/reviews')]: decisions,
    [page(`/actions/artifacts?name=claude-review-of-${HEAD}`)]: {
      artifacts: given.map(([{ id }]) => ({ workflow_run: { id } })),
    },
    ...Object.fromEntries(
      given.flatMap(([run, jobs]) => [
        [`GET /repos/o/r/actions/runs/${run.id}`, run],
        [page(`/actions/runs/${run.id}/jobs`), jobs],
      ]),
    ),
  };
}

const gatePushRuns = (given: object[]) => ({ [PUSH_RUNS]: { workflow_runs: given } });
const mainRun = (
  event: string,
  path = '.github/workflows/gate-push.yml',
  status = 'completed',
  conclusion: string | null = 'success',
) => ({
  event,
  path,
  head_sha: MERGED,
  head_branch: 'main',
  status,
  conclusion,
  display_title: event === 'push' ? 'a change (#7)' : `gate of ${MERGED}`,
});

/** Claude approves this head, and GitHub lists these reviews of the pull request. */
const decided = (decisions: object[], pr: Json = OPEN_PR) => ({
  pr,
  answers: reviewed([[reviewOf(11), verdictJobs(['Verdict approve'])]], decisions),
});

const SITUATIONS: Record<string, { pr: Json; answers: Record<string, unknown> }> = {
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
        [[reviewOf(11), verdictJobs(['Verdict approve'])]],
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
    answers: reviewed([[reviewOf(11), verdictJobs(['Verdict approve'])]]),
  },
  'Claude blocks this head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewOf(11), verdictJobs(['Verdict block'])]]),
  },
  'Claude approved this head, then blocks it in a later review': {
    pr: OPEN_PR,
    answers: reviewed([
      [reviewOf(11), verdictJobs(['Verdict approve'])],
      [reviewOf(12), verdictJobs(['Verdict block'])],
    ]),
  },
  'Claude approves in a run of an older head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewOf(11, OLDER), verdictJobs(['Verdict approve'])]]),
  },
  'a run of the review file started by a pull request event approves this head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewOf(11, HEAD, { event: 'pull_request' }), verdictJobs(['Verdict approve'])]]),
  },
  'a run of the review file on another branch approves this head': {
    pr: OPEN_PR,
    answers: reviewed([[reviewOf(11, HEAD, { head_branch: 'feature' }), verdictJobs(['Verdict approve'])]]),
  },
  'a run of another workflow file with the title of a review approves this head': {
    pr: OPEN_PR,
    answers: reviewed([
      [reviewOf(11, HEAD, { path: '.github/workflows/other.yml' }), verdictJobs(['Verdict approve'])],
    ]),
  },
  'a review run of this head ends both steps of the verdict in success': {
    pr: OPEN_PR,
    answers: reviewed([[reviewOf(11), verdictJobs(['Verdict approve', 'Verdict block'])]]),
  },
  'the review of this head published no verdict': {
    pr: OPEN_PR,
    answers: reviewed([[reviewOf(11), verdictJobs([])]]),
  },
  'another job of the review run of this head ends the step of approval in success': {
    pr: OPEN_PR,
    answers: reviewed([[reviewOf(11), verdictJobs(['Verdict approve'], 'Claude review')]]),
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
  'a merged pull request whose commit a dispatched gate run judged red': {
    pr: MERGED_PR,
    answers: gatePushRuns([mainRun('workflow_dispatch', undefined, 'completed', 'failure')]),
  },
  'a merged pull request whose only dispatched gate run was asked for another commit': {
    pr: MERGED_PR,
    answers: gatePushRuns([
      {
        ...mainRun('workflow_dispatch', undefined, 'completed', 'failure'),
        display_title: `gate of ${'9'.repeat(40)}`,
      },
    ]),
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

/**
 * The run of the chain that a completed gate starts, on what GitHub answers in the situation; for a pull request that a
 * run before it merged, the one that `decide-again` starts with the number of that gate.
 */
async function meet(workflow: string, situation: string): Promise<Played> {
  const given = SITUATIONS[situation];
  assert.ok(given !== undefined, `no situation named "${situation}"`);
  const scenario: Scenario = baseScenario();
  if (given.pr['merged'] === true) scenario.event = askedAgain('50');
  scenario.pulls = [given.pr];
  Object.assign(scenario.answers, given.answers);
  return play(workflow, scenario);
}

When('its chain meets a pull request where {string}', async function (situation: string) {
  this.state['played'] = await meet(text(this), situation);
});

Then('the resolver waits with the notice {string}', function (notice: string) {
  const { programs } = stored<Played>(this, 'played');
  assert.deepEqual(
    [programs['resolve']?.code, programs['resolve']?.stdout.at(-1), programs['resolve']?.stderr],
    [0, `::notice title=Merge not made::${notice}`, []],
  );
});

Then('the chain posts {string} and merges nothing', function (posts: string) {
  const played = stored<Played>(this, 'played');
  assert.deepEqual([postedBy(played), mergedBy(played)], [posts, 'none']);
});

Then(
  'the chain merges with the head it checked pinned, and asks for the test of the merge commit',
  function () {
    const played = stored<Played>(this, 'played');
    assert.equal(mergedBy(played), '#7');
    assert.deepEqual(played.done['merge'], {
      result: 'success',
      outputs: { tested_sha: MERGED, pr_number: '7', again: '', settled: '' },
    });
    assert.equal(givenTo(played, 'test', 'TESTED_SHAS'), MERGED);
  },
);

Then(
  'the chain of the merged pull request asks for the test of its commit: {string}',
  function (wanted: string) {
    const played = stored<Played>(this, 'played');
    assert.deepEqual(
      [
        givenTo(played, 'test', 'TESTED_SHAS'),
        givenTo(played, 'close-issues', 'PR_NUMBERS'),
        mergedBy(played),
      ],
      [wanted === 'true' ? MERGED : 'none', '7', 'none'],
    );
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
  'a cancelled run of the gate on a pull request': {
    name: 'gate',
    event: 'pull_request',
    conclusion: 'cancelled',
  },
  'a successful run started by a push': { name: 'gate', event: 'push', conclusion: 'success' },
  'a cancelled run of the review, named by its title': {
    name: REVIEW_RUN_NAME,
    display_title: REVIEW_RUN_NAME,
    event: 'workflow_run',
    conclusion: 'cancelled',
  },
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

/** Whether the job resolve runs on a completed run, its condition decided as GitHub decides it. */
const wakes = (workflow: string, run: Record<string, unknown>): boolean =>
  runs(jobsOf(workflow), 'resolve', { event: { workflow_run: run } }, {});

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

const BY_EVENT = "      || github.event.workflow_run.event == 'workflow_run'\n";
const WAKE_BREAKS: Record<string, (yaml: string) => string> = {
  'tells a review run by its name': (yaml) =>
    yaml.replace(
      BY_EVENT,
      "      || (github.event.workflow_run.event == 'workflow_run' && github.event.workflow_run.name == 'PR Review')\n",
    ),
  'tells a review run by its title': (yaml) =>
    yaml.replace(BY_EVENT, "      || startsWith(github.event.workflow_run.display_title, 'PR Review ')\n"),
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
