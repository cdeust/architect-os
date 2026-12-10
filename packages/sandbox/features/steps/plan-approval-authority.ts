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
import { basename, dirname, join, relative, sep } from 'node:path';
import { mock } from 'node:test';
import type { PlanApprovalDecision } from '@architect-os/contracts';
import {
  AdmissionRefusal,
  productionAdmissionHost,
  readPlanApproval,
  writePlanApproval,
  type AdmissionHost,
} from '../../src/step-admission-issuer.js';
import { identityOf } from '../../src/place-identity.js';
import { secondSpelling } from '../second-spelling.js';
import { Given, PKG, Then, When, caseVariant, foldsCase, stored, type SandboxWorld } from './helpers.js';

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
  /** What the refusal of the writer names as left behind of what it created. */
  left?: readonly string[];
  /** Where a change put the created authority it took away, outside the root of the scenario. */
  taken?: string;
  /** How many names the writer asked the file system to create, when a change counts them. */
  created?: () => number;
  /** Whether the writer created a name through the link a change put in place of one it created. */
  throughLink?: boolean;
  /** What the root of the scenario held right before the recording or the reading. */
  before?: Record<string, string>;
  /** The worktree the reader judges, when a change gives one. */
  worktree?: string;
  /** A launcher checkout of the scenario, when a change makes one. */
  checkout?: string;
  restore: (() => void)[];
  /** Directories a change made outside the root of the scenario, removed with it. */
  outside: string[];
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
    outside: [],
  };
  this.state['approvalRecording'] = item;
  this.cleanups.push(() => item.restore.forEach((restore) => restore()));
  this.cleanups.push(() => item.outside.forEach((path) => rmSync(path, { recursive: true, force: true })));
  // What a floor that let a link through would make in the checkout, removed once the Then has judged it.
  this.cleanups.push(() => rmSync(NEVER_CREATED, { recursive: true, force: true }));
});

