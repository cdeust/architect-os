// The approval of a Plan in the host authority directory (journal, §172): its one writer and its one reader, the
// issuer module, on the real file system of the scenario, with the host of production but for its authority and
// identity, which the scenario names.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { mock } from 'node:test';
import type { PlanApprovalDecision } from '@architect-os/contracts';
import {
  productionAdmissionHost,
  readPlanApproval,
  writePlanApproval,
  type AdmissionHost,
} from '../../src/step-admission-issuer.js';
import { Given, PKG, Then, When, stored, type SandboxWorld } from './helpers.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

interface Recording {
  root: string;
  authority: string;
  host: AdmissionHost;
  decision: unknown;
  /** The digest a reader asks for. */
  asked: string;
  path?: string;
  first?: string;
  read?: PlanApprovalDecision;
  refusal?: string;
  /** What the authority held right before the reading. */
  before?: Record<string, string>;
  restore: (() => void)[];
}
const recording = (world: SandboxWorld) => stored<Recording>(world, 'approvalRecording');

/** The real checkout of the launcher, and the name in it that no authority may ever create. */
const CHECKOUT = realpathSync(join(PKG, '..', '..'));
const NEVER_CREATED = join(CHECKOUT, '.approval-authority-never-created');

/** Every entry under `root`, by its path: a file by the hash of its bytes, a link by its target, a directory by name. */
function entries(root: string): Record<string, string> {
  const seen: Record<string, string> = {};
  if (!existsSync(root)) return seen;
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const name = relative(root, path);
      if (entry.isSymbolicLink()) seen[name] = 'link ' + fs.readlinkSync(path);
      else if (entry.isDirectory()) {
        seen[name + '/'] = '';
        walk(path);
      } else seen[name] = hash(readFileSync(path, 'utf8'));
    }
  };
  walk(root);
  return seen;
}

Given('a host authority directory for the approval of a Plan', function () {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-approval-')));
  this.cleanups.push(() => {
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  });
  const authority = join(root, 'home', '.config', 'architect-os', 'step-admission');
  const decision = {
    version: 2,
    decision: 'approve',
    approval_sha256: hash('the execution manifest'),
    document_sha256: hash('# Plan: delivery\n'),
  };
  const item: Recording = {
    root,
    authority,
    host: { ...productionAdmissionHost(PKG), authority: () => authority, uid: () => process.getuid!() },
    decision,
    asked: decision.approval_sha256,
    restore: [],
  };
  this.state['approvalRecording'] = item;
  this.cleanups.push(() => item.restore.forEach((restore) => restore()));
  // What a floor that let a link through would make in the checkout, removed once the Then has judged it.
  this.cleanups.push(() => rmSync(NEVER_CREATED, { recursive: true, force: true }));
});

function recordApproval(item: Recording): void {
  try {
    item.path = writePlanApproval(item.decision as PlanApprovalDecision, item.host).path;
    item.refusal = undefined;
  } catch (error) {
    item.refusal = (error as Error).message;
  } finally {
    while (item.restore.length > 0) item.restore.pop()!();
  }
}

When('the host records the approval of the Plan', function () {
  recordApproval(recording(this));
});

When('the host records the approval of the Plan again', function () {
  const item = recording(this);
  assert.equal(item.refusal, undefined);
  item.first = readFileSync(item.path!, 'utf8');
  recordApproval(item);
});

const approvalPath = (item: Recording) => join(item.authority, `approval.${item.asked}.json`);

Then('the authority directory holds the approval alone, private, under the name of its digest', function () {
  const item = recording(this);
  assert.equal(item.refusal, undefined);
  assert.equal(item.path, approvalPath(item));
  assert.deepEqual(readdirSync(item.authority), [`approval.${item.asked}.json`]);
  const found = lstatSync(item.path!);
  assert.equal(found.isFile(), true);
  assert.equal(found.mode & 0o777, 0o600);
  assert.equal(found.nlink, 1);
  assert.equal(lstatSync(item.authority).mode & 0o777, 0o700);
  assert.equal(readFileSync(item.path!, 'utf8'), JSON.stringify(item.decision) + '\n');
});

Then('the approval read for its digest is the one recorded', function () {
  const item = recording(this);
  assert.deepEqual(readPlanApproval(item.asked, item.host), item.decision);
});

