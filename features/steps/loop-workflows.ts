// The workflows of the loop on GitHub (features/descriptive/loop-workflows.feature, journal §336 and §350):
// the entry, which the pushed branch holds, holds nothing; the stage, which GitHub serves from the default branch,
// believes only the head of the run and runs the versioned command with the least the token may do.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';

import { assertSpecJob, assertSpecDelivery, type Job } from './loop-jobs.js';
import { assertBuildCaller, assertBuildJob } from './build-jobs.js';

interface Workflow {
  name?: string;
  'run-name'?: string;
  on?: unknown;
  permissions?: unknown;
  concurrency?: unknown;
  jobs: Record<string, Job>;
}

const ENTRY = 'loop-entry.yml';
const STAGE = 'loop-stage.yml';
const GATE = 'gate-push.yml';
const committed = (file: string): string => readFileSync(join(ROOT, '.github/workflows', file), 'utf8');

/** What the entry may be: a trigger on a push of a step branch, with no permission, no secret and no action. */
function assertEntry(text: string): void {
  const doc = parse(text) as Workflow;
  assert.deepEqual(doc.on, { push: { branches: ['step/**'] } }, 'the entry is not the push of a step branch');
  assert.deepEqual(doc.permissions, {}, 'the entry holds a permission');
  // A group keeps one run waiting and cancels the one before it: a later push would drop the entry of a merge.
  assert.equal(doc.concurrency, undefined, 'the entry declares a concurrency group');
  assert.ok(!/\bsecrets\.|id-token/.test(text), 'the entry names a secret or an identity token');
  const jobs = Object.values(doc.jobs);
  assert.equal(jobs.length, 1, 'the entry has more than one job');
  assert.equal(jobs[0]!.permissions, undefined, 'the job of the entry holds a permission');
  for (const step of jobs[0]!.steps ?? []) assert.equal(step.uses, undefined, 'the entry uses an action');
}

/** The resolver dispatches this gate. A human merge runs it on push. */
function assertProbe(job: Job): void {
  const gate = parse(committed(GATE));
  assert.equal(gate.name, 'gate-push');
  assert.ok(gate.on.push.branches.includes('main'));
  assert.ok(gate.on.workflow_dispatch.inputs.sha.required);
  assert.deepEqual(job.permissions, { contents: 'read', actions: 'read' });
  assert.deepEqual(job.outputs, {
    changed: '${{ steps.paths.outputs.changed }}',
    version: '${{ steps.paths.outputs.version }}',
  });
  assert.equal(job.steps?.length, 1);
  assert.equal(job.steps?.[0]?.id, 'paths');
  assert.equal(job.steps?.[0]?.shell, 'bash');
  assert.equal(job.steps?.[0]?.uses, undefined);
  assert.deepEqual(job.steps?.[0]?.env, {
    GH_TOKEN: '${{ github.token }}',
    MERGE_SHA: '${{ github.event.workflow_run.head_sha }}',
  });
  assert.equal(
    job.if?.replace(/\s+/g, ' '),
    [
      "github.repository == 'cdeust/architect-os' && github.ref == 'refs/heads/main'",
      "&& github.event.workflow_run.path == '.github/workflows/gate-push.yml'",
      '&& github.event.workflow_run.head_repository.full_name == github.repository',
      "&& github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.conclusion == 'success'",
      "&& (github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch')",
    ].join(' '),
  );
}

