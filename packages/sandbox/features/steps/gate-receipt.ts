import assert from 'node:assert/strict';
import fs, {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mock } from 'node:test';
import { syncBuiltinESMExports } from 'node:module';
import {
  publishGateReceipt,
  readGateReceipt,
  readGateVerdict,
  reportDestination,
} from '../../src/gate-receipt.js';
import { Given, Then, stored } from './helpers.js';

const sha = 'd'.repeat(40),
  another = 'b'.repeat(40);
const value = JSON.stringify({ job: 'linux', sha, count: 1, pickles: ['test'] });
const report = '# Porte de test, job linux : VERTE\n\n- tête : ' + sha + '\n';
const hash = (a: string, b: string) =>
  createHash('sha256')
    .update(JSON.stringify([a, b]))
    .digest('hex');
type Fixture = { dir: string; root: string; tree: string; run: string; file: string };
const write = (r: Fixture, a = sha, b = value, c = report) =>
  publishGateReceipt(r.root, r.tree, r.run, a, b, c);
Given('a private Gate state and a checkout with a green Linux proof', function () {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-receipt-'))),
    root = join(dir, 'root'),
    tree = join(dir, 'work'),
    run = join(root, 'run', 'rAbCd12');
  for (const p of [join(root, 'state'), tree, run]) mkdirSync(p, { recursive: true, mode: 0o700 });
  const st = statSync(tree, { bigint: true });
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  this.state['receiptFixture'] = {
    dir,
    root,
    tree,
    run,
    file: join(root, 'state', 'gate', st.dev + '-' + st.ino, 'latest.json'),
  };
});
Then('the Gate receipt carries the original report, base, commit and directory identities', function () {
  const r = stored<Fixture>(this, 'receiptFixture');
  assert.equal(readGateReceipt(r.root, r.tree), undefined);
  assert.equal(existsSync(join(r.root, 'state', 'gate')), false);
  write(r);
  const identity = (p: string) => {
    const st = statSync(p, { bigint: true });
    return { device: String(st.dev), inode: String(st.ino) };
  };
  assert.deepEqual(JSON.parse(readFileSync(r.file, 'utf8')), {
    version: 'architect-os-gate/v1',
    job: 'linux',
    sha,
    run: 'rAbCd12',
    base: value,
    report,
    digest: hash(value, report),
    root: identity(r.root),
    checkout: identity(r.tree),
  });
  assert.equal(statSync(r.file).mode & 0o777, 0o600);
  symlinkSync(r.tree, join(r.dir, 'alias'));
  assert.equal(readGateReceipt(r.root, join(r.dir, 'alias')), sha);
  const secondReport = report.replace(sha, another),
    secondBase = value.replace(sha, another);
  write(r, another, secondBase, secondReport);
  rmSync(r.run, { recursive: true });
  assert.equal(readGateReceipt(r.root, r.tree), another);
  assert.deepEqual(fs.readdirSync(dirname(r.file)), ['latest.json']);
});
/** One publication the Gate must refuse: its base document, its report, and where it is published from. */
interface Publication {
  readonly doc: Record<string, unknown>;
  sha: string;
  text: string;
  run: string;
  root: string;
  tree: string;
}

type Spoil = (p: Publication, r: Fixture) => void;

const regular = (r: Fixture) => {
  const file = join(r.dir, 'regular');
  writeFileSync(file, '');
  return file;
};

/** The ways a publication is invalid: the document, the commit, the report, or the places it is published from. */
const INVALID_PUBLICATION: Record<string, Spoil> = {
  job: (p) => void (p.doc['job'] = 'macos'),
  'base commit': (p) => void (p.doc['sha'] = another),
  count: (p) => void (p.doc['count'] = 2),
  'negative count': (p) => void (p.doc['count'] = -1),
  shape: (p) => void (p.doc['extra'] = true),
  pickles: (p) => void (p.doc['pickles'] = [9]),
  sha: (p) => void (p.sha = 'BAD'),
  'red report': (p) => void (p.text = p.text.replace('VERTE', 'ROUGE')),
  'report commit': (p) => void (p.text = p.text.replace(sha, another)),
  'workflow prefix': (p) => void (p.text = 'discard\n' + p.text),
  'report line': (p) => void (p.text = p.text.replace('- tête :', 'another - tête :')),
  'run directory': (p, r) => void (p.run = join(r.dir, 'rAbCd12')),
  'run name': (p) => void (p.run = join(p.root, 'run', 'xAbCd12')),
  'regular checkout': (p, r) => void (p.tree = regular(r)),
  'regular root': (p, r) => {
    p.root = regular(r);
    p.run = join(p.root, 'run', 'rAbCd12');
  },
};