function recordApproval(item: Recording): void {
  item.before = entries(item.root);
  try {
    item.path = writePlanApproval(item.decision as PlanApprovalDecision, item.host).path;
    item.refusal = undefined;
  } catch (error) {
    item.refusal = (error as Error).message;
    item.left = error instanceof AdmissionRefusal ? error.left : undefined;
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

/** The authority of the scenario in another spelling of the same path, built by hand: `join` would normalize it. */
const SPELLINGS: Record<string, (authority: string) => string> = {
  'a dot segment': (authority) => `${dirname(authority)}/./${basename(authority)}`,
  'a double slash': (authority) => `${dirname(authority)}//${basename(authority)}`,
  'a final slash': (authority) => `${authority}/`,
};

/** A launcher under `below`, at `<below>/checkout/packages/sandbox`: its checkout is `<below>/checkout`. */
function launcherUnder(item: Recording, below: string): void {
  const launcher = join(below, 'checkout', 'packages', 'sandbox');
  mkdirSync(launcher, { recursive: true, mode: 0o700 });
  Object.assign(item.host, { launcherRoot: launcher });
}

/**
 * `<outside>/link/../<name>`, `link` pointing at the `packages` of the real checkout: lexically outside the checkout,
 * for the kernel `<checkout>/<name>`, the name no authority may create.
 */
function backIntoCheckout(item: Recording): string {
  const link = join(item.root, 'outside', 'link');
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(join(CHECKOUT, 'packages'), link);
  return `${link}/../${basename(NEVER_CREATED)}`;
}

/** The authority of the host and of the scenario, named `authority`. */
function nameAuthority(item: Recording, authority: string): void {
  Object.assign(item.host, { authority: () => authority });
  item.authority = authority;
}

/**
 * `path`, an existing directory, in its second spelling (`second-spelling.ts`): the same directory for the kernel,
 * another string for the native resolver. The resolver is given back once the act has been judged.
 */
function spelledAgain(item: Recording, path: string): string {
  const { spelling, restore } = secondSpelling(path);
  item.restore.push(restore);
  return spelling;
}

/** A launcher checkout of the scenario at `<root>/checkout`, and the authority named inside it by its second spelling. */
function insideCheckoutSpelledAgain(item: Recording): void {
  launcherUnder(item, item.root);
  item.checkout = join(item.root, 'checkout');
  nameAuthority(item, join(spelledAgain(item, item.checkout), 'step-admission'));
}

/** A launcher checkout of the scenario under the authority, which is named by its second spelling. */
function aboveCheckoutSpelledAgain(item: Recording): void {
  launcherUnder(item, item.authority);
  nameAuthority(item, spelledAgain(item, item.authority));
}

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
  'a relative authority': (item) => nameAuthority(item, 'step-admission'),
  ...Object.fromEntries(
    Object.entries(SPELLINGS).map(([spelling, spell]) => [
      `an authority named with ${spelling}`,
      (item: Recording) => nameAuthority(item, spell(item.authority)),
    ]),
  ),
  'an authority named through a link, then back by a dot-dot into the launcher checkout': (item) =>
    nameAuthority(item, backIntoCheckout(item)),
  // Its parent a link to a directory outside every checkout: the authority is not its own real place.
  'an authority under a linked parent': (item) => {
    const real = join(item.root, 'elsewhere');
    mkdirSync(real, { mode: 0o700 });
    mkdirSync(dirname(dirname(item.authority)), { recursive: true, mode: 0o700 });
    symlinkSync(real, dirname(item.authority));
  },
  'an authority that is the parent of the launcher checkout': (item) => launcherUnder(item, item.authority),
  'an authority that is the grandparent of the launcher checkout': (item) =>
    launcherUnder(item, join(item.authority, 'between')),
  // The same directory under two strings: only its identity puts the authority in the checkout, or above it.
  'an authority inside a launcher checkout of the scenario, named by its second spelling':
    insideCheckoutSpelledAgain,
  'an authority that is the parent of a launcher checkout of the scenario, named by its second spelling':
    aboveCheckoutSpelledAgain,
  // Another process takes the first name the writer creates and puts a link to a directory of its own there: what the
  // writer creates next goes through the link, and only the real place of the created directory shows it.
  'a name of the authority replaced by a link while it is created': (item) => {
    const first = join(item.root, 'home');
    const elsewhere = join(item.root, 'elsewhere');
    mkdirSync(elsewhere, { mode: 0o700 });
    const original = fs.mkdirSync;
    const replaced = mock.method(fs, 'mkdirSync', (path: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
      // A name under the link would be created in the directory of the other process: the writer must stop first.
      if (String(path).startsWith(first + sep)) item.throughLink = true;
      const made = original(path, options);
      if (path === first) {
        fs.rmdirSync(first);
        symlinkSync(elsewhere, first);
      }
      return made;
    });
    syncBuiltinESMExports();
    item.restore.push(() => {
      replaced.mock.restore();
      syncBuiltinESMExports();
    });
    // What the link let through is judged by the Then: no approval under the directory of the other process.
    item.authority = join(elsewhere, '.config', 'architect-os', 'step-admission');
  },
  // The directory the writer creates is given another owner by the file system (a volume that assigns its own): every
  // ancestor is held by the account, so the names are created, and only the look at the created authority refuses it.
  'an authority created for another owner': (item) =>
    reportedAs(item, item.authority, (found) => Object.assign(found, { uid: found.uid + 1 })),
  // No owner can be compared: refused before the first name is created.
  'a host with no user identity': (item) => Object.assign(item.host, { uid: () => undefined }),
  // The third name cannot be made: the two the writer made before it are its own to remove.
  'a name of the authority that cannot be created midway': (item) => {
    const refused = dirname(item.authority);
    const original = fs.mkdirSync;
    const replaced = mock.method(fs, 'mkdirSync', (path: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
      if (path === refused) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return original(path, options);
    });
    syncBuiltinESMExports();
    item.restore.push(() => {
      replaced.mock.restore();
      syncBuiltinESMExports();
    });
  },
  'a created name of the authority moved away before the refusal': (item) =>
    afterCreation(item, (authority, taken) => fs.renameSync(authority, taken)),
  // Another directory at the name the writer created and recorded, which is not private: the floor then refuses it.
  'a created name of the authority replaced by another directory before the refusal': (item) => {
    afterCreation(item, (authority, taken) => {
      fs.renameSync(authority, taken);
      mkdirSync(authority, { mode: 0o700 });
      chmodSync(authority, 0o755);
    });
  },
  // The authority named below `<root>/shared`, a directory of the scenario whose mode the change sets: every name of
  // the authority is still to be created under it.
  'an authority below a directory the others can write': (item) => belowShared(item, 0o777),
  'an authority below a directory the group can write': (item) => belowShared(item, 0o770),
  'an authority below a sticky directory the others can write': (item) => belowShared(item, 0o1777),
  'an authority below a directory of another account': (item) =>
    reportedAs(item, belowShared(item, 0o700), (found) => Object.assign(found, { uid: otherAccount() })),
  'an authority below a directory of root': (item) =>
    reportedAs(item, belowShared(item, 0o755), (found) => Object.assign(found, { uid: 0 })),
  // No owner can be compared, and every directory the floor looks at is reported as root's: a floor that compared
  // owners without an identity would find each of them held, and create the names before it refused.
  'a host with no user identity, below directories reported as those of root': (item) => {
    Object.assign(item.host, { uid: () => undefined });
    const original = fs.lstatSync;
    const reported = mock.method(fs, 'lstatSync', (asked: fs.PathLike, options?: fs.StatOptions) => {
      const found = original(asked, options);
      if (found !== undefined && options?.bigint !== true) Object.assign(found, { uid: 0 });
      return found;
    });
    const made = mock.method(fs, 'mkdirSync');
    syncBuiltinESMExports();
    item.created = () => made.mock.callCount();
    item.restore.push(() => {
      const count = made.mock.callCount();
      item.created = () => count;
      reported.mock.restore();
      made.mock.restore();
      syncBuiltinESMExports();
    });
  },
  // Another process takes the last name the writer created, right after the writer read its identity, and puts a
  // private directory of the account there: everything the floor then looks at is in order but that identity.
  'a created name of the authority replaced by a private directory right after its identity was read': (
    item,
  ) => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'aos-taken-')));
    item.taken = join(outside, 'taken');
    item.outside.push(outside);
    const original = fs.lstatSync;
    let done = false;
    // The first look at the created authority that is not the reading of its identity (read in `bigint`).
    const replaced = mock.method(fs, 'lstatSync', (asked: fs.PathLike, options?: fs.StatOptions) => {
      const found = original(asked, options);
      if (!done && asked === item.authority && found !== undefined && options?.bigint !== true) {
        done = true;
        fs.renameSync(item.authority, item.taken!);
        mkdirSync(item.authority, { mode: 0o700 });
      }
      return found;
    });
    syncBuiltinESMExports();
    item.restore.push(() => {
      replaced.mock.restore();
      syncBuiltinESMExports();
    });
  },
  // Once created, the authority is resolved by the system to another spelling of the same directory, as a firmlink
  // would: every name the writer created is its own and every directory above is held, but the place the system
  // gives back is not the one the floor judged.
  'a created authority that the system resolves to another spelling': (item) => {
    const alias = join(item.root, 'alias');
    symlinkSync(dirname(item.authority), alias);
    const original = fs.realpathSync.native;
    const replaced = mock.method(fs.realpathSync, 'native', (path: fs.PathLike) =>
      path === item.authority ? join(alias, basename(item.authority)) : original(path),
    );
    syncBuiltinESMExports();
    item.restore.push(() => {
      replaced.mock.restore();
      syncBuiltinESMExports();
    });
  },
  // Every name is created under ancestors the account holds; one of them is then opened to the others, before the
  // floor judges the created place again.
  'a created parent of the authority opened to the others before the refusal': (item) =>
    afterCreation(item, (authority) => chmodSync(dirname(authority), 0o777)),
  // The second name the writer creates is there, and its identity cannot be read right after: nothing says later
  // that what holds the name is still what the writer made.
  'a created name of the authority whose identity cannot be read': (item) => {
    const unread = join(item.root, 'home', '.config');
    const original = fs.lstatSync;
    let done = false;
    const replaced = mock.method(fs, 'lstatSync', (asked: fs.PathLike, options?: fs.StatOptions) => {
      if (!done && asked === unread && options?.bigint === true) {
        done = true;
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
      return original(asked, options);
    });
    syncBuiltinESMExports();
    item.restore.push(() => {
      replaced.mock.restore();
      syncBuiltinESMExports();
    });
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

/** An account that is neither the one of the scenario nor root. */
const otherAccount = () => (process.getuid!() % 60000) + 1;

/**
 * `<root>/shared`, made with `mode` whatever the file mode mask, and the authority of the scenario named below it,
 * `<root>/shared/home/.config/architect-os/step-admission`, none of whose names exists. Returns `<root>/shared`.
 */
function belowShared(item: Recording, mode: number): string {
  const shared = join(item.root, 'shared');
  mkdirSync(shared, { mode: 0o700 });
  chmodSync(shared, mode);
  item.restore.push(() => chmodSync(shared, 0o700));
  nameAuthority(item, join(shared, 'home', '.config', 'architect-os', 'step-admission'));
  return shared;
}

/**
 * What the file system reports of `path` when the floor looks at it (`lstat`), changed by `change`; the identity of a
 * place, read apart in `bigint`, stays what the system gives. Given back once the act has been judged.
 */
function reportedAs(item: Recording, path: string, change: (found: fs.Stats) => void): void {
  const original = fs.lstatSync;
  const replaced = mock.method(fs, 'lstatSync', (asked: fs.PathLike, options?: fs.StatOptions) => {
    const found = original(asked, options);
    if (asked === path && found !== undefined && options?.bigint !== true) change(found as fs.Stats);
    return found;
  });
  syncBuiltinESMExports();
  item.restore.push(() => {
    replaced.mock.restore();
    syncBuiltinESMExports();
  });
}

/**
 * `change` done to the created authority once the writer has created every name and checked their identities, at its
 * first look at the real place of the whole (`realpathSync.native` of the authority itself). The directory it takes
 * away goes to `taken`, outside the root of the scenario, so that the root shows only what the writer left.
 */
function afterCreation(item: Recording, change: (authority: string, taken: string) => void): void {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'aos-taken-')));
  item.taken = join(outside, 'taken');
  item.outside.push(outside);
  const original = fs.realpathSync.native;
  let done = false;
  const replaced = mock.method(fs.realpathSync, 'native', (path: fs.PathLike) => {
    if (!done && path === item.authority) {
      done = true;
      change(item.authority, item.taken!);
    }
    return original(path);
  });
  syncBuiltinESMExports();
  item.restore.push(() => {
    replaced.mock.restore();
    syncBuiltinESMExports();
  });
}

