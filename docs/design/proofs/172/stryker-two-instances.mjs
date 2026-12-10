// The Stryker run of proof 17 of journal §172: the configuration of the gate (stryker.config.mjs), on the one mutant
// the hosted gate of 9f1ffe3d refused (`left = []` of `AdmissionRefusal`, line 205 of step-admission-issuer.ts as the
// anchor holds it), with the feature whose two rows the independent replay saw fail on it and the feature of the
// entry of Plan. The `files` profile has no path of its own, so the features named here are the whole run; the lot
// plugin of the gate is left out, since no inventory names this mutant. Run it as
// `sh docs/design/proofs/172/replay.sh two-instances`, which plays it on the `paths` of before and on those of the anchor.
import base from '../../../../stryker.config.mjs';

export default {
  ...base,
  plugins: ['@stryker-mutator/cucumber-runner'],
  ignorers: [],
  mutate: ['packages/sandbox/src/step-admission-issuer.ts:205-205'],
  cucumber: {
    profile: 'files',
    features: ['features/integration/specimen-provenance.feature', 'tools/plan/features/admit.feature'],
  },
  reporters: ['clear-text', 'progress-append-only'],
};