Then(
  'the Gate refuses to publish an invalid {string} and keeps its previous receipt',
  function (kind: string) {
    const r = stored<Fixture>(this, 'receiptFixture');
    write(r);
    const spoil = INVALID_PUBLICATION[kind];
    if (spoil === undefined) assert.fail(kind);
    const p: Publication = {
      doc: JSON.parse(value),
      sha,
      text: report,
      run: r.run,
      root: r.root,
      tree: r.tree,
    };
    spoil(p, r);
    assert.throws(() => publishGateReceipt(p.root, p.tree, p.run, p.sha, JSON.stringify(p.doc), p.text));
    assert.equal(readGateReceipt(r.root, r.tree), sha);
  },
);

/** One retained receipt the reader must refuse: the record read back, and the places it is read from. */
interface Retained {
  readonly record: Record<string, any>;
  readonly other: string;
  root: string;
  tree: string;
}

type Corrupt = (c: Retained, r: Fixture) => void;

/** Edits of the record itself, written back over the retained file. */
const RECORD_EDITS: Record<string, Corrupt> = {
  version: (c) => void (c.record['version'] = 'v0'),
  job: (c) => void (c.record['job'] = 'macos'),
  commit: (c) => void (c.record['sha'] = another),
  'run identifier': (c) => void (c.record['run'] = 'r!'),
  'uppercase sha': (c) => void (c.record['sha'] = 'A'.repeat(40)),
  'malformed sha prefix': (c) => void (c.record['sha'] = 'x' + sha),
  'malformed sha suffix': (c) => void (c.record['sha'] = sha + 'x'),
  'root device': (c) => void (c.record['root'].device += '1'),
  'root inode': (c) => void (c.record['root'].inode += '1'),
  'checkout device': (c) => void (c.record['checkout'].device += '1'),
  'checkout inode': (c) => void (c.record['checkout'].inode += '1'),
  digest: (c) => void (c.record['digest'] = 'a'.repeat(64)),
  'report bytes': (c) => void (c.record['report'] += 'changed'),
  'base bytes': (c) => void (c.record['base'] += ' '),
  'green digest over red bytes': (c) => {
    c.record['report'] = c.record['report'].replace('VERTE', 'ROUGE');
    c.record['digest'] = hash(c.record['base'], c.record['report']);
  },
  'extra field': (c) => void (c.record['extra'] = 'v'),
};

/** Edits of the file, its directory or the places the reader is given: the record stays as published. */
const FILE_EDITS: Record<string, Corrupt> = {
  'linked directory': (c, r) => {
    renameSync(dirname(r.file), c.other);
    symlinkSync(c.other, dirname(r.file));
  },
  'linked root': (c, r) => {
    symlinkSync(r.root, c.other);
    c.root = c.other;
  },
  'separate checkout': (c) => {
    mkdirSync(c.other);
    c.tree = c.other;
  },
  hardlinked: (c, r) => linkSync(r.file, c.other),
  linked: (c, r) => {
    renameSync(r.file, c.other);
    symlinkSync(c.other, r.file);
  },
  'readable by another account': (_, r) => chmodSync(r.file, 0o644),
  'extra permission bits': (_, r) => chmodSync(r.file, 0o1600),
  malformed: (_, r) => writeFileSync(r.file, '{'),
  'directory at latest': (_, r) => {
    rmSync(r.file);
    mkdirSync(r.file);
  },
};