function assertIdentity(job: Job): void {
  const script = job.steps?.[0]?.run;
  assert.ok(script && !script.includes('${{'));
  assert.deepEqual(job, {
    name: "loop / verify Spec identity${{ needs.identity-change.outputs.version && format(' main {0}', needs.identity-change.outputs.version) || '' }}",
    needs: ['decide', 'identity-change'],
    if: job.if,
    'runs-on': 'ubuntu-24.04',
    'timeout-minutes': 2,
    permissions: { 'id-token': 'write' },
    steps: [
      {
        name: 'Verify the Spec federation rule without invoking a model',
        shell: 'bash',
        env: {
          RULE: '${{ secrets.CLAUDE_SPEC_FEDERATION_RULE_ID }}',
          ORGANIZATION: '${{ secrets.ANTHROPIC_ORGANIZATION_ID }}',
          ACCOUNT: '${{ secrets.CLAUDE_SPEC_SERVICE_ACCOUNT_ID }}',
          WORKSPACE: '${{ secrets.CLAUDE_SPEC_WORKSPACE_ID }}',
        },
        run: script,
      },
    ],
  });
  const guard = job.if?.replace(/\s+/g, ' ');
  assert.equal(
    guard,
    [
      "${{ !cancelled() && github.repository == 'cdeust/architect-os' && github.ref == 'refs/heads/main'",
      "&& github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_repository.full_name == github.repository",
      "&& ( (github.event.workflow_run.path == '.github/workflows/loop-entry.yml' && github.event.workflow_run.event == 'push'",
      "&& startsWith(github.event.workflow_run.head_branch, 'step/') && needs.decide.result == 'success'",
      "&& (needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan'",
      "|| (needs.decide.outputs.stage == 'build' && needs.decide.outputs.base_sha == github.sha)) && needs.decide.outputs.execution_sha != ''",
      "&& needs.decide.outputs.intent_source_sha256 != '' && needs.decide.outputs.intent_feature_sha256 != '')",
      "|| (needs.decide.result == 'skipped' && needs.identity-change.result == 'success'",
      "&& needs.identity-change.outputs.changed == 'true') ) }}",
    ].join(' '),
  );
}