Given('the recording of the approval is changed by {string}', function (change: string) {
  RECORDING_CHANGES[change]!(recording(this));
});

Given('the file system counts what the writer asks of it', function () {
  const item = recording(this);
  // Every call by which the floor looks at a path: none is made for a path refused by its spelling alone.
  const asked = [
    mock.method(fs, 'lstatSync'),
    mock.method(fs, 'mkdirSync'),
    mock.method(fs.realpathSync, 'native'),
  ];
  syncBuiltinESMExports();
  this.state['fileSystemAsked'] = asked;
  item.restore.push(() => {
    for (const method of asked) method.mock.restore();
    syncBuiltinESMExports();
  });
});

Then(
  'recording the approval is refused with {string} and the file system was asked nothing',
  function (code: string) {
    const item = recording(this);
    assert.equal(item.refusal, code);
    const asked = stored<{ mock: { callCount(): number } }[]>(this, 'fileSystemAsked');
    assert.deepEqual(
      asked.map((method) => method.mock.callCount()),
      [0, 0, 0],
    );
  },
);

Given('the file mode mask of the host lets others read what it creates', function () {
  const item = recording(this);
  const mask = process.umask(0o022);
  item.restore.push(() => process.umask(mask));
});

Then(
  'recording the approval is refused with {string} and nothing is created anywhere',
  function (code: string) {
    const item = recording(this);
    assert.equal(item.refusal, code);
    // Refused before any name was created: the refusal names nothing left behind (a refusal without the field, of a
    // floor before the retrait, names nothing either).
    assert.deepEqual(item.left ?? [], []);
    // Not a directory, not a name: the tree of the scenario is as the change left it, byte for byte.
    assert.deepEqual(entries(item.root), item.before);
    assert.equal(existsSync('step-admission'), false);
    assert.equal(existsSync(NEVER_CREATED), false);
  },
);