Then('the Gate reader refuses a {string} receipt', function (kind: string) {
  const r = stored<Fixture>(this, 'receiptFixture');
  write(r);
  const c: Retained = {
    record: JSON.parse(readFileSync(r.file, 'utf8')),
    other: join(r.dir, 'other'),
    root: r.root,
    tree: r.tree,
  };
  const edit = RECORD_EDITS[kind] ?? FILE_EDITS[kind];
  if (edit === undefined) assert.fail(kind);
  edit(c, r);
  if (kind in RECORD_EDITS) writeFileSync(r.file, JSON.stringify(c.record));
  assert.equal(readGateReceipt(c.root, c.tree), undefined);
});
Then('a failed Gate publication keeps the previous receipt and removes its partial copy', function () {
  const r = stored<Fixture>(this, 'receiptFixture');
  write(r);
  const seen: { fd: number; mode: number; flags: number }[] = [];
  const rawOpen = fs.openSync;
  const hook = mock.method(fs, 'openSync', (path: fs.PathLike, flags: number, mode?: number) => {
    const fd = rawOpen(path, flags, mode);
    if (String(path).includes('publish-')) seen.push({ fd, mode: mode!, flags });
    return fd;
  });
  const rename = mock.method(fs, 'renameSync', () => {
    throw Error('fixture publish failure');
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => write(r), /fixture publish failure/);
  } finally {
    hook.mock.restore();
    rename.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(
    seen.map(({ mode, flags }) => [mode, flags]),
    [[0o600, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW]],
  );
  assert.throws(() => fs.fstatSync(seen[0]!.fd), { code: 'EBADF' });
  assert.deepEqual(fs.readdirSync(dirname(r.file)), ['latest.json']);
  assert.equal(readGateReceipt(r.root, r.tree), sha);
});

/** The kinds that publish or read without a retained receipt, or that fail the publication itself. */
const PLAIN: Record<string, (r: Fixture) => void> = {
  'invalid directory message': (r) => {
    const file = join(r.dir, 'file');
    writeFileSync(file, '');
    assert.throws(
      () => publishGateReceipt(r.root, file, r.run, sha, value, report),
      /GATE_RECEIPT_DIRECTORY_INVALID/,
    );
  },
  'invalid proof message': (r) => {
    assert.throws(() => write(r, sha, value, 'red'), /GATE_RECEIPT_PROOF_INVALID/);
  },
  'incomplete hash prefix': (r) => incompleteHash(r, 'x' + sha),
  'incomplete hash suffix': (r) => incompleteHash(r, sha + 'x'),
  'run prefix': (r) => publishFromRun(r, 'xrAbCd12'),
  'run suffix': (r) => publishFromRun(r, 'rAbCd12x'),
  'private durability': privateDurability,
  'missing receipt': (r) => {
    mkdirSync(dirname(r.file), { recursive: true, mode: 0o700 });
    assert.equal(readGateReceipt(r.root, r.tree), undefined);
  },
};

function incompleteHash(r: Fixture, bad: string): void {
  assert.throws(() => write(r, bad, value.replace(sha, bad), report.replace(sha, bad)));
}

function publishFromRun(r: Fixture, name: string): void {
  assert.throws(() => publishGateReceipt(r.root, r.tree, join(r.root, 'run', name), sha, value, report));
}

/** The calls of a publication on the file system, each noted in `events` by the descriptor it names. */
function hookPublication(r: Fixture, opened: Map<number, string>, events: string[]) {
  const rawOpen = fs.openSync,
    rawClose = fs.closeSync,
    rawSync = fs.fsyncSync,
    rawRename = fs.renameSync;
  return [
    mock.method(fs, 'openSync', (path: fs.PathLike, flags: number, mode?: number) => {
      const fd = rawOpen(path, flags, mode);
      if (String(path).includes('/publish-') || String(path) === dirname(r.file)) {
        const directory = String(path) === dirname(r.file);
        assert.equal(
          flags,
          directory
            ? fs.constants.O_DIRECTORY | fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
            : fs.constants.O_NOFOLLOW | fs.constants.O_EXCL | fs.constants.O_CREAT | fs.constants.O_WRONLY,
        );
        opened.set(fd, directory ? 'parent' : 'file');
        events.push('open ' + opened.get(fd));
      }
      return fd;
    }),
    mock.method(fs, 'fsyncSync', (fd: number) => {
      events.push('sync ' + opened.get(fd));
      rawSync(fd);
    }),
    mock.method(fs, 'closeSync', (fd: number) => {
      if (opened.has(fd)) {
        events.push('close ' + opened.get(fd));
        opened.delete(fd);
      }
      rawClose(fd);
    }),
    mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
      assert.equal(to, r.file);
      events.push('rename');
      rawRename(from, to);
    }),
  ];
}

