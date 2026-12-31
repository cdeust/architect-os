import assert from 'node:assert/strict';
import {
  applicationPresent,
  callerIs,
  deliveryGuard,
  launcherSetup,
  openaiMain,
  openaiVariables,
  openaiSandbox,
  ownRepository,
  placeTarget,
  producerField,
  producerGuard,
  trustedSetup,
} from './loop-jobs.js';

// Whole job comparisons keep credentials, conditions and command order in the same assertion.
const main = "github.repository == 'cdeust/architect-os' && github.ref == 'refs/heads/main'";
const publisher = { contents: 'read', actions: 'read', checks: 'read', 'pull-requests': 'read' };
const token = '${{ github.token }}';
const key = '${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}';
const input = (name: string) => '${{ inputs.' + name + ' }}';
const output = (name: string) => '${{ needs.decide.outputs.' + name + ' }}';
const compile = { run: './aos -- npm exec --no -- tsc -b tools/loop tools/plan tools/define tools/deliver' };
const setup = [...launcherSetup, compile, placeTarget];
const host = (openai: boolean) => ({
  name: 'Provision sandbox and database tools',
  run: [
    './aos -- sh tools/runtime/install-host-packages.sh gate',
    ...(openai
      ? [openaiSandbox]
      : ['bwrap --version', 'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0']),
    '/usr/lib/postgresql/17/bin/postgres --version',
    'echo "PG_BIN=/usr/lib/postgresql/17/bin" >> "$GITHUB_ENV"',
    '',
  ].join('\n'),
});
const review = {
  STEP: output('step_name'),
  BASE_SHA: output('base_sha'),
  EXECUTION_SHA: output('execution_sha'),
  STAGE_ATTEMPT: output('stage_attempt'),
  INTENT_SOURCE_SHA256: output('intent_source_sha256'),
  INTENT_FEATURE_SHA256: output('intent_feature_sha256'),
  DEFINE_GROUNDING_SHA256: output('define_grounding_sha256'),
};

/** A target is built once its project is installed; ours has no such job, and one skipped by a failure stops the Build. */
const prepared =
  "((inputs.launcher == '' && needs.prepare.result == 'skipped') || (inputs.launcher != '' && needs.prepare.result == 'success'))";
const restored = [
  {
    uses: 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333',
    if: "needs.prepare.outputs.artifact_id != ''",
    with: {
      'artifact-ids': '${{ needs.prepare.outputs.artifact_id }}',
      path: '${{ runner.temp }}/environment',
      'digest-mismatch': 'error',
    },
  },
  {
    name: 'Put the installed project of the target back at its path',
    if: "inputs.launcher != ''",
    env: { ENVIRONMENT_SHA256: '${{ needs.prepare.outputs.sha256 }}' },
    run: './aos -- node --import tsx scripts/target-environment.mjs restore',
  },
];

/**
 * The commands of a target are code this repository did not write (journal 510): the job that plays them names no secret
 * and no environment, reads its own repository alone, and gives them nothing of the step that starts them.
 */
export function assertPrepareJob(job: unknown) {
  assert.deepEqual(job, {
    name: 'loop / prepare target',
    needs: 'decide',
    if: "${{ !cancelled() && needs.decide.result == 'success' && inputs.launcher != '' && needs.decide.outputs.stage == 'build' && needs.decide.outputs.provider == 'anthropic' }}",
    'runs-on': 'ubuntu-24.04',
    permissions: { contents: 'read' },
    outputs: {
      sha256: '${{ steps.install.outputs.sha256 }}',
      artifact_id: '${{ steps.upload.outputs.artifact-id }}',
    },
    steps: [
      ...launcherSetup,
      { run: './aos -- npm exec --no -- tsc -b tools/deliver' },
      placeTarget,
      {
        name: 'Install the project of the target',
        id: 'install',
        run: './aos -- node --import tsx scripts/target-environment.mjs prepare',
      },
      {
        id: 'upload',
        if: "steps.install.outputs.sha256 != ''",
        uses: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
        with: {
          name: 'environment-' + review.STEP + '-' + review.EXECUTION_SHA,
          path: '${{ runner.temp }}/environment/',
          'if-no-files-found': 'error',
        },
      },
    ],
  });
}

