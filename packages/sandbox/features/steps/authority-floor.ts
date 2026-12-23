// The one floor of the host authority directory (journal, §172, decisions 9, 10 and 13), seen from its reader of a receipt
// and from the home it is named under, on the real file system of the scenario. Its writers and the reader of an
// approval are played by `plan-approval-authority.ts`, on the same floor. The reader is imported whole: the proofs of
// §172 load this file beside earlier sources of the reader, which do not export its launcher checkout.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { stripTypeScriptTypes, syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { PlanApprovalDecision } from '@architect-os/contracts';
import { accountHome, hostAuthority } from '../../src/account-home.js';
import * as admission from '../../src/step-admission.js';
import {
  productionAdmissionHost,
  readPlanApproval,
  writePlanApproval,
} from '../../src/step-admission-issuer.js';
import { PKG, Then, caseVariant, foldsCase } from './helpers.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const RECEIPT = { subject: 'receipt', reviewed: true };

/** A directory made with `mode`, whatever the file mode mask of the host. */
function directory(path: string, mode: number): string {
  mkdirSync(path, { mode: 0o700 });
  chmodSync(path, mode);
  return path;
}

/** Where each place of the outline puts the authority, among a launcher checkout and a worktree of the scenario. */
const PLACES: Record<string, (root: string, launcher: string, worktree: string) => string> = {
  'beside the launcher checkout and the worktree': (root) => join(root, 'authority'),
  'below a sticky directory the others can write': (root) =>
    join(directory(join(root, 'shared'), 0o1777), 'authority'),
  'inside the launcher checkout': (_root, launcher) => join(launcher, 'authority'),
  'that is the parent of the launcher checkout': (root) => root,
  'inside the worktree': (_root, _launcher, worktree) => join(worktree, 'authority'),
  'below a directory the others can write': (root) =>
    join(directory(join(root, 'shared'), 0o777), 'authority'),
  'below a directory the group can write': (root) =>
    join(directory(join(root, 'shared'), 0o770), 'authority'),
  'that does not exist': (root) => join(root, 'absent'),
};

Then(
  'the reader of a Step receipt, given an authority {string}, answers {string}',
  function (place: string, answer: string) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-reader-floor-')));
    try {
      const launcher = directory(join(root, 'launcher'), 0o700);
      const worktree = directory(join(root, 'worktree'), 0o700);
      const authority = PLACES[place]!(root, launcher, worktree);
      // A private directory of the account holding a private receipt of one link: everything the reader checked
      // before it held the floor of the writers. Only the place of the authority differs from one row to the next.
      if (place !== 'that does not exist' && authority !== root) directory(authority, 0o700);
      const file = join(authority, 'receipt.json');
      if (place !== 'that does not exist') writeFileSync(file, JSON.stringify(RECEIPT), { mode: 0o600 });
      const read = () => admission.readStepAdmission(file, worktree, authority, launcher);
      if (answer === 'the receipt') assert.deepEqual(read(), RECEIPT);
      else assert.throws(read, { message: answer });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

Then('the launcher checkout of the reader of a Step receipt is the checkout of this package', function () {
  // `PKG` is `packages/sandbox` of the checkout the scenarios run from: Step, Deliver and the replay of a specimen
  // read this package from the checkout that launches them.
  assert.equal(admission.LAUNCHER_CHECKOUT, join(PKG, '..', '..'));
});

Then(
  'the module that finds the package names it from {string} and from {string}',
  async function (source: string, build: string) {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'aos-package-root-')));
    try {
      writeFileSync(join(root, 'package.json'), '{"type":"module"}');
      const code = stripTypeScriptTypes(readFileSync(join(PKG, 'src/package-root.ts'), 'utf8'));
      for (const folder of [source, build]) {
        mkdirSync(join(root, folder), { recursive: true });
        const file = join(root, folder, 'package-root.js');
        writeFileSync(file, code);
        assert.equal(((await import(pathToFileURL(file).href)) as { PKG: string }).PKG, root);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

Then(
  'the home of an account written in another case than the disk is the place the system resolves, and an approval is recorded and read under it',
  function () {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'aos-account-home-')));
    const home = directory(join(root, 'HomeDir'), 0o700);
    // Where the file system folds case, the account database may write the home in another case than the disk does;
    // where it keeps case, such a name is another directory, and the home is written as the disk holds it.
    const written = foldsCase(root) ? caseVariant(home) : home;
    const user = os.userInfo();
    const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: written }));
    syncBuiltinESMExports();
    try {
      assert.equal(accountHome(), home);
      const authority = join(hostAuthority(), 'step-admission');
      assert.equal(authority, join(home, '.config', 'architect-os', 'step-admission'));
      const host = { ...productionAdmissionHost(PKG), authority: () => authority };
      const decision: PlanApprovalDecision = {
        version: 2,
        decision: 'approve',
        approval_sha256: hash('the execution manifest'),
        document_sha256: hash('# Plan: delivery\n'),
      };
      // The floor requires the authority to be its own real place as the system resolves it: named from this home,
      // it is.
      assert.equal(
        writePlanApproval(decision, host).path,
        join(authority, `approval.${decision.approval_sha256}.json`),
      );
      assert.deepEqual(readPlanApproval(decision.approval_sha256, host), decision);
      assert.equal(fs.realpathSync.native(authority), authority);
    } finally {
      info.mock.restore();
      syncBuiltinESMExports();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
