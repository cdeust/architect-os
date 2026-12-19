// The gates of the work branch of an issuance, as a writer of the worktree or of the authority could change them
// (journal §333), and a `spec.md` the approval binds other than the one accepted at its gate: each refused by name;
// and what the issuer reads of those gates in the authority directory when the operator reads the proof.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gateTamperings, recordedBeforeAdmission } from './gated-branch.js';
import { Given, Then } from './helpers.js';
import {
  APPROVED_DOCUMENT,
  authorityBytes,
  hash,
  issuance,
  mutable,
  reapprove,
  type Issuance,
} from './step-admission-issuer.js';

const changes: Record<string, (item: Issuance) => void> = {
  ...Object.fromEntries(
    Object.entries(gateTamperings).map(([name, tamper]) => [
      name,
      (item: Issuance) =>
        tamper({ worktree: item.worktree, authority: item.authority, plan: APPROVED_DOCUMENT }),
    ]),
  ),
  'a specification other than the one accepted at its gate': (item) => {
    const text = '# Specification: delivery\n\n- **FR-1**: Deliver another commit.\n';
    writeFileSync(join(item.request.folder, 'spec.md'), text);
    reapprove(item, { 'spec.md': hash(text) });
  },
};

Given('the gates of the issuance are changed by {string}', function (change: string) {
  const item = issuance(this);
  item.request = mutable(item.request);
  const apply = changes[change];
  assert.ok(apply, `unknown gate change: ${change}`);
  apply(item);
});

Then('reading the proof read the approval in the authority directory and created nothing there', function () {
  const item = issuance(this);
  // The approval, then the receipt of each of the three gates (journal §333), each read under the identity of the user
  // in the authority judged again (journal, §172); nothing else asked.
  assert.deepEqual(item.asked, Array.from({ length: 4 }, () => ['authority', 'uid']).flat());
  const held = Object.keys(authorityBytes(item));
  assert.ok(held.includes(`approval.${item.request.plan.approval.approval_sha256}.json`), held.join(', '));
  assert.ok(held.every(recordedBeforeAdmission), held.join(', '));
  assert.deepEqual(authorityBytes(item), this.state['authorityBefore']);
});