export function assertBuildJob(job: unknown, openai = false) {
  assert.deepEqual(job, {
    name: openai ? 'loop / build openai' : 'loop / build',
    needs: openai ? 'decide' : ['decide', 'prepare'],
    if:
      "${{ !cancelled() && needs.decide.result == 'success' && " +
      (openai ? '' : prepared + ' && ') +
      "needs.decide.outputs.stage == 'build' && needs.decide.outputs.base_sha == github.sha && needs.decide.outputs.stage_attempt == github.run_attempt && needs.decide.outputs.provider == " +
      (openai ? "'openai' && " + openaiMain + ' }}' : "'anthropic' }}"),
    'runs-on': 'ubuntu-24.04',
    environment: openai ? 'openai-bot' : 'claude-bot',
    permissions: { contents: 'read', 'pull-requests': 'read', ...(openai ? { 'id-token': 'write' } : {}) },
    outputs: {
      build_sha: '${{ steps.pass.outputs.build_sha }}',
      bundle_sha256: '${{ steps.pass.outputs.bundle_sha256 }}',
      artifact_id: '${{ steps.upload.outputs.artifact-id }}',
    },
    steps: [
      ...(openai ? [...trustedSetup, compile] : [...setup, ...restored]),
      host(openai),
      {
        name: 'Recheck the Plan and run the admitted Step',
        id: 'pass',
        env: {
          ...review,
          GITHUB_TOKEN: token,
          STAGE: output('stage'),
          AOS_STAGE_PROVIDER: output('provider'),
          ...(openai
            ? openaiVariables
            : { CLAUDE_CODE_OAUTH_TOKEN: '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}' }),
        },
        run: './aos -- node --import tsx scripts/run-hosted-build.mjs',
        'timeout-minutes': 350,
      },
      {
        id: 'upload',
        uses: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
        with: {
          name: 'build-' + review.STEP + '-' + review.EXECUTION_SHA,
          path: '${{ runner.temp }}/candidate/',
          'if-no-files-found': 'error',
        },
      },
      {
        name: 'Keep the passes of a refused Build',
        if: 'failure() || cancelled()',
        uses: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
        with: {
          name: 'refused-build-' + review.STEP + '-' + review.EXECUTION_SHA,
          path: '${{ runner.temp }}/refused-build/',
          'if-no-files-found': 'ignore',
        },
      },
    ],
  });
}

const parameters = {
  launcher: input('launcher'),
  step: review.STEP,
  stage_attempt: review.STAGE_ATTEMPT,
  base_sha: review.BASE_SHA,
  execution_sha: review.EXECUTION_SHA,
  intent_source_sha256: review.INTENT_SOURCE_SHA256,
  intent_feature_sha256: review.INTENT_FEATURE_SHA256,
  provider: output('provider'),
  define_grounding_sha256: review.DEFINE_GROUNDING_SHA256,
  build_result: producerField('build', 'build-openai', 'result'),
  build_sha: producerField('build', 'build-openai', 'outputs.build_sha'),
  bundle_sha256: producerField('build', 'build-openai', 'outputs.bundle_sha256'),
  artifact_id: producerField('build', 'build-openai', 'outputs.artifact_id'),
};

export function assertBuildCaller(job: unknown) {
  assert.deepEqual(job, {
    name: 'loop / deliver build',
    needs: ['decide', 'build', 'build-openai'],
    if:
      "${{ !cancelled() && needs.decide.result == 'success' && " +
      producerGuard('build', 'build-openai') +
      " && needs.decide.outputs.stage == 'build' && needs.decide.outputs.base_sha == github.sha }}",
    permissions: publisher,
    uses: './.github/workflows/build-delivery.yml',
    with: parameters,
    secrets: { AOS_DELIVERY_APP_PRIVATE_KEY: key },
  });
}

const candidate = {
  STEP: input('step'),
  STAGE_ATTEMPT: input('stage_attempt'),
  BASE_SHA: input('base_sha'),
  EXECUTION_SHA: input('execution_sha'),
  BUILD_RESULT: input('build_result'),
  BUILD_SHA: input('build_sha'),
  BUNDLE_SHA256: input('bundle_sha256'),
};
const download = [
  {
    name: "Require this run's Build artifact before download",
    env: {
      GITHUB_TOKEN: token,
      ARTIFACT_ID: input('artifact_id'),
      STEP: candidate.STEP,
      EXECUTION_SHA: candidate.EXECUTION_SHA,
    },
    run: './aos -- node --import tsx scripts/check-build-artifact.mjs',
  },
  {
    uses: 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333',
    with: {
      'artifact-ids': input('artifact_id'),
      path: '${{ runner.temp }}/candidate',
      'digest-mismatch': 'error',
    },
  },
];

/**
 * What both jobs of the publication play; the run of the trial branch judges the code, no job here does (journal 499). The App token of a job lasts one hour: the job that waits for the trial is not
 * the one that opens the pull request, and the second needs the first (docs/design/journal/494.md).
 */
const deliverySteps = [
  ...setup,
  ...download,
  applicationPresent,
  {
    name: 'Mint the repository-scoped delivery token',
    id: 'app',
    uses: 'actions/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc',
    with: {
      'client-id': '${{ vars.AOS_DELIVERY_APP_CLIENT_ID }}',
      'private-key': key,
      ...ownRepository,
      'permission-contents': 'write',
      'permission-pull-requests': 'write',
    },
  },
  {
    name: 'Restore the reviewed commit and deliver through the trial branch',
    env: {
      ...candidate,
      INTENT_SOURCE_SHA256: input('intent_source_sha256'),
      INTENT_FEATURE_SHA256: input('intent_feature_sha256'),
      AOS_STAGE_PROVIDER: input('provider'),
      DEFINE_GROUNDING_SHA256: input('define_grounding_sha256'),
      GITHUB_TOKEN: token,
      STEP_HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
      GH_TOKEN: '${{ steps.app.outputs.token }}',
      APP_SLUG: '${{ steps.app.outputs.app-slug }}',
    },
    run: './aos -- node --import tsx scripts/publish-hosted-build.mjs',
  },
];