Given('the authority is named by a case variant of a launcher checkout of the scenario', function () {
  const item = recording(this);
  launcherUnder(item, item.root);
  item.checkout = join(item.root, 'checkout');
  nameAuthority(item, join(caseVariant(item.checkout), 'step-admission'));
});

Then(
  'where the file system folds case the recording is refused with {string} and nothing is created in the checkout, and where it keeps case the approval is recorded at its own real place, apart from the checkout',
  function (code: string) {
    const item = recording(this);
    // The checkout holds its launcher alone, whatever the file system made of the variant.
    assert.deepEqual(entries(item.checkout!), { 'packages/': '', 'packages/sandbox/': '' });
    if (foldsCase(item.root)) {
      assert.equal(item.refusal, code);
      assert.deepEqual(entries(item.root), item.before);
    } else {
      // A name of its own beside the checkout: recorded there, and its real place is the name it was recorded under.
      assert.equal(item.refusal, undefined);
      assert.equal(item.path, approvalPath(item));
      assert.equal(realpathSync.native(item.path!), item.path);
      assert.ok(relative(item.checkout!, item.path!).startsWith('..' + sep));
    }
  },
);

Given(
  'a session left the approval of the Plan in an authority of its worktree, named by a case variant of the worktree',
  function () {
    const item = recording(this);
    const worktree = join(item.root, 'worktree');
    // What a session can write in its worktree: a private directory and a valid approval of this Plan in it.
    mkdirSync(join(worktree, 'step-admission'), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(worktree, 'step-admission', `approval.${item.asked}.json`),
      JSON.stringify(item.decision) + '\n',
      { mode: 0o600 },
    );
    item.worktree = worktree;
    nameAuthority(item, join(caseVariant(worktree), 'step-admission'));
  },
);

