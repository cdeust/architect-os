// The Stryker run of decisions 9 to 13 of journal §172: the configuration of the gate (stryker.config.mjs), on the one
// floor of the authority directory and on what reads it, with the features that play them. The line ranges are those
// of the anchor of the proofs: the issuer's call to the floor (`authorityFloor` of step-admission-issuer.ts), the
// launcher checkout and the reader of a receipt (`LAUNCHER_CHECKOUT`, `readStepAdmission` of step-admission.ts), and the
// three functions of the entry of Plan that hand the issuer the approval it must find (`approvedPlan`, `admitStep`,
// `stepProof` of tools/plan/src/main.ts). Run it as `sh docs/design/proofs/172/replay.sh mutation-one-floor`.
import base from '../../../../stryker.config.mjs';

export default {
  ...base,
  mutate: [
    'packages/sandbox/src/authority-floor.ts',
    'packages/sandbox/src/step-admission-issuer.ts:272-288',
    'packages/sandbox/src/step-admission.ts:415-446',
    'tools/plan/src/application/admit.ts',
    'tools/plan/src/main.ts:143-202',
    'tools/deliver/src/infrastructure/file-admissions.ts',
  ],
  cucumber: {
    profile: 'mutation',
    features: [
      'packages/sandbox/features/authority-floor.feature',
      'packages/sandbox/features/plan-approval-authority.feature',
      'packages/sandbox/features/step-admission.feature',
      'packages/sandbox/features/step-admission-issuer.feature',
      'packages/sandbox/features/step-admission-next.feature',
      'tools/plan/features/admit.feature',
      'tools/plan/features/human-plan.feature',
      'features/integration/plan-approval-authority.feature',
      'tools/deliver/features/ports.feature',
    ],
  },
  reporters: ['clear-text', 'progress-append-only'],
};
