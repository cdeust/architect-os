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

export function assertSpecJob(job: Job, decision: Job) {
  const steps = job.steps!;
  assert.equal(steps.length, 13);
  const restore = steps[7]!;
  const generate = steps[8]!;
  const seal = steps[9]!;
  const upload = steps[10]!;
  const name = '${{ needs.decide.outputs.step_name }}';
  const sha = '${{ needs.decide.outputs.execution_sha }}';
  assert.deepEqual(job, {
    name: 'loop / generate and review ${{ needs.decide.outputs.stage }}',
    needs: 'decide',
    if: "${{ !cancelled() && needs.decide.result == 'success' && (needs.decide.outputs.stage == 'spec' || needs.decide.outputs.stage == 'plan') && needs.decide.outputs.step_name != '' }}",
    'runs-on': 'ubuntu-24.04',
    environment: 'claude-bot',
    permissions: { contents: 'read', actions: 'read' },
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
  // The three packages the sessions need, and the user namespaces bubblewrap creates (journal 420).
  assert.deepEqual(steps[5], {
    name: 'Provision the sandbox of the sessions',
    run: [
      './aos -- sh tools/runtime/install-host-packages.sh codebase',
      'bwrap --version',
      'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0',
      '',
    ].join('\n'),
  });
  assert.deepEqual(steps[6], {
    name: 'Read the pinned non-interactive producer',
    run: './aos -- node --import tsx scripts/provision-spec.mjs',
  });
  // Only a later attempt has a session to read, and an attempt that kept none leaves the choice to the launcher (§426).
  assert.match(restore.uses!, /^actions\/download-artifact@[0-9a-f]{40}$/);
  assert.deepEqual(restore, {
    name: 'Read the session an earlier attempt kept',
    if: 'needs.decide.outputs.stage_attempt != github.run_attempt',
    'continue-on-error': true,
    uses: restore.uses,
    with: {
      name: 'paused-${{ needs.decide.outputs.stage }}',
      path: '${{ runner.temp }}/paused-session',
    },
  });
  assert.deepEqual(generate, {
    name: 'Generate the reviewed package from the accepted merge',
    env: {
      CLAUDE_CODE_OAUTH_TOKEN: '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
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
  assert.deepEqual(steps[11], {
    name: 'Keep the session that waits for the model',
    if: 'failure()',
    uses: upload.uses,
    with: {
      name: 'paused-${{ needs.decide.outputs.stage }}',
      path: '${{ runner.temp }}/pause/',
      'include-hidden-files': true,
      overwrite: true,
      'retention-days': 30,
      'if-no-files-found': 'ignore',
    },
  });
  // A separate name: the publisher asks for the reviewed package by its own, so a refused text cannot be published.
  assert.deepEqual(steps[12], {
    name: 'Keep the refused text and the reasons of its reviews',
    if: 'failure()',
    uses: upload.uses,
    with: {
      name: 'refused-${{ needs.decide.outputs.stage }}-' + name + '-' + sha,
      path: '${{ runner.temp }}/refused-${{ needs.decide.outputs.stage }}/',
      overwrite: true,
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
