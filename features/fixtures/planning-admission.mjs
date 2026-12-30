// Only the external evidence verdict is simulated. The real launcher must reconstruct both execution routes
// from its own model preset and its own target, including when started from an unrelated Git worktree.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { codexModels } from '@architect-os/contracts';

const [ASTRA, SOL] = codexModels;
const trial = process.env.GRANT_CASE;
process.env.AOS_OPENAI_IDENTITY_PROVIDER_ID = trial === 'wrong-idp' ? 'idp_other' : 'idp_test';
process.env.AOS_OPENAI_SERVICE_ACCOUNT_ID = trial === 'wrong-svc' ? 'svc_other' : 'svc_test';
if (trial === 'missing-idp') delete process.env.AOS_OPENAI_IDENTITY_PROVIDER_ID;
if (trial === 'missing-svc') delete process.env.AOS_OPENAI_SERVICE_ACCOUNT_ID;
process.env.AOS_OPENAI_GRANT = JSON.stringify({
  version: 1,
  funding: 'pro-200-grant-only',
  paidFallback: trial === 'paid',
  identityProviderId: 'idp_test',
  serviceAccountId: 'svc_test',
  organizationId: 'org_test',
  projectId: 'proj_test',
  expiresAt: Math.floor(Date.now() / 1000) + (trial === 'expired' ? -1 : 3600),
  maxRequests: 10,
  maxTotalTokens: 5000,
  maxOutputTokens: 100,
});
const path = '../../tools/plan/dist/src/infrastructure/admission.js';
mock.module(path, {
  exports: {
    ...(await import(path)),
    preflightResponsesPolicy(step) {
      assert.deepEqual(
        [step.build, ...step.reviews].map(({ provider, model, effort }) => [provider, model, effort]),
        [
          ['openai', ASTRA, 'high'],
          ['openai', SOL, 'high'],
        ],
      );
      console.log('checked policy');
      if (trial === 'unproven') throw Error('missing replay evidence');
    },
  },
});
