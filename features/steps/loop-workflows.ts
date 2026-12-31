// The workflows of the loop on GitHub (features/descriptive/loop-workflows.feature, journal §336 and §350):
// the entry, which the pushed branch holds, holds nothing; the stage, which GitHub serves from the default branch,
// believes only the head of the run and runs the versioned command with the least the token may do.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';

import {
  assertSpecJob,
  assertSpecDelivery,
  launcherSetup,
  openaiSandbox,
  openaiVariables,
  placeTarget,
  type Job,
} from './loop-jobs.js';
import { ENTRY_BREAKS, STAGE_BREAKS } from './loop-workflow-breaks.js';
import { assertBuildCaller, assertBuildJob, assertPrepareJob } from './build-jobs.js';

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
  assert.ok(!('timeout-minutes' in jobs[0]!), 'the entry sets a limit of time');
  for (const step of jobs[0]!.steps ?? []) assert.equal(step.uses, undefined, 'the entry uses an action');
}

/** Only the decision may read the repository and write a check. */
function assertStage(text: string, entry: string): void {
  const doc = parse(text) as Workflow;
  const entryName = (parse(entry) as Workflow).name;
  assert.deepEqual(
    doc.on,
    {
      workflow_run: {
        workflows: [entryName],
        types: ['completed'],
        branches: ['step/**'],
      },
      // Another repository calls the same jobs, and names the frozen commit it calls (journal 510).
      workflow_call: {
        inputs: {
          launcher: {
            description: 'The commit of this repository the caller names after the @',
            type: 'string',
            required: true,
          },
        },
        secrets: {
          CLAUDE_CODE_OAUTH_TOKEN: { required: true },
          AOS_DELIVERY_APP_PRIVATE_KEY: { required: true },
        },
      },
    },
    'the stage waits for another run',
  );
  // Forbid workflow-level environment variables, including credentials inherited by both providers.
  assert.deepEqual(Object.keys(doc).sort(), ['concurrency', 'jobs', 'name', 'on', 'permissions', 'run-name']);
  assert.deepEqual(doc.permissions, {}, 'the stage grants a permission to every job');
  assert.ok(!/pull_request_target/.test(text), 'the stage names what it must not');
  assert.deepEqual(Object.keys(doc.jobs).sort(), [
    'build',
    'build-openai',
    'decide',
    'deliver-build',
    'deliver-spec',
    'generate-openai',
    'generate-spec',
    'prepare',
  ]);
  assert.equal(
    doc['run-name'],
    'Loop stage ${{ github.event.workflow_run.head_branch }} ${{ github.event.workflow_run.head_sha }}',
  );
  assert.deepEqual(doc.concurrency, {
    group:
      'loop-stage-${{ github.event.workflow_run.head_repository.full_name }}-${{ github.event.workflow_run.head_branch }}',
    'cancel-in-progress': false,
  });
  const {
    ['generate-spec']: generate,
    ['generate-openai']: generateOpenAI,
    ['build-openai']: buildOpenAI,
    ['deliver-spec']: deliver,
    build,
    prepare,
    ['deliver-build']: publish,
    ...other
  } = doc.jobs;
  assertSpecJob(generate!);
  assertSpecJob(generateOpenAI!, true);
  assertBuildJob(buildOpenAI, true);
  assertSpecDelivery(deliver!);
  assertPrepareJob(prepare);
  assertBuildJob(build);
  assertBuildCaller(publish);
  assert.ok(!/\bsecrets\.|id-token/.test(JSON.stringify({ ...doc, jobs: other })));
  const job = other.decide!;
  const steps = job.steps ?? [];
  assert.deepEqual(job, {
    name: 'loop / decide',
    if: [
      "github.event.workflow_run.event == 'push'",
      "&& github.event.workflow_run.path == '.github/workflows/loop-entry.yml'",
      "&& github.event.workflow_run.conclusion == 'success'",
      '&& github.event.workflow_run.head_repository.full_name == github.repository',
      "&& startsWith(github.event.workflow_run.head_branch, 'step/')",
    ].join(' '),
    'runs-on': 'ubuntu-24.04',
    'timeout-minutes': 10,
    permissions: { contents: 'read', 'pull-requests': 'read', checks: 'write' },
    steps,
    outputs: job.outputs,
  });
  assert.deepEqual(steps.slice(0, -5), [
    { ...launcherSetup[0], name: 'Checkout the default branch' },
    launcherSetup[1],
    { ...launcherSetup[2], name: 'Setup Node.js' },
    { ...launcherSetup[3], name: 'Install (lockfile, scripts disabled)' },
    {
      name: 'Build the loop and its workspace dependencies',
      run: './aos -- npm exec --no -- tsc -b tools/loop tools/deliver tools/define tools/plan',
    },
    placeTarget,
    {
      name: 'Decide the stage of the head and publish it',
      id: 'decision',
      env: { GITHUB_TOKEN: '${{ github.token }}' },
      run: './aos -- npm run --silent loop -- decide',
    },
  ]);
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
      env: { AOS_STAGE_PROVIDER: '${{ steps.decision.outputs.provider }}' },
      run: [
        './aos -- sh tools/runtime/install-host-packages.sh codebase',
        'case "$AOS_STAGE_PROVIDER" in',
        '  openai) ' + openaiSandbox + ' ;;',
        '  anthropic)',
        '    bwrap --version',
        '    sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0',
        '    ;;',
        '  *) exit 1 ;;',
        'esac',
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
        AOS_STAGE_PROVIDER: '${{ steps.decision.outputs.provider }}',
        ...openaiVariables,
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
    provider: '${{ steps.decision.outputs.provider }}',
    stage_attempt: '${{ steps.reserve.outputs.stage_attempt }}',
    define_grounding: '${{ steps.ground.outputs.packet }}',
    define_grounding_sha256: '${{ steps.ground.outputs.digest }}',
  });
}

Then('the loop accepts the step entry alone and gives the subscription to its two model jobs', function () {
  assertEntry(committed(ENTRY));
  assertStage(committed(STAGE), committed(ENTRY));
});

Then('a copy of the entry of the loop {} is refused', function (kind: string) {
  const breakIt = ENTRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken entry named "${kind}"`);
  // Made first: a copy whose text the file no longer holds is an error, not a refusal of the rule.
  const broken = breakIt(committed(ENTRY));
  assert.throws(() => assertEntry(broken));
});

Then('a copy of the stage of the loop {} is refused', function (kind: string) {
  const breakIt = STAGE_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken stage named "${kind}"`);
  const broken = breakIt(committed(STAGE));
  assert.throws(() => assertStage(broken, committed(ENTRY)));
});