/** What a publication does to the file system, in order: the private file is synced and closed before the rename. */
function privateDurability(r: Fixture): void {
  const opened = new Map<number, string>();
  const events: string[] = [];
  const hooks = hookPublication(r, opened, events);
  syncBuiltinESMExports();
  try {
    write(r);
  } finally {
    for (const hook of hooks) hook.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(events, [
    'open file',
    'sync file',
    'close file',
    'rename',
    'open parent',
    'sync parent',
    'close parent',
  ]);
  assert.equal(opened.size, 0);
}

/** What the reader saw of the descriptor of the retained file while the kind's fault was in place. */
interface Seen {
  descriptor: number;
  read: boolean;
  readonly close: number[];
}

/** The calls of the reader on the file system, each wrapped to apply the fault of `kind` and to note what it saw. */
function hookReader(r: Fixture, kind: string, seen: Seen) {
  const rawFstat = fs.fstatSync,
    rawLstat = fs.lstatSync,
    rawRead = fs.readFileSync,
    rawReal = fs.realpathSync,
    rawClose = fs.closeSync;
  return [
    mock.method(fs, 'lstatSync', (path: fs.PathLike, opt?: { bigint?: boolean }) => {
      if (kind === 'physical identities' && (path === r.root || path === r.tree))
        assert.equal(opt?.bigint, true);
      const st = rawLstat(path, { bigint: true });
      if (path === r.file && kind === 'changed named inode') st.ino += 1n;
      if (path === r.file && (kind === 'changed named device' || kind === 'alternate device')) st.dev += 1n;
      return st;
    }),
    mock.method(fs, 'fstatSync', (fd: number) => {
      seen.descriptor = fd;
      const st = rawFstat(fd, { bigint: true });
      if (kind === 'alternate uid') st.uid += 1n;
      if (kind === 'alternate device') st.dev += 1n;
      return st;
    }),
    mock.method(fs, 'readFileSync', (fd: number, encoding: BufferEncoding) => {
      seen.read = true;
      assert.equal(encoding, 'utf8');
      return rawRead(fd, encoding);
    }),
    mock.method(fs, 'realpathSync', (path: fs.PathLike) =>
      kind === 'moved parent after reading' && seen.read && path === dirname(r.file) ? r.dir : rawReal(path),
    ),
    mock.method(fs, 'closeSync', (fd: number) => {
      seen.close.push(fd);
      rawClose(fd);
    }),
  ];
}

/** Reads the retained receipt through the hooks of `kind`, and holds that its one descriptor is closed. */
function readThroughHooks(r: Fixture, kind: string): void {
  const rawFstat = fs.fstatSync;
  const seen: Seen = { descriptor: -1, read: false, close: [] };
  const hooks = hookReader(r, kind, seen);
  syncBuiltinESMExports();
  let result;
  try {
    result = readGateReceipt(r.root, r.tree);
  } finally {
    for (const hook of hooks) hook.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(
    result,
    kind === 'physical identities' || kind === 'invalid encoding option' ? sha : undefined,
  );
  assert.ok(seen.descriptor >= 0);
  assert.deepEqual(seen.close, [seen.descriptor]);
  assert.throws(() => rawFstat(seen.descriptor), { code: 'EBADF' });
}

Then('the retained Gate receipt exercises {string}', function (kind: string) {
  const r = stored<Fixture>(this, 'receiptFixture');
  const plain = PLAIN[kind];
  if (plain !== undefined) return plain(r);
  write(r);
  if (kind === 'unsafe state directory') {
    chmodSync(dirname(r.file), 0o755);
    assert.equal(readGateReceipt(r.root, r.tree), undefined);
    return;
  }
  readThroughHooks(r, kind);
});

Then(
  'a checked Gate receipt whose report names the destination {string} reads as that commit and its destination',
  function (destination: string) {
    const r = stored<Fixture>(this, 'receiptFixture');
    const named =
      report +
      '- premier parent : ' +
      another +
      '\n- destination : refs/remotes/origin/main à ' +
      destination +
      ', 1 commit(s) jugé(s)\n';
    write(r, sha, value, named);
    assert.deepEqual(readGateVerdict(r.root, r.tree), { sha, destination: reportDestination(named) });
    assert.equal(readGateReceipt(r.root, r.tree), sha);
  },
);

Then('the destination of the Gate report {string} is {string}', function (text: string, expected: string) {
  assert.equal(reportDestination(text.replaceAll('{lf}', '\n')), expected === 'none' ? undefined : expected);
});