/** Only the decision may read the repository and write a check. */
function assertStage(text: string, entry: string): void {
  const doc = parse(text) as Workflow;
  const entryName = (parse(entry) as Workflow).name;
  assert.deepEqual(
    doc.on,
    {
      workflow_run: {
        workflows: [entryName, 'gate-push'],
        types: ['completed'],
        branches: ['main', 'step/**'],
      },
    },
    'the stage waits for another run',
  );
  assert.deepEqual(doc.permissions, {}, 'the stage grants a permission to every job');
  assert.ok(!/pull_request_target|download-artifact/.test(text), 'the stage names what it must not');
  assert.deepEqual(Object.keys(doc.jobs).sort(), [
    'build',
    'decide',
    'deliver-build',
    'deliver-spec',
    'generate-spec',
    'identity-change',
    'spec-identity',
  ]);
  assert.equal(
    doc['run-name'],
    'Loop stage ${{ github.event.workflow_run.head_branch }} ${{ github.event.workflow_run.head_sha }}',
  );
  assert.deepEqual(doc.concurrency, {
    group:
      "loop-stage-${{ github.event.workflow_run.head_repository.full_name }}-${{ github.event.workflow_run.head_branch == 'main' && format('main-{0}-{1}', github.event.workflow_run.head_sha, github.event.workflow_run.conclusion) || github.event.workflow_run.head_branch }}",
    'cancel-in-progress': false,
  });
  assertProbe(doc.jobs['identity-change']!);
  const {
    ['spec-identity']: identity,
    ['generate-spec']: generate,
    ['deliver-spec']: deliver,
    build,
    ['deliver-build']: publish,
    ...other
  } = doc.jobs;
  assertIdentity(identity!);
  assertSpecJob(generate!, other.decide!, identity!);
  assertSpecDelivery(deliver!);
  assertBuildJob(build);
  assertBuildCaller(publish);
  assert.ok(!/\bsecrets\.|id-token/.test(JSON.stringify({ ...doc, jobs: other })));
  const job = other.decide!;
  assert.deepEqual(
    job.permissions,
    { contents: 'read', 'pull-requests': 'read', checks: 'write' },
    'the job holds another permission',
  );
  for (const guard of [
    "workflow_run.event == 'push'",
    "workflow_run.path == '.github/workflows/loop-entry.yml'",
    'workflow_run.head_repository.full_name == github.repository',
  ])
    assert.ok(job.if?.includes(guard), `the job runs without the guard ${guard}`);
  const steps = job.steps ?? [];
  const checkout = steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  assert.deepEqual(
    checkout?.with,
    { ref: '${{ github.sha }}', 'persist-credentials': false },
    'the checkout is not the default branch',
  );
  assert.deepEqual(
    steps.slice(-8, -6).map((step) => step.run),
    [
      './aos -- npm ci --ignore-scripts',
      './aos -- npm exec --no -- tsc -b tools/loop tools/deliver tools/define tools/plan',
    ],
    'build the workspace dependencies after installation and before the decision',
  );
  const last = steps.at(-6)!;
  assert.equal(last.id, 'decision');
  const attempt = {
    STAGE: '${{ steps.decision.outputs.stage }}',
    GITHUB_TOKEN: '${{ github.token }}',
    EXECUTION_SHA: '${{ steps.decision.outputs.execution_sha }}',
  };
  assert.deepEqual(steps.slice(-5), [
    {
      name: 'Check that the selected merge can still receive its proposal',
      if: "(steps.decision.outputs.stage == 'spec' || steps.decision.outputs.stage == 'plan')",
      env: { ...attempt, STEP: '${{ steps.decision.outputs.step_name }}' },
      run: './aos -- node scripts/check-spec-base.mjs',
    },
    {
      name: 'Provision the Codebase sandbox',
      if: "steps.decision.outputs.stage == 'spec'",
      run: [
        './aos -- sh tools/runtime/install-host-packages.sh codebase',
        'bwrap --version',
        'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0',
        '',
      ].join('\n'),
    },
    {
      name: 'Provision the pinned Codebase reader for Define',
      if: "steps.decision.outputs.stage == 'spec'",
      env: { GH_TOKEN: '${{ github.token }}' },
      run: './aos -- sh tools/runtime/provision-codebase.sh "$RUNNER_TEMP/codebase"',
    },
    {
      name: 'Bind Define observations to the selected merge',
      id: 'ground',
      if: "steps.decision.outputs.stage == 'spec' || steps.decision.outputs.stage == 'plan' || steps.decision.outputs.stage == 'build'",
      env: {
        ...attempt,
        GITHUB_TOKEN: "${{ steps.decision.outputs.stage != 'spec' && github.token || '' }}",
        STEP: '${{ steps.decision.outputs.step_name }}',
        INTENT_SOURCE_SHA256: '${{ steps.decision.outputs.intent_source_sha256 }}',
        INTENT_FEATURE_SHA256: '${{ steps.decision.outputs.intent_feature_sha256 }}',
      },
      run: './aos -- node --import tsx scripts/hosted-grounding.mjs',
    },
    {
      name: 'Reserve one generation per accepted merge',
      id: 'reserve',
      if: "steps.decision.outputs.stage == 'spec' || steps.decision.outputs.stage == 'plan' || steps.decision.outputs.stage == 'build'",
      env: {
        ...attempt,
        BASE_SHA: '${{ steps.decision.outputs.base_sha }}',
        DEFINE_GROUNDING_SHA256: '${{ steps.ground.outputs.digest }}',
        INTENT_FEATURE_SHA256: '${{ steps.decision.outputs.intent_feature_sha256 }}',
        STEP: '${{ steps.decision.outputs.step_name }}',
      },
      run: './aos -- node --import tsx scripts/spec-attempt.mjs',
    },
  ]);
  assert.deepEqual(job.outputs, {
    stage: '${{ steps.decision.outputs.stage }}',
    step_name: '${{ steps.decision.outputs.step_name }}',
    execution_sha: '${{ steps.decision.outputs.execution_sha }}',
    base_sha: '${{ steps.decision.outputs.base_sha }}',
    intent_source_sha256: '${{ steps.decision.outputs.intent_source_sha256 }}',
    intent_feature_sha256: '${{ steps.decision.outputs.intent_feature_sha256 }}',
    stage_attempt: '${{ steps.reserve.outputs.stage_attempt }}',
    define_grounding: '${{ steps.ground.outputs.packet }}',
    define_grounding_sha256: '${{ steps.ground.outputs.digest }}',
  });
  assert.equal(
    last.run,
    './aos -- npm run --silent loop -- decide',
    'the job runs another command than the decision',
  );
  assert.deepEqual(
    last.env,
    { GITHUB_TOKEN: '${{ github.token }}' },
    'the decision is given another environment',
  );
}

