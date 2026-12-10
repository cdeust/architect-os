// The Stryker run of the end of proof 17 of journal §172: the configuration of the gate (stryker.config.mjs) on the
// judges of a place the system may not read (`apartByIdentity` of place-identity.ts, `insideOrUnreadable` of the
// issuer, `apartOrUnreadable` of the reader of a receipt), by line, as the anchor holds them, with the seven features
// that play them. The `files` profile has no path of its own, so the features named here are the whole run; the lot
// plugin of the gate is left out, since no inventory names these mutants. Run it as
// `sh docs/design/proofs/172/replay.sh mutation-unreadable-places`.
import base from '../../../../stryker.config.mjs';

export default {
  ...base,
  plugins: ['@stryker-mutator/cucumber-runner'],
  ignorers: [],
  mutate: [
    'packages/sandbox/src/place-identity.ts:64-71',
    'packages/sandbox/src/step-admission-issuer.ts:525-531',
    'packages/sandbox/src/step-admission.ts:403-411',
  ],
  cucumber: {
    profile: 'files',
    features: [
      'packages/sandbox/features/authority-floor.feature',
      'packages/sandbox/features/plan-approval-authority.feature',
      'packages/sandbox/features/step-admission-issuer.feature',
      'packages/sandbox/features/step-admission-next.feature',
      'packages/sandbox/features/step-admission.feature',
      'tools/plan/features/admit.feature',
      'features/integration/plan-approval-authority.feature',
    ],
  },
  // The JSON report names the scenario that killed each mutant; replay.sh prints it (mutants.mjs).
  reporters: ['clear-text', 'progress-append-only', 'json'],
  jsonReporter: { fileName: 'reports/proof-172-unreadable-places.json' },
};