Then(
  'recording the approval is refused with {string} and the first approval is unchanged',
  function (code: string) {
    const item = recording(this);
    assert.equal(item.refusal, code);
    assert.equal(readFileSync(approvalPath(item), 'utf8'), item.first);
    // No temporary name is left beside it.
    assert.deepEqual(readdirSync(item.authority), [`approval.${item.asked}.json`]);
  },
);

/** What a change does to the recording: to the decision, the authority or the host. */
const RECORDING_CHANGES: Record<string, (item: Recording) => void> = {
  'a version 1 decision': (item) => {
    const { decision, approval_sha256 } = item.decision as PlanApprovalDecision;
    item.decision = { version: 1, decision, approval_sha256 };
  },
  'a decision with a field more': (item) => {
    item.decision = { ...(item.decision as object), argv: ['git', 'push'] };
  },
  'a rejected decision': (item) => {
    item.decision = { ...(item.decision as object), decision: 'reject' };
  },
  'an authority readable by others': (item) => {
    mkdirSync(item.authority, { recursive: true, mode: 0o700 });
    chmodSync(item.authority, 0o755);
  },
  'an authority inside the launcher checkout': (item) => {
    // At the root of the checkout of the launcher, beside its packages: never created, the place alone is refused.
    Object.assign(item.host, { authority: () => NEVER_CREATED });
    item.authority = NEVER_CREATED;
  },
  // Named through a link outside the checkout: only its real place is refused, before anything is created there.
  'an authority reached through a link into the launcher checkout': (item) => {
    const link = join(item.root, 'into-checkout');
    symlinkSync(CHECKOUT, link);
    const through = join(link, '.approval-authority-never-created');
    Object.assign(item.host, { authority: () => through });
    item.authority = through;
  },
  'an authority closed to writing': (item) => {
    mkdirSync(item.authority, { recursive: true, mode: 0o700 });
    chmodSync(item.authority, 0o500);
    item.restore.push(() => chmodSync(item.authority, 0o700));
  },
  // A well-placed directory that cannot be created: the writer refuses it, and nothing is made in its place.
  'an authority whose parent is a file': (item) => {
    writeFileSync(join(item.root, 'parent'), '');
    const below = join(item.root, 'parent', 'step-admission');
    Object.assign(item.host, { authority: () => below });
    item.authority = below;
  },
  'a failed link': (item) => {
    const replaced = mock.method(fs, 'linkSync', () => {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    });
    syncBuiltinESMExports();
    item.restore.push(() => {
      replaced.mock.restore();
      syncBuiltinESMExports();
    });
  },
};

Given('the recording of the approval is changed by {string}', function (change: string) {
  RECORDING_CHANGES[change]!(recording(this));
});

Then(
  'recording the approval is refused with {string} and the authority holds no approval',
  function (code: string) {
    const item = recording(this);
    assert.equal(item.refusal, code);
    const held = existsSync(item.authority) ? readdirSync(item.authority) : [];
    assert.deepEqual(held, []);
    // Nothing is made in the checkout of the launcher, under whatever name the authority reached it.
    assert.equal(existsSync(NEVER_CREATED), false);
  },
);

