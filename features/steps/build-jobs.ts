import assert from 'node:assert/strict';

// Whole job comparisons keep credentials, conditions and command order in the same assertion.
const main = "github.repository == 'cdeust/architect-os' && github.ref == 'refs/heads/main'";
const read = { contents: 'read', actions: 'read' };
const publisher = { ...read, 'pull-requests': 'read' };
const token = '${{ github.token }}';
const key = '${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}';
const input = (name: string) => '${{ inputs.' + name + ' }}';
const output = (name: string) => '${{ needs.decide.outputs.' + name + ' }}';
const setup = [
  {
    uses: 'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803',
    with: { ref: '${{ github.sha }}', 'persist-credentials': false },
  },
  { name: 'Provision the job runtime root', run: 'sh "$GITHUB_WORKSPACE/tools/runtime/provision-hosted.sh"' },
  {
    uses: 'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
    with: { 'node-version-file': '.nvmrc', 'package-manager-cache': false },
  },
  { run: './aos -- npm ci --ignore-scripts' },
  { run: './aos -- npm exec --no -- tsc -b tools/loop tools/plan tools/define tools/deliver' },
];
const host = {
  name: 'Provision sandbox and database tools',
  run: [
    './aos -- sh tools/runtime/install-host-packages.sh gate',
    'bwrap --version',
    'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0',
    '/usr/lib/postgresql/17/bin/postgres --version',
    'echo "PG_BIN=/usr/lib/postgresql/17/bin" >> "$GITHUB_ENV"',
    '',
  ].join('\n'),
};
const review = {
  STEP: output('step_name'),
  BASE_SHA: output('base_sha'),
  EXECUTION_SHA: output('execution_sha'),
  STAGE_ATTEMPT: output('stage_attempt'),
  INTENT_SOURCE_SHA256: output('intent_source_sha256'),
  INTENT_FEATURE_SHA256: output('intent_feature_sha256'),
  DEFINE_GROUNDING_SHA256: output('define_grounding_sha256'),
};

export function assertBuildJob(job: unknown) {
  assert.deepEqual(job, {
    name: 'loop / build',
    needs: 'decide',
    if: "${{ !cancelled() && needs.decide.result == 'success' && needs.decide.outputs.stage == 'build' && needs.decide.outputs.base_sha == github.sha && needs.decide.outputs.stage_attempt == github.run_attempt && needs.decide.outputs.provider == 'anthropic' }}",
    'runs-on': 'ubuntu-24.04',
    environment: 'claude-bot',
    permissions: { contents: 'read', 'pull-requests': 'read' },
    outputs: {
      build_sha: '${{ steps.pass.outputs.build_sha }}',
      bundle_sha256: '${{ steps.pass.outputs.bundle_sha256 }}',
      artifact_id: '${{ steps.upload.outputs.artifact-id }}',
    },
    steps: [
      ...setup,
      host,
      {
        name: 'Recheck the Plan and run the admitted Step',
        id: 'pass',
        env: {
          ...review,
          GITHUB_TOKEN: token,
          STAGE: output('stage'),
          AOS_STAGE_PROVIDER: output('provider'),
          CLAUDE_CODE_OAUTH_TOKEN: '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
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
  step: review.STEP,
  stage_attempt: review.STAGE_ATTEMPT,
  base_sha: review.BASE_SHA,
  execution_sha: review.EXECUTION_SHA,
  intent_source_sha256: review.INTENT_SOURCE_SHA256,
  intent_feature_sha256: review.INTENT_FEATURE_SHA256,
  provider: output('provider'),
  define_grounding_sha256: review.DEFINE_GROUNDING_SHA256,
  build_result: '${{ needs.build.result }}',
  build_sha: '${{ needs.build.outputs.build_sha }}',
  bundle_sha256: '${{ needs.build.outputs.bundle_sha256 }}',
  artifact_id: '${{ needs.build.outputs.artifact_id }}',
};

export function assertBuildCaller(job: unknown) {
  assert.deepEqual(job, {
    name: 'loop / deliver build',
    needs: ['decide', 'build'],
    if: "${{ !cancelled() && needs.decide.result == 'success' && needs.build.result == 'success' && needs.decide.outputs.stage == 'build' && needs.decide.outputs.base_sha == github.sha && needs.decide.outputs.stage_attempt == github.run_attempt }}",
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

export function assertBuildDelivery(doc: unknown) {
  assert.deepEqual(doc, {
    name: 'Build delivery',
    on: {
      workflow_call: {
        inputs: Object.fromEntries(
          Object.keys(parameters).map((name) => [name, { type: 'string', required: true }]),
        ),
        secrets: { AOS_DELIVERY_APP_PRIVATE_KEY: { required: true } },
      },
    },
    permissions: {},
    jobs: {
      gate: {
        name: 'gate',
        if: [
          main,
          "&& github.event_name == 'workflow_run'",
          "&& github.workflow_ref == 'cdeust/architect-os/.github/workflows/loop-stage.yml@refs/heads/main'",
          "&& github.event.workflow_run.event == 'push' && github.event.workflow_run.path == '.github/workflows/loop-entry.yml'",
          "&& github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_repository.full_name == github.repository",
          "&& github.event.workflow_run.head_branch == format('step/{0}', inputs.step)",
          "&& inputs.build_result == 'success' && inputs.base_sha == github.sha && inputs.stage_attempt == github.run_attempt",
        ].join(' '),
        permissions: read,
        'runs-on': 'ubuntu-24.04',
        steps: [
          ...setup,
          host,
          ...download,
          {
            name: 'Run the Gate on the last pass of the reviewed Plan',
            env: candidate,
            run: './aos -- node --import tsx scripts/gate-hosted-build.mjs',
          },
        ],
      },
      publish: {
        needs: 'gate',
        if: main + " && needs.gate.result == 'success' && inputs.stage_attempt == github.run_attempt",
        permissions: publisher,
        environment: 'delivery',
        'runs-on': 'ubuntu-24.04',
        steps: [
          ...setup,
          ...download,
          {
            name: 'Mint the repository-scoped delivery token',
            id: 'app',
            uses: 'actions/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc',
            with: {
              'client-id': '${{ vars.AOS_DELIVERY_APP_CLIENT_ID }}',
              'private-key': key,
              owner: 'cdeust',
              repositories: 'architect-os',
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
              GATE_RESULT: '${{ needs.gate.result }}',
              STEP_HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
              GH_TOKEN: '${{ steps.app.outputs.token }}',
              APP_SLUG: '${{ steps.app.outputs.app-slug }}',
            },
            run: './aos -- node --import tsx scripts/publish-hosted-build.mjs',
          },
        ],
      },
    },
  });
}