export function assertBuildDelivery(doc: unknown) {
  assert.deepEqual(doc, {
    name: 'Build delivery',
    on: {
      workflow_call: {
        inputs: Object.fromEntries(
          Object.keys(parameters).map((name) => [
            name,
            // Absent for this repository: the guard of each job refuses any other one that names none.
            { type: 'string', ...(name !== 'launcher' && { required: true }) },
          ]),
        ),
        secrets: { AOS_DELIVERY_APP_PRIVATE_KEY: { required: true } },
      },
    },
    permissions: {},
    jobs: {
      trial: {
        if: [
          deliveryGuard,
          "&& github.event_name == 'workflow_run'",
          '&& ' + callerIs('loop-stage.yml'),
          "&& github.event.workflow_run.event == 'push' && github.event.workflow_run.path == '.github/workflows/loop-entry.yml'",
          "&& github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_repository.full_name == github.repository",
          "&& github.event.workflow_run.head_branch == format('step/{0}', inputs.step)",
          "&& inputs.build_result == 'success' && inputs.base_sha == github.sha",
        ].join(' '),
        permissions: publisher,
        environment: 'delivery',
        'runs-on': 'ubuntu-24.04',
        env: { DELIVERY_UNTIL: 'ci' },
        steps: deliverySteps,
      },
      publish: {
        needs: 'trial',
        if: deliveryGuard + " && needs.trial.result == 'success'",
        permissions: publisher,
        environment: 'delivery',
        'runs-on': 'ubuntu-24.04',
        env: { DELIVERY_UNTIL: 'end' },
        steps: deliverySteps,
      },
    },
  });
}

/** Qualification has no publisher and no pull request input. Each specimen uses its own admitted process. */
export function assertOpenAIQualification(doc: unknown) {
  assert.deepEqual(doc, {
    name: 'OpenAI qualification',
    on: {
      workflow_dispatch: {
        inputs: {
          mode: {
            description: 'Check identity only or qualify the Build and Review specimens',
            type: 'choice',
            options: ['identity', 'specimens'],
            default: 'identity',
            required: true,
          },
        },
      },
    },
    permissions: {},
    jobs: {
      qualify: {
        if: [
          main,
          "&& github.workflow_ref == 'cdeust/architect-os/.github/workflows/openai-qualification.yml@refs/heads/main'",
          "&& github.event_name == 'workflow_dispatch' && github.run_attempt == 1",
          '&& github.actor == github.repository_owner && github.triggering_actor == github.repository_owner',
          "&& (inputs.mode == 'identity' || inputs.mode == 'specimens')",
        ].join(' '),
        concurrency: { group: 'openai-qualification', 'cancel-in-progress': false },
        'runs-on': 'ubuntu-24.04',
        environment: 'openai-bot',
        permissions: { contents: 'read', 'id-token': 'write' },
        steps: [
          {
            ...trustedSetup[0],
            with: {
              ref: '${{ github.sha }}',
              'fetch-depth': "${{ inputs.mode == 'specimens' && '0' || '1' }}",
              'persist-credentials': false,
            },
          },
          ...trustedSetup.slice(1),
          { run: './aos -- npm exec --no -- tsc -b' },
          { ...host(true), if: "inputs.mode == 'specimens'" },
          {
            name: 'Check identity and run the chosen qualification',
            id: 'replay',
            env: { ...openaiVariables, AOS_OPENAI_MODE: input('mode') },
            shell: 'bash',
            run: [
              "./aos -- bash -e -o pipefail <<'ADMITTED'",
              '  test "$(git rev-parse HEAD)" = "$GITHUB_SHA"',
              '  node --import tsx scripts/qualify-openai.mjs',
              '  if [ "$AOS_OPENAI_MODE" = specimens ]; then',
              '    for slot in build-anchor:1 build-anchor:2 build-anchor:3 review-anchor:1 review-anchor:2 review-anchor:3; do',
              '      ./aos -- node --import tsx scripts/qualify-openai.mjs "$slot"',
              '    done',
              '  fi',
              'ADMITTED',
              '',
            ].join('\n'),
          },
          {
            name: 'Keep only the specimen evidence',
            if: "always() && inputs.mode == 'specimens'",
            uses: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
            with: {
              name: "openai-specimens-${{ github.run_id }}-${{ github.run_attempt }}-${{ steps.replay.outputs.manifest || 'partial' }}",
              path: '${{ runner.temp }}/openai-specimens/',
              'if-no-files-found': 'error',
            },
          },
        ],
      },
    },
  });
}
