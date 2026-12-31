// Permissions and handoffs for the paid generation job and the separate publisher (§366).
import assert from 'node:assert/strict';

interface Step {
  shell?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
export interface Job {
  environment?: unknown;
  outputs?: Record<string, string>;
  if?: string;
  permissions?: unknown;
  steps?: Step[];
}

// OpenAI has a short-lived GitHub identity, never the subscription secret. Both credentials
// belong only to the workflow and job of the provider chosen by the trusted decision.
export const openaiVariables = {
  AOS_OPENAI_GRANT: '${{ vars.AOS_OPENAI_GRANT }}',
  AOS_OPENAI_IDENTITY_PROVIDER_ID: '${{ vars.AOS_OPENAI_IDENTITY_PROVIDER_ID }}',
  AOS_OPENAI_SERVICE_ACCOUNT_ID: '${{ vars.AOS_OPENAI_SERVICE_ACCOUNT_ID }}',
};
export const openaiSandbox = './aos -- sh tools/runtime/check-openai-sandbox.sh';
export const openaiMain = [
  "github.repository == 'cdeust/architect-os' && github.ref == 'refs/heads/main'",
  "&& github.event_name == 'workflow_run' && github.workflow_ref == 'cdeust/architect-os/.github/workflows/loop-stage.yml@refs/heads/main'",
].join(' ');

// Pin the producer, the non-producer and each artifact field. A missing output from the selected
// job resolves to an empty input, which the publisher refuses even when the other job had a value.
export const producerGuard = (claude: string, openai: string) =>
  `((needs.decide.outputs.provider == 'anthropic' && needs.${claude}.result == 'success' && needs.${openai}.result == 'skipped')` +
  ` || (needs.decide.outputs.provider == 'openai' && needs.${openai}.result == 'success' && needs.${claude}.result == 'skipped'))`;
export const producerField = (claude: string, openai: string, field: string) =>
  `\${{ (needs.decide.outputs.provider == 'openai' && needs.${openai}.${field}) || (needs.decide.outputs.provider == 'anthropic' && needs.${claude}.${field}) || '' }}`;

// All launcher jobs install the trusted checkout. Requiring these exact steps also excludes
// cache restores, post-install scripts and additional environment bindings before admission.
export const trustedSetup = [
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
] as const;

/**
 * A job of the loop another repository can call (docs/design/journal/510.md) takes its code from this one: at the commit
 * of the run, or at the frozen commit that repository names. It then puts that repository beside its code, or stops.
 */
export const launcherCheckout = {
  uses: trustedSetup[0].uses,
  with: {
    repository: 'cdeust/architect-os',
    ref: '${{ inputs.launcher || github.sha }}',
    'persist-credentials': false,
  },
};
export const launcherSetup = [launcherCheckout, ...trustedSetup.slice(1)];
export const placeTarget = {
  name: 'Place the repository of the job beside the launcher',
  env: { AOS_LAUNCHER: '${{ inputs.launcher }}', GITHUB_TOKEN: '${{ github.token }}' },
  run: './aos -- node --import tsx scripts/place-target.mjs',
};
/** What a job that delivers requires: a launcher named by every other repository and never by this one, on the default branch. */
export const deliveryGuard = [
  "(github.repository == 'cdeust/architect-os') == (inputs.launcher == '')",
  "&& github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
].join(' ');
export const callerIs = (file: string) =>
  `github.workflow_ref == format('{0}/.github/workflows/${file}@{1}', github.repository, github.ref)`;
export const applicationPresent = {
  name: 'Require the delivery application of this repository',
  env: {
    PRESENT: "${{ vars.AOS_DELIVERY_APP_CLIENT_ID != '' && secrets.AOS_DELIVERY_APP_PRIVATE_KEY != '' }}",
  },
  run: '[ "$PRESENT" = true ] || { echo "::error::DELIVERY_APPLICATION_ABSENT"; exit 1; }',
};
export const ownRepository = {
  owner: '${{ github.repository_owner }}',
  repositories: '${{ github.event.repository.name }}',
};

export function assertSpecJob(job: Job, openai = false) {
  const all = job.steps!;
  // The jobs of OpenAI exchange an identity of this repository: no other one can play them, so none is placed there.
  const setup = openai
    ? [...trustedSetup, { run: './aos -- npm exec --no -- tsc -b tools/loop tools/plan tools/define' }]
    : [
        { ...launcherSetup[0], name: 'Checkout the launcher from main' },
        ...launcherSetup.slice(1),
        { run: './aos -- npm exec --no -- tsc -b tools/loop tools/plan tools/define tools/deliver' },
        placeTarget,
      ];
  assert.deepEqual(all.slice(0, setup.length), setup);
  const steps = all.slice(setup.length);
  assert.equal(steps.length, 6);
  const generate = steps[2]!;
  const seal = steps[3]!;
  const upload = steps[4]!;
  const name = '${{ needs.decide.outputs.step_name }}';
  const sha = '${{ needs.decide.outputs.execution_sha }}';
  assert.deepEqual(job, {
    name: openai
      ? 'loop / generate and review openai ${{ needs.decide.outputs.stage }}'
      : 'loop / generate and review ${{ needs.decide.outputs.stage }}',
    needs: 'decide',
    if:
      "${{ !cancelled() && needs.decide.result == 'success' && (needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan') && needs.decide.outputs.step_name != '' && needs.decide.outputs.provider == " +
      (openai
        ? "'openai' && " + openaiMain + ' && needs.decide.outputs.stage_attempt == github.run_attempt }}'
        : "'anthropic' }}"),
    'runs-on': 'ubuntu-24.04',
    environment: openai ? 'openai-bot' : 'claude-bot',
    'timeout-minutes': 360,
    permissions: openai ? { contents: 'read', 'id-token': 'write' } : { contents: 'read' },
    outputs: {
      artifact_id: '${{ steps.upload.outputs.artifact-id }}',
      files_sha256: '${{ steps.seal.outputs.files_sha256 }}',
    },
    steps: all,
  });
  // The three packages the sessions need, and the user namespaces bubblewrap creates (journal 420).
  assert.deepEqual(steps[0], {
    name: 'Provision the sandbox of the sessions',
    run: [
      './aos -- sh tools/runtime/install-host-packages.sh codebase',
      ...(openai
        ? [openaiSandbox]
        : ['bwrap --version', 'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0']),
      '',
    ].join('\n'),
  });
  assert.deepEqual(steps[1], {
    name: 'Read the pinned non-interactive producer',
    run: './aos -- node --import tsx scripts/provision-spec.mjs',
  });
  assert.deepEqual(generate, {
    name: 'Generate the reviewed package from the accepted merge',
    env: {
      AOS_STAGE_PROVIDER: '${{ needs.decide.outputs.provider }}',
      ...(openai ? openaiVariables : { CLAUDE_CODE_OAUTH_TOKEN: '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}' }),
      GITHUB_TOKEN: '${{ github.token }}',
      STAGE: '${{ needs.decide.outputs.stage }}',
      STEP: name,
      EXECUTION_SHA: sha,
      STAGE_ATTEMPT: '${{ needs.decide.outputs.stage_attempt }}',
      INTENT_SOURCE_SHA256: '${{ needs.decide.outputs.intent_source_sha256 }}',
      INTENT_FEATURE_SHA256: '${{ needs.decide.outputs.intent_feature_sha256 }}',
      DEFINE_GROUNDING: '${{ needs.decide.outputs.define_grounding }}',
      DEFINE_GROUNDING_SHA256: '${{ needs.decide.outputs.define_grounding_sha256 }}',
    },
    run: './aos -- node --import tsx scripts/hosted-spec.mjs',
  });
  assert.deepEqual(seal, {
    name: 'Bind the three reviewed blobs to this job',
    id: 'seal',
    env: { STAGE: '${{ needs.decide.outputs.stage }}', STEP: name },
    shell: 'bash',
    run: [
      'set -euo pipefail',
      'cd "$RUNNER_TEMP/reviewed-$STAGE/steps/_review/$STEP"',
      'case "$STAGE" in',
      '  spec) files=(define-review.json define.json spec.md) ;;',
      '  plan) files=(plan.md policy.json reviewed-plan.json) ;;',
      '  *) exit 1 ;;',
      'esac',
      'digest=$(sha256sum "${files[@]}" | sha256sum | cut -d\' \' -f1)',
      'echo "files_sha256=$digest" >> "$GITHUB_OUTPUT"',
      '',
    ].join('\n'),
  });
  assert.match(upload.uses!, /^actions\/upload-artifact@[0-9a-f]{40}$/);
  if (openai) assert.equal(upload.uses, 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02');
  assert.deepEqual(upload, {
    id: 'upload',
    uses: upload.uses,
    with: {
      name: '${{ needs.decide.outputs.stage }}-' + name + '-' + sha,
      path: '${{ runner.temp }}/reviewed-${{ needs.decide.outputs.stage }}/',
      'if-no-files-found': 'error',
    },
  });
  // A separate name: the publisher asks for the reviewed package by its own, so a refused text cannot be published.
  assert.deepEqual(steps[5], {
    name: 'Keep the refused text and the reasons of its reviews',
    if: 'failure()',
    uses: upload.uses,
    with: {
      name: 'refused-${{ needs.decide.outputs.stage }}-' + name + '-' + sha,
      path: '${{ runner.temp }}/refused-${{ needs.decide.outputs.stage }}/',
      'if-no-files-found': 'ignore',
    },
  });
}

export function assertSpecDelivery(job: Job) {
  assert.deepEqual(job, {
    needs: ['decide', 'generate-spec', 'generate-openai'],
    if:
      "${{ !cancelled() && needs.decide.result == 'success' && " +
      producerGuard('generate-spec', 'generate-openai') +
      " && (needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan') }}",
    permissions: { contents: 'write', actions: 'read' },
    uses: './.github/workflows/stage-delivery.yml',
    with: {
      launcher: '${{ inputs.launcher }}',
      stage: '${{ needs.decide.outputs.stage }}',
      step: '${{ needs.decide.outputs.step_name }}',
      execution_sha: '${{ needs.decide.outputs.execution_sha }}',
      artifact_id: producerField('generate-spec', 'generate-openai', 'outputs.artifact_id'),
      files_sha256: producerField('generate-spec', 'generate-openai', 'outputs.files_sha256'),
    },
    secrets: { AOS_DELIVERY_APP_PRIVATE_KEY: '${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}' },
  });
}