/** What a change does to the authority, after the approval was recorded, or to what the reader asks. */
const AUTHORITY_CHANGES: Record<string, (item: Recording) => void> = {
  'an absent authority directory': (item) => rmSync(item.authority, { recursive: true }),
  'no approval for this digest': (item) => {
    item.asked = hash('another execution manifest');
  },
  'a digest that is not one': (item) => {
    item.asked = '../step-admission/approval';
  },
  // A file is held under the name the longer digest gives: only the form of the digest keeps the reader from it.
  'a digest with a byte before': (item) => {
    item.asked = '0' + item.asked;
    writeFileSync(
      approvalPath(item),
      JSON.stringify({ ...(item.decision as object), approval_sha256: item.asked }),
      {
        mode: 0o600,
      },
    );
  },
  'a digest with a byte after': (item) => {
    item.asked = item.asked + '0';
    writeFileSync(
      approvalPath(item),
      JSON.stringify({ ...(item.decision as object), approval_sha256: item.asked }),
      {
        mode: 0o600,
      },
    );
  },
  'a relative authority': (item) => Object.assign(item.host, { authority: () => 'step-admission' }),
  // The working directory outside the checkout of the launcher: only the form of the path refuses it, not its place.
  'a relative authority, the launcher outside the working directory': (item) => {
    const launcher = join(item.root, 'launcher', 'packages', 'sandbox');
    mkdirSync(launcher, { recursive: true });
    Object.assign(item.host, { launcherRoot: launcher, authority: () => 'step-admission' });
  },
  'an authority that is a file': (item) => {
    rmSync(item.authority, { recursive: true });
    writeFileSync(item.authority, '');
  },
  'an authority readable by others': (item) => chmodSync(item.authority, 0o755),
  'an authority of another owner': (item) =>
    Object.assign(item.host, { uid: () => (process.getuid!() + 1) % 65536 }),
  'no user identity': (item) => Object.assign(item.host, { uid: () => undefined }),
  'an authority under a linked parent': (item) => {
    const real = join(item.root, 'elsewhere');
    fs.renameSync(dirname(item.authority), real);
    symlinkSync(real, dirname(item.authority));
  },
  // Never created: the place alone is refused, before the directory itself is looked at, by the floor of the writer.
  'an authority inside the launcher checkout': (item) =>
    Object.assign(item.host, { authority: () => NEVER_CREATED }),
  // The launcher named through a link to its checkout: only the real path of the checkout finds the authority in it.
  'a launcher reached through a link, the authority inside its checkout': (item) => {
    const link = join(item.root, 'launcher-link');
    symlinkSync(CHECKOUT, link);
    Object.assign(item.host, {
      launcherRoot: join(link, 'packages', 'sandbox'),
      authority: () => NEVER_CREATED,
    });
  },
  // The authority named through a link outside the checkout: only its real place finds it in the checkout.
  'an authority reached through a link into the launcher checkout': (item) => {
    const link = join(item.root, 'into-checkout');
    symlinkSync(CHECKOUT, link);
    Object.assign(item.host, { authority: () => join(link, '.approval-authority-never-created') });
  },
  'an approval that is a link': (item) => {
    const copy = join(item.root, 'copy.json');
    fs.renameSync(approvalPath(item), copy);
    symlinkSync(copy, approvalPath(item));
  },
  'an approval readable by others': (item) => chmodSync(approvalPath(item), 0o644),
  'an approval with a second link': (item) =>
    linkSync(approvalPath(item), join(item.root, 'second-link.json')),
  'an approval that is not JSON': (item) => writeFileSync(approvalPath(item), 'approve'),
  'an approval that is a directory': (item) => {
    rmSync(approvalPath(item));
    mkdirSync(approvalPath(item), { mode: 0o700 });
  },
  'an approval with a field more': (item) =>
    writeFileSync(
      approvalPath(item),
      JSON.stringify({ ...(item.decision as object), argv: ['git', 'push'] }),
    ),
  'a version 1 approval': (item) => {
    const { decision, approval_sha256 } = item.decision as PlanApprovalDecision;
    writeFileSync(approvalPath(item), JSON.stringify({ version: 1, decision, approval_sha256 }));
  },
  'an approval under the name of another': (item) =>
    writeFileSync(
      approvalPath(item),
      JSON.stringify({ ...(item.decision as object), approval_sha256: hash('another execution manifest') }),
    ),
};

Given('the authority is changed by {string}', function (change: string) {
  const item = recording(this);
  assert.equal(item.refusal, undefined);
  AUTHORITY_CHANGES[change]!(item);
});

When('the host reads the approval of the Plan', function () {
  const item = recording(this);
  item.before = entries(item.root);
  try {
    item.read = readPlanApproval(item.asked, item.host);
    item.refusal = undefined;
  } catch (error) {
    item.refusal = (error as Error).message;
  }
});

Then(
  'reading the approval is refused with {string} and the authority is as the change left it',
  function (code: string) {
    const item = recording(this);
    assert.deepEqual({ refusal: item.refusal, read: item.read }, { refusal: code, read: undefined });
    assert.deepEqual(entries(item.root), item.before);
    // A relative authority is not resolved against the working directory, not even created there; one inside the
    // checkout of the launcher, named directly or through a link, is not created either.
    assert.equal(existsSync('step-admission'), false);
    assert.equal(existsSync(NEVER_CREATED), false);
  },
);
