// The plan.md an approval binds, alone (step-admission.feature; journal, §282): a version 2 approval binds the digest
// of the document the operator read; a version 1 approval, sealed before §172, bound none, so a folder that holds one
// is not the folder it approved.
import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { PLAN_DOCUMENT, type PlanApprovalReceipt } from '@architect-os/contracts';
import { planDocumentApproved } from '../../src/step-admission.js';

const SHOWN = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const MANIFEST = 'c'.repeat(64);

const APPROVALS: Readonly<Record<string, PlanApprovalReceipt>> = {
  'version 1': { version: 1, decision: 'approve', approval_sha256: MANIFEST },
  'version 2': { version: 2, decision: 'approve', approval_sha256: MANIFEST, document_sha256: SHOWN },
};

const FOLDERS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'no plan.md': { 'bundle.json': MANIFEST },
  'the plan.md shown': { 'bundle.json': MANIFEST, [PLAN_DOCUMENT]: SHOWN },
  'another plan.md': { 'bundle.json': MANIFEST, [PLAN_DOCUMENT]: OTHER },
};

Then(
  'a {string} approval {word} a folder that holds {string}',
  function (approval: string, verdict: string, folder: string) {
    assert.ok(verdict === 'binds' || verdict === 'refuses', `no verdict ${verdict}`);
    assert.equal(
      planDocumentApproved(APPROVALS[approval] as PlanApprovalReceipt, FOLDERS[folder] ?? {}),
      verdict === 'binds',
    );
  },
);