Then('the loop accepts the step entry and the main gate and isolates the Spec identity check', function () {
  assertEntry(committed(ENTRY));
  assertStage(committed(STAGE), committed(ENTRY));
});

const at = (text: string, find: string, replace: string): string => {
  assert.ok(text.includes(find), `the committed workflow no longer holds ${JSON.stringify(find)}`);
  return text.replace(find, replace);
};

const ENTRY_BREAKS: Record<string, (yaml: string) => string> = {
  'with a permission': (yaml) => at(yaml, 'permissions: {}\n', 'permissions:\n  contents: write\n'),
  'that names a secret': (yaml) =>
    at(yaml, "        run: 'true'\n", '        run: echo ${{ secrets.GITHUB_TOKEN }}\n'),
  'with a checkout': (yaml) =>
    at(
      yaml,
      "        run: 'true'\n",
      "        run: 'true'\n      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803\n",
    ),
  'that cancels an entry': (yaml) =>
    at(
      yaml,
      'permissions: {}\n',
      'permissions: {}\n\nconcurrency:\n  group: loop-entry\n  cancel-in-progress: true\n',
    ),
  'in a concurrency group': (yaml) =>
    at(yaml, 'permissions: {}\n', 'permissions: {}\n\nconcurrency: loop-entry-${{ github.ref }}\n'),
  'on every branch': (yaml) => at(yaml, "    branches: ['step/**']\n", "    branches: ['**']\n"),
  'on a pull request target': (yaml) => at(yaml, 'on:\n  push:\n', 'on:\n  pull_request_target:\n'),
};