Then(
  'where the file system folds case the reading is refused with {string}, and where it keeps case with {string}; never is the approval of the session read',
  function (folded: string, kept: string) {
    const item = recording(this);
    assert.equal(item.read, undefined);
    assert.equal(item.refusal, foldsCase(item.root) ? folded : kept);
    assert.deepEqual(entries(item.root), item.before);
  },
);

/** An inode number a JavaScript number cannot hold: 2^60 + 1 reads as 2^60 without `bigint`. */
const LARGE_INODE = 2n ** 60n + 1n;

Given('the file system gives the authority an inode number above 2^53', function () {
  const item = recording(this);
  mkdirSync(item.authority, { recursive: true, mode: 0o700 });
  const original = fs.lstatSync;
  const replaced = mock.method(fs, 'lstatSync', (path: fs.PathLike, options?: fs.StatOptions) => {
    const found = original(path, options);
    if (path !== item.authority || found === undefined) return found;
    return Object.assign(found, { ino: options?.bigint ? LARGE_INODE : Number(LARGE_INODE) });
  });
  syncBuiltinESMExports();
  item.restore.push(() => {
    replaced.mock.restore();
    syncBuiltinESMExports();
  });
});

Then('the identity of the authority names that inode number whole', function () {
  const item = recording(this);
  const { dev } = fs.lstatSync(item.authority, { bigint: true });
  try {
    assert.equal(identityOf(item.authority), `${dev}:${LARGE_INODE}`);
  } finally {
    while (item.restore.length > 0) item.restore.pop()!();
  }
});

Then('the refusal names nothing left behind', function () {
  assert.deepEqual(recording(this).left, []);
});

Then(
  'recording the approval is refused with {string}, the replacing directory is left in place, and the refusal names it and each created name above it',
  function (code: string) {
    const item = recording(this);
    assert.equal(item.refusal, code);
    // The authority and the three names above it that the writer created, from the deepest, none removed.
    const config = dirname(dirname(item.authority));
    assert.deepEqual(item.left, [item.authority, dirname(item.authority), config, dirname(config)]);
    assert.equal(dirname(config), join(item.root, 'home'));
    assert.deepEqual(readdirSync(item.authority), []);
    assert.equal(lstatSync(item.authority).isDirectory(), true);
    // The directory the writer created is the one the change took away, still where the change put it.
    assert.equal(lstatSync(item.taken!).isDirectory(), true);
  },
);

