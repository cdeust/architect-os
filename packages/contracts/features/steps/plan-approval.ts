import assert from 'node:assert/strict';
import { Given, Then, When } from '@cucumber/cucumber';
import { planApprovalDecisionSchema, planApprovalReceiptSchema } from '../../src/plan.js';

const approvals = new WeakMap<object, Record<string, unknown>>();

function evidence(world: object): Record<string, unknown> {
  const value = approvals.get(world);
  assert.ok(value);
  return value;
}

Given('a valid Plan approval contract for version {int}', function (version: number) {
  approvals.set(this, {
    version,
    decision: 'approve',
    approval_sha256: 'a'.repeat(64),
    ...(version === 2 ? { document_sha256: 'b'.repeat(64) } : {}),
  });
});

When('I add a {string} byte to its {string}', function (position: string, field: string) {
  const value = evidence(this);
  const digest = value[field];
  assert.equal(typeof digest, 'string');
  value[field] = position === 'leading' ? 'f' + digest : digest + 'f';
});

Then('the Plan approval schema accepts the evidence byte for byte', function () {
  const value = evidence(this);
  assert.deepEqual(planApprovalReceiptSchema().parse(value), value);
});

Then('the Plan approval schema refuses the evidence', function () {
  assert.throws(() => planApprovalReceiptSchema().parse(evidence(this)));
});

Then('the Plan approval decision schema accepts the evidence byte for byte', function () {
  const value = evidence(this);
  assert.deepEqual(planApprovalDecisionSchema().parse(value), value);
});

Then('the Plan approval decision schema refuses the evidence', function () {
  assert.throws(() => planApprovalDecisionSchema().parse(evidence(this)));
});