const STAGE_BREAKS: Record<string, (yaml: string) => string> = {
  'that publishes an unverified Build': (yaml) => at(yaml, "needs.build.result == 'success'", 'true'),
  'that reuses a Build attempt': (yaml) =>
    at(yaml, 'needs.decide.outputs.stage_attempt == github.run_attempt', 'true'),
  'that uploads the whole Build workspace': (yaml) => at(yaml, '/candidate/build.bundle', '/'),
  'that selects a different Build workflow': (yaml) =>
    at(yaml, 'workflows/build-delivery.yml', 'workflows/other.yml'),
  'without the occupancy check': (yaml) => at(yaml, 'scripts/check-spec-base.mjs', 'scripts/other.mjs'),
  'without the reservation': (yaml) => at(yaml, 'scripts/spec-attempt.mjs', 'scripts/other.mjs'),
  'with a substituted graph': (yaml) =>
    at(yaml, 'needs.decide.outputs.define_grounding_sha256', 'needs.decide.outputs.intent_feature_sha256'),
  'with an unpinned reader': (yaml) => at(yaml, 'tools/runtime/provision-codebase.sh', 'other.sh'),
  'with a recycled attempt': (yaml) => at(yaml, 'needs.decide.outputs.stage_attempt', 'github.run_attempt'),
  'without producer verification': (yaml) => at(yaml, 'scripts/provision-spec.mjs', 'scripts/other.mjs'),
  'without independent identity': (yaml) => at(yaml, "needs.spec-identity.result == 'success'", 'true'),
  'with a moving generation head': (yaml) =>
    at(yaml, 'EXECUTION_SHA: ${{ needs.decide.outputs.execution_sha }}', 'EXECUTION_SHA: ${{ github.sha }}'),
  'with a different artifact': (yaml) => at(yaml, 'needs.generate-spec.outputs.artifact_id', 'github.run_id'),
  'without a verified file digest': (yaml) =>
    at(yaml, 'needs.generate-spec.outputs.files_sha256', 'github.sha'),
  'with the app key during generation': (yaml) =>
    at(
      yaml,
      '          INTENT_SOURCE_SHA256:',
      '          KEY: ${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}\n          INTENT_SOURCE_SHA256:',
    ),
  'without its workspace build': (yaml) =>
    at(yaml, './aos -- npm exec --no -- tsc -b tools/loop', './aos -- npm --version'),
  'that exports the reporting head': (yaml) =>
    at(yaml, 'steps.decision.outputs.execution_sha', 'github.event.workflow_run.head_sha'),
  'that replaces the original base': (yaml) => at(yaml, 'steps.decision.outputs.base_sha', 'github.sha'),
  'that exports the unparsed branch': (yaml) =>
    at(yaml, 'steps.decision.outputs.step_name', 'github.event.workflow_run.head_branch'),
  'that confuses the two digests': (yaml) =>
    at(yaml, 'steps.decision.outputs.intent_feature_sha256', 'steps.decision.outputs.intent_source_sha256'),
  'that disconnects the decision': (yaml) => at(yaml, 'id: decision', 'id: other'),
  'that writes the contents': (yaml) => at(yaml, '      contents: read #', '      contents: write #'),
  'that writes the pull requests': (yaml) =>
    at(yaml, '      pull-requests: read #', '      pull-requests: write #'),
  'that asks for an identity token': (yaml) =>
    at(yaml, '      checks: write #', '      id-token: write\n      checks: write #'),
  'that names a secret': (yaml) =>
    at(
      yaml,
      '          GITHUB_TOKEN: ${{ github.token }}',
      '          GITHUB_TOKEN: ${{ secrets.LOOP_TOKEN }}',
    ),
  'that checks out the head': (yaml) =>
    at(yaml, '          ref: ${{ github.sha }}', '          ref: ${{ github.event.workflow_run.head_sha }}'),
  'that keeps the credentials': (yaml) =>
    at(yaml, '          persist-credentials: false', '          persist-credentials: true'),
  'that runs another command': (yaml) =>
    at(yaml, 'npm run --silent loop -- decide', 'npm run --silent loop -- decide && bash steps.sh'),
  'without the guard of the repository': (yaml) =>
    at(yaml, '      && github.event.workflow_run.head_repository.full_name == github.repository\n', ''),
  'without the guard of the push': (yaml) =>
    at(yaml, "      github.event.workflow_run.event == 'push'\n      && ", '      '),
  'waiting for another workflow': (yaml) =>
    at(yaml, '    workflows: [Loop entry, gate-push]', '    workflows: [Loop entry, Claude review request]'),
  'with a probe outside main': (yaml) =>
    at(
      yaml,
      "github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.conclusion",
      'true && github.event.workflow_run.conclusion',
    ),
  'with a probe from another gate': (yaml) =>
    at(yaml, '.github/workflows/gate-push.yml', '.github/workflows/gate.yml'),
  'without resolver merges': (yaml) =>
    at(yaml, "github.event.workflow_run.event == 'workflow_dispatch'", 'false'),
  'with write access to Actions': (yaml) => at(yaml, 'actions: read', 'actions: write'),
  'that loses the verified blob': (yaml) => at(yaml, 'steps.paths.outputs.version', 'github.sha'),
  'that groups red and green gates': (yaml) => at(yaml, 'main-{0}-{1}', 'main-{0}'),
  'that drops a newer green gate': (yaml) => at(yaml, 'main-{0}-{1}', 'main-{1}'),
  'that cancels a running probe': (yaml) => at(yaml, 'cancel-in-progress: false', 'cancel-in-progress: true'),
  'that hides main from history': (yaml) => at(yaml, 'run-name: Loop stage', 'run-name: Loop'),
  'with unchecked workflow changes': (yaml) =>
    at(yaml, "needs.identity-change.outputs.changed == 'true'", 'true'),
  'with an undecided stage': (yaml) =>
    at(yaml, "(needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan')", 'true'),
  'with a shared identity': (yaml) => at(yaml, 'CLAUDE_SPEC_WORKSPACE_ID', 'CLAUDE_REVIEW_WORKSPACE_ID'),
  'with an identity output': (yaml) =>
    at(yaml, '    needs: [decide, identity-change]', '    needs: [decide, identity-change]\n    outputs: {}'),
};

Then('a copy of the entry of the loop {} is refused', function (kind: string) {
  const breakIt = ENTRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken entry named "${kind}"`);
  assert.throws(() => assertEntry(breakIt(committed(ENTRY))));
});

Then('a copy of the stage of the loop {} is refused', function (kind: string) {
  const breakIt = STAGE_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken stage named "${kind}"`);
  assert.throws(() => assertStage(breakIt(committed(STAGE)), committed(ENTRY)));
});