Then(
  'recording the approval is refused with {string} and the authority holds no approval',
  function (code: string) {
    const item = recording(this);
    assert.equal(item.refusal, code);
    // Nothing is created through a name the writer made that is no longer a directory.
    assert.equal(item.throughLink ?? false, false);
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
  // The recorded authority is private and of the account; a directory above it is one another account could write
  // or owns, and could put another directory in the place of the authority.
  'a parent of the authority opened to the others': (item) => chmodSync(dirname(item.authority), 0o777),
  'a parent of the authority opened to the group': (item) => chmodSync(dirname(item.authority), 0o770),
  'a grandparent of the authority opened to the others': (item) =>
    chmodSync(dirname(dirname(item.authority)), 0o777),
  'a parent of the authority of another account': (item) =>
    reportedAs(item, dirname(item.authority), (found) => Object.assign(found, { uid: otherAccount() })),
  'an absent authority directory below a directory the others can write': (item) => {
    rmSync(item.authority, { recursive: true });
    chmodSync(dirname(item.authority), 0o777);
  },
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
  ...Object.fromEntries(
    ['a dot segment', 'a final slash'].map((spelling) => [
      `an authority named with ${spelling}`,
      (item: Recording) => nameAuthority(item, SPELLINGS[spelling]!(item.authority)),
    ]),
  ),
  'an authority named through a link, then back by a dot-dot into the launcher checkout': (item) =>
    nameAuthority(item, backIntoCheckout(item)),
  'an authority that is the parent of the worktree': (item) => {
    item.worktree = join(item.authority, 'worktree');
    mkdirSync(item.worktree);
  },
  'an authority that is the grandparent of the worktree': (item) => {
    item.worktree = join(item.authority, 'between', 'worktree');
    mkdirSync(item.worktree, { recursive: true });
  },
  'an authority that is the parent of the launcher checkout': (item) => launcherUnder(item, item.authority),
  'an authority that is the grandparent of the launcher checkout': (item) =>
    launcherUnder(item, join(item.authority, 'between')),
  'an authority whose parent is a file': (item) => {
    writeFileSync(join(item.root, 'parent'), '');
    Object.assign(item.host, { authority: () => join(item.root, 'parent', 'step-admission') });
  },
  // What a session can write in its worktree: a private directory and a valid approval of this Plan in it, read
  // through the second spelling of the worktree, or of the authority above it.
  'an authority inside the worktree, named by its second spelling': (item) => {
    const worktree = join(item.root, 'worktree');
    mkdirSync(join(worktree, 'step-admission'), { recursive: true, mode: 0o700 });
    fs.copyFileSync(approvalPath(item), join(worktree, 'step-admission', `approval.${item.asked}.json`));
    item.worktree = worktree;
    nameAuthority(item, join(spelledAgain(item, worktree), 'step-admission'));
  },
  'an authority that is the parent of the worktree, named by its second spelling': (item) => {
    item.worktree = join(item.authority, 'worktree');
    mkdirSync(item.worktree);
    nameAuthority(item, spelledAgain(item, item.authority));
  },
  'an authority inside a launcher checkout of the scenario, named by its second spelling': (item) => {
    const approval = readFileSync(approvalPath(item));
    insideCheckoutSpelledAgain(item);
    mkdirSync(join(item.checkout!, 'step-admission'), { mode: 0o700 });
    writeFileSync(join(item.checkout!, 'step-admission', `approval.${item.asked}.json`), approval, {
      mode: 0o600,
    });
  },
  'an authority that is the parent of a launcher checkout of the scenario, named by its second spelling':
    aboveCheckoutSpelledAgain,
  // The floor resolves no worktree against the working directory: a relative one has no place.
  'a relative worktree': (item) => {
    item.worktree = 'worktree';
  },
  // The working directory itself, which exists and is apart from the authority: only its form refuses it.
  'a worktree named by a dot': (item) => {
    item.worktree = '.';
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
    item.read = readPlanApproval(item.asked, item.host, item.worktree);
    item.refusal = undefined;
  } catch (error) {
    item.refusal = (error as Error).message;
  } finally {
    while (item.restore.length > 0) item.restore.pop()!();
  }
});

Then('the writer never asked the file system to create a name', function () {
  assert.equal(recording(this).created!(), 0);
});

Then(
  'recording the approval is refused with {string}, the name whose identity could not be read is left in place, and the refusal names it and the created name above it',
  function (code: string) {
    const item = recording(this);
    assert.equal(item.refusal, code);
    const home = join(item.root, 'home');
    // From the deepest: the name without an identity, never removed, then the name above it, which holds it.
    assert.deepEqual(item.left, [join(home, '.config'), home]);
    assert.deepEqual(entries(item.root), { ...item.before, 'home/': '', 'home/.config/': '' });
  },
);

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

Given(
  'a launcher checkout of the scenario beside the authority, whose nearest present ancestor holds both',
  function () {
    const item = recording(this);
    // `<root>/checkout` beside `<root>/home/.config/architect-os/step-admission`, which does not exist yet: `<root>`, its
    // nearest present ancestor, is an ancestor of the checkout, and a directory still to be created is the ancestor of
    // nothing.
    assert.equal(existsSync(join(item.root, 'home')), false);
    launcherUnder(item, item.root);
  },
);
