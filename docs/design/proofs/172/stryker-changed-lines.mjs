// The Stryker run of journal §172: the configuration of the gate (stryker.config.mjs), with the features that play the
// changed production lines of the change. Its `mutate` is given on the command line by replay.sh (`--mutate`, which
// overrides the configuration): the lines the anchor of the proofs adds since e0d96bef in the production files of
// the change (`git diff -U0`). Run it as `sh docs/design/proofs/172/replay.sh mutation`.
import base from '../../../../stryker.config.mjs';

export default {
  ...base,
  cucumber: {
    profile: 'mutation',
    features: [
      'tools/plan/features/admit.feature',
      'tools/plan/features/human-plan.feature',
      'tools/plan/features/plan.feature',
      'packages/contracts/features/plan-approval.feature',
      'packages/sandbox/features/plan-approval-authority.feature',
      'packages/sandbox/features/authority-floor.feature',
      'modules/broker/features/broker-start.feature',
      'tools/deliver/features/ports.feature',
      'tools/deliver/features/command.feature',
      'packages/sandbox/features/step-admission-issuer.feature',
      'packages/sandbox/features/step-admission-next.feature',
      'packages/sandbox/features/step-admission.feature',
      'features/integration/plan-approval-authority.feature',
      'features/integration/define-plan-step.feature',
      'features/integration/specimen-provenance.feature',
      'features/integration/third-party-delivery.feature',
      'features/descriptive/deliver-feature-plugin.feature',
    ],
  },
  reporters: ['clear-text', 'progress-append-only'],
};