Then('the main identity filter with {string} reports {string}', function (trial: string, expected: string) {
  const job = (parse(committed(STAGE)) as Workflow).jobs['identity-change']!;
  const script = job.steps![0]!.run!;
  const stub = readFileSync(join(ROOT, 'features/fixtures/spec-identity-history.sh'), 'utf8');
  // §358: A changed the workflow, B won the dispatch race and C inherits the same blob.
  const a = 'cee2d64e8e2c83c2253193090dd8a12d5a27e518';
  const b = 'e464f40dccae06c0a96f5c67993cf5605b94d5e4';
  const c = 'c'.repeat(40);
  const blob = trial === 'C current' ? 'd'.repeat(40) : 'eada26989afb4aee88f0e76a747ec5f3076889a1';
  const head = trial === 'gate B after A' ? b : c;
  const merge = trial === 'B still current' || trial === 'B superseded' ? b : head;
  const dir = mkdtempSync(join(tmpdir(), 'main-gate-'));
  try {
    const jq = spawnSync('/bin/sh', ['-c', 'command -v jq'], { encoding: 'utf8' });
    assert.equal(jq.status, 0);
    symlinkSync(jq.stdout.trim(), join(dir, 'jq'));
    const run = spawnSync('/bin/bash', ['-ec', stub + '\n' + script], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: dir,
        GITHUB_REPOSITORY: 'cdeust/architect-os',
        GITHUB_WORKFLOW_SHA: head,
        GITHUB_STEP_SUMMARY: 'summary',
        MERGE_SHA: trial === 'failed current read' ? a : merge,
        PREVIOUS_SHA: b,
        VERSION: blob,
        NEXT_VERSION: 'd'.repeat(40),
        CASE: trial,
        GITHUB_OUTPUT: 'output',
      },
    });
    assert.ifError(run.error);
    assert.notEqual(run.status, null);
    const output = join(dir, 'output');
    if (trial === 'expired proof') {
      const queries = readFileSync(join(dir, 'queries'), 'utf8').trim().split('\n').map(Number);
      assert.deepEqual(
        queries,
        Array.from({ length: 30 }, (_, index) => index + 1),
      );
    }
    assert.equal(run.status === 0, expected !== 'refused', run.stderr);
    if (expected === 'refused') assert.equal(existsSync(output), false);
    else if (trial === 'B superseded') assert.equal(readFileSync(output, 'utf8'), 'changed=false\n');
    else assert.equal(readFileSync(output, 'utf8'), 'changed=' + expected + '\nversion=' + blob + '\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then('the Spec exchange with {string} ends at {string}', function (trial: string, last: string) {
  const job = (parse(committed(STAGE)) as Workflow).jobs['spec-identity']!;
  const stub = readFileSync(join(ROOT, 'features/fixtures/spec-identity.sh'), 'utf8');
  const dir = mkdtempSync(join(tmpdir(), 'spec-identity-'));
  const read = (file: string): string =>
    existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8') : '';
  try {
    const jq = spawnSync('/bin/sh', ['-c', 'command -v jq'], { encoding: 'utf8' });
    assert.equal(jq.status, 0);
    symlinkSync(jq.stdout.trim(), join(dir, 'jq'));
    const run = spawnSync('/bin/bash', ['-ec', stub + '\n' + job.steps![0]!.run], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: dir,
        CASE: trial,
        GITHUB_SHA: 'a'.repeat(40),
        GITHUB_STEP_SUMMARY: 'summary',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'private-request',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://runner.invalid/id?job=fixture',
        RULE: 'private-rule',
        ORGANIZATION: 'private-org',
        ACCOUNT: 'private-account',
        WORKSPACE: trial === 'configuration' ? '' : 'private-workspace',
      },
    });
    assert.ifError(run.error);
    const summary = read('summary');
    assert.doesNotMatch(run.stdout + run.stderr + summary, /private-/);
    assert.equal(run.status, trial === 'success' ? 0 : 1, run.stdout + run.stderr);
    assert.equal(read('calls'), last === 'none' ? '' : last === 'oidc' ? 'oidc\n' : 'oidc\nexchange\n');
    if (trial === 'success') assert.ok(summary.includes('a'.repeat(40)));
    else assert.equal(summary, '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
