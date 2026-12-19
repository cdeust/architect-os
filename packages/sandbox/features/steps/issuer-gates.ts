// The gates of the work branch of an issuance, as a writer of the worktree or of the authority could change them
// (journal §333), and a `spec.md` the approval binds other than the one accepted at its gate: each refused by name.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gateTamperings } from './gated-branch.js';
import { Given } from './helpers.js';
import {
  APPROVED_DOCUMENT,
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
