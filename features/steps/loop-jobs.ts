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
  outputs?: Record<string, string>;
  if?: string;
  permissions?: unknown;
  steps?: Step[];
}

export function assertSpecJob(job: Job, decision: Job, identity: Job) {
  const steps = job.steps!;
  assert.equal(steps.length, 10);
  const generate = steps[6]!;
  const seal = steps[7]!;
  const upload = steps[8]!;
  const name = '${{ needs.decide.outputs.step_name }}';
  const sha = '${{ needs.decide.outputs.execution_sha }}';
  assert.deepEqual(job, {
    name: 'loop / generate and review ${{ needs.decide.outputs.stage }}',
    needs: ['decide', 'spec-identity'],
    if: "${{ !cancelled() && needs.decide.result == 'success' && needs.spec-identity.result == 'success' && (needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan') && needs.decide.outputs.step_name != '' }}",
    'runs-on': 'ubuntu-24.04',
    'timeout-minutes': 20,
    permissions: { contents: 'read', 'id-token': 'write' },
    outputs: {
      artifact_id: '${{ steps.upload.outputs.artifact-id }}',
      files_sha256: '${{ steps.seal.outputs.files_sha256 }}',
    },
    steps,
  });
  const [checkout, provision, setup, install] = decision.steps!;
  assert.deepEqual(steps.slice(0, 5), [
    { ...checkout, name: 'Checkout the launcher from main' },
    provision,
    { uses: setup!.uses, with: setup!.with },
    { run: install!.run },
    { run: './aos -- npm exec --no -- tsc -b tools/loop tools/plan tools/define' },
  ]);
  assert.deepEqual(steps[5], {
    name: 'Read the pinned non-interactive producer',
    run: './aos -- node --import tsx scripts/provision-spec.mjs',
  });
  assert.deepEqual(generate, {
    name: 'Generate the reviewed package from the accepted merge',
    env: {
      ...identity.steps![0]!.env,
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
  assert.deepEqual(steps[9], {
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
    needs: ['decide', 'generate-spec'],
    if: "${{ !cancelled() && needs.decide.result == 'success' && needs.generate-spec.result == 'success' && (needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan') }}",
    permissions: { contents: 'write', actions: 'read' },
    uses: './.github/workflows/stage-delivery.yml',
    with: {
      stage: '${{ needs.decide.outputs.stage }}',
      step: '${{ needs.decide.outputs.step_name }}',
      execution_sha: '${{ needs.decide.outputs.execution_sha }}',
      artifact_id: '${{ needs.generate-spec.outputs.artifact_id }}',
      files_sha256: '${{ needs.generate-spec.outputs.files_sha256 }}',
    },
    secrets: { AOS_DELIVERY_APP_PRIVATE_KEY: '${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}' },
  });
}
