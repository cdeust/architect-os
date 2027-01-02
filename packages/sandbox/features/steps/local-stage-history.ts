import assert from 'node:assert/strict';
import child, { type SpawnSyncOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, {
  chmodSync,
  existsSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { mock } from 'node:test';
import {
  acceptLocalStage,
  interruptedIntentCommit,
  localStageCommit,
  pendingPlanCommit,
  readLocalIntent,
  recordLocalStage,
  requireLocalAcceptance,
  verifiedPlanRevision,
  verifyLocalStage,
  type LocalStage,
} from '../../src/local-stage-history.js';
import { gitBytesInFixture, gitInFixture } from '../git-fixture.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

const intent = { 'intent.md': '\uFEFF# Décision\r\n' };
const spec = { 'spec.md': 'Design\n', 'define.json': '{"v":1}\n', 'define-review.json': '{"v":2}\n' };
const plan = {
  'plan.md': '# Plan\n',
  'reviewed-plan.json': '{"v":3}\n',
  'grounded-policy.json': '{"v":4}\n',
};
const stages = { intent, spec, plan };
const refused = (run: () => unknown) => assert.throws(run, { message: 'LOCAL_STAGE_INVALID' });
const session = (world: SandboxWorld) => stored<string>(world, 'privateHistory');
const repository = (home: string) => join(home, '.stages.git');

function fresh(world: SandboxWorld) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'aos-local-history-')));
  world.cleanups.push(() => rmSync(home, { force: true, recursive: true }));
  return home;
}

Given('a private local planning session', function () {
  this.state['privateHistory'] = fresh(this);
});

When('the host proposes a local Intent', function () {
  const home = session(this);
  const commit = recordLocalStage(home, 'intent', intent, null);
  assert.equal(localStageCommit(home, 'intent'), commit);
  assert.equal(readLocalIntent(home), intent['intent.md']);
});

When('the host proposes and accepts each local revision in order', function () {
  const home = session(this);
  let parent: string | null = null;
  for (const stage of Object.keys(stages) as LocalStage[]) {
    const commit = recordLocalStage(home, stage, stages[stage], parent);
    assert.match(commit, /^[0-9a-f]{40}$/);
    assert.equal(localStageCommit(home, stage), commit);
    refused(() => requireLocalAcceptance(home, stage, commit));
    refused(() => acceptLocalStage(home, stage, parent ?? '0'.repeat(40)));
    acceptLocalStage(home, stage, commit);
    acceptLocalStage(home, stage, commit);
    requireLocalAcceptance(home, stage, commit);
    parent = commit;
  }
});

Then('Git holds exactly the three approved revisions with the original bytes', function () {
  const home = session(this);
  const root = repository(home);
  const git = (...args: string[]) => gitInFixture(root, args);
  assert.equal(git('rev-parse', '--is-bare-repository'), 'true\n');
  assert.equal(git('remote'), '');
  assert.equal(existsSync(join(root, 'index')), false);
  assert.equal(existsSync(join(home, '.git')), false);
  const commits = git('rev-list', '--reverse', 'HEAD').trim().split('\n');
  const files: string[] = [];
  assert.equal(commits.length, 3);
  for (const [index, stage] of (Object.keys(stages) as LocalStage[]).entries()) {
    const sha = commits[index]!;
    verifyLocalStage(home, stage, stages[stage], commits[index - 1] ?? null, sha);
    requireLocalAcceptance(home, stage, sha);
    for (const ref of ['proposed', 'approved']) {
      assert.equal(git('rev-parse', `refs/${ref}/${stage}`), sha + '\n');
    }
    files.push(...Object.keys(stages[stage]));
    assert.equal(git('ls-tree', '--name-only', sha), files.sort().join('\n') + '\n');
    for (const [name, text] of Object.entries(stages[stage])) {
      assert.equal(git('cat-file', 'blob', `HEAD:${name}`), text);
    }
  }
  assert.equal(readLocalIntent(home), intent['intent.md']);
});

Then('the next local revision needs the approved Intent and the exact parent', function () {
  const home = session(this);
  const first = localStageCommit(home, 'intent');
  // Reject before writing any tree or advancing the tip, even if later verification would fail.
  const objects = () => gitInFixture(repository(home), ['cat-file', '--batch-all-objects', '--batch-check']);
  const before = objects();
  assert.equal(interruptedIntentCommit(home, intent['intent.md']), first);
  refused(() => interruptedIntentCommit(home, intent['intent.md'] + ' '));
  refused(() => requireLocalAcceptance(home, 'intent', first));
  refused(() => recordLocalStage(home, 'spec', spec, first));
  assert.equal(objects(), before);
  refused(() => recordLocalStage(home, 'intent', intent, null));
  refused(() => localStageCommit(home, 'spec'));
  acceptLocalStage(home, 'intent', first);
  assert.equal(interruptedIntentCommit(home, intent['intent.md']), first);
  assert.equal(objects(), before);
  refused(() => recordLocalStage(home, 'spec', spec, null));
  refused(() => recordLocalStage(home, 'spec', spec, '0'.repeat(40)));
  refused(() => recordLocalStage(home, 'plan', plan, first));
  refused(() => recordLocalStage(home, 'spec', { 'spec.md': spec['spec.md'] }, first));
  const second = recordLocalStage(home, 'spec', spec, first);
  refused(() => interruptedIntentCommit(home, intent['intent.md']));
  acceptLocalStage(home, 'spec', second);
});

Then('an approved local Spec cannot be rewritten or reused as the Plan', function () {
  const home = session(this);
  const first = localStageCommit(home, 'intent');
  const second = localStageCommit(home, 'spec');
  refused(() => acceptLocalStage(home, 'spec', first));
  refused(() => requireLocalAcceptance(home, 'spec', first));
  refused(() => acceptLocalStage(home, 'plan', second));
  refused(() => recordLocalStage(home, 'spec', spec, first));
  refused(() => recordLocalStage(home, 'plan', plan, first));
  assert.equal(gitInFixture(repository(home), ['rev-parse', 'HEAD']), second + '\n');
});

Then('a changed page, companion, parent or decision refuses the local history', function () {
  const home = session(this);
  const first = localStageCommit(home, 'intent');
  const second = localStageCommit(home, 'spec');
  const third = localStageCommit(home, 'plan');
  const digest = createHash('sha256').update(intent['intent.md']).digest('hex');
  assert.equal(verifiedPlanRevision(home, digest, spec, plan), third);
  refused(() => verifiedPlanRevision(home, '0'.repeat(64), spec, plan));
  refused(() => verifiedPlanRevision(home, digest, { ...spec, 'spec.md': 'changed' }, plan));
  refused(() => verifiedPlanRevision(home, digest, spec, { ...plan, 'grounded-policy.json': '{}' }));
  refused(() => verifyLocalStage(home, 'spec', spec, null, second));
  refused(() => verifyLocalStage(home, 'spec', spec, first, third));
  for (const name of Object.keys(spec)) {
    refused(() => verifyLocalStage(home, 'spec', { ...spec, [name]: 'other' }, first, second));
  }
  for (const name of Object.keys(plan)) {
    refused(() => verifyLocalStage(home, 'plan', { ...plan, [name]: 'other' }, second, third));
  }
  const root = repository(home);
  gitInFixture(root, ['update-ref', '-d', 'refs/approved/intent']);
  refused(() => verifiedPlanRevision(home, digest, spec, plan));
  refused(() => requireLocalAcceptance(home, 'plan', third));
  gitInFixture(root, ['update-ref', 'refs/approved/intent', second]);
  refused(() => verifyLocalStage(home, 'spec', spec, first, second));
  gitInFixture(root, ['update-ref', 'refs/approved/intent', first]);
  gitInFixture(root, ['update-ref', 'refs/proposed/spec', first]);
  refused(() => requireLocalAcceptance(home, 'plan', third));
  gitInFixture(root, ['update-ref', 'refs/proposed/spec', second]);
  gitInFixture(root, ['update-ref', 'refs/heads/stages', first]);
  refused(() => readLocalIntent(home));
});

Then('a Plan with altered ancestors, extra files or executable pages cannot be accepted', function () {
  const home = session(this);
  const root = repository(home);
  const second = localStageCommit(home, 'spec');
  const git = (...args: string[]) => gitInFixture(root, args).trim();
  const tree = git('ls-tree', 'HEAD') + '\n';
  const extra = git('ls-tree', 'HEAD', 'intent.md').replace('intent.md', 'extra.md') + '\n';
  const other = git('rev-parse', 'HEAD:plan.md');
  git('update-ref', '-d', 'refs/approved/plan');
  for (const changed of [
    tree.replace(git('rev-parse', second + ':intent.md'), other),
    tree.replace('100644', '100755'),
    tree + extra,
    tree.replace('plan.md\n', 'plan.md \n'),
  ]) {
    const object = gitBytesInFixture(root, ['mktree'], Buffer.from(changed)).toString().trim();
    const commit = git(
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit-tree',
      object,
      '-p',
      second,
      '-m',
      'altered proposal',
    );
    git('update-ref', 'refs/heads/stages', commit);
    git('update-ref', 'refs/proposed/plan', commit);
    refused(() => acceptLocalStage(home, 'plan', commit));
    assert.equal(git('for-each-ref', 'refs/approved/plan'), '');
  }
});

Then('the local Intent refuses an extra file, wrong name, lossy text or credential', function () {
  const secretShape = 'ghp' + '_' + 'a'.repeat(20);
  let converted = false;
  const object = {
    valueOf() {
      converted = true;
      return 'unexpected';
    },
  };
  const invalid: Record<string, string>[] = [
    { ...intent, extra: 'unexpected' },
    Object.assign(Object.create(intent), { other: 'not an own intent' }),
    { 'intent.md': object as unknown as string },
    {
      get 'intent.md'(): string {
        throw Error(secretShape);
      },
    },
    { '../intent.md': 'other' },
    { 'intent.md': '\ud800' },
    { 'intent.md': secretShape },
  ];
  const home = session(this);
  const stage = mock.method(fs, 'mkdtempSync');
  syncBuiltinESMExports();
  try {
    // A later Git read can also reject lossy text. Invalid bytes must never reach staging.
    for (const files of invalid) {
      refused(() => recordLocalStage(home, 'intent', files, null));
      assert.equal(stage.mock.callCount(), 0);
      assert.equal(existsSync(repository(home)), false);
      refused(() => localStageCommit(home, 'intent'));
      assert.equal(converted, false, 'a page must be a primitive string before conversion');
    }
    refused(() => recordLocalStage(home, 'intent', intent, '0'.repeat(40)));
    assert.equal(stage.mock.callCount(), 0);
  } finally {
    stage.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(interruptedIntentCommit(home, intent['intent.md']), undefined);
  const commit = recordLocalStage(home, 'intent', intent, null);
  assert.equal(interruptedIntentCommit(home, intent['intent.md']), commit);
});

Then('a shared session or a link cannot hold local revisions', function () {
  const home = session(this);
  const root = repository(home);
  refused(() => interruptedIntentCommit(home + '\0', intent['intent.md']));
  chmodSync(home, 0o750);
  refused(() => recordLocalStage(home, 'intent', intent, null));
  assert.equal(existsSync(root), false);
  chmodSync(home, 0o700);
  const real = fresh(this);
  symlinkSync(real, root);
  refused(() => interruptedIntentCommit(home, intent['intent.md']));
  refused(() => recordLocalStage(home, 'intent', intent, null));
  rmSync(root);
  const first = recordLocalStage(home, 'intent', intent, null);
  // The archive remains private, but the enclosing session can become shared after publication.
  chmodSync(home, 0o750);
  refused(() => readLocalIntent(home));
  refused(() => acceptLocalStage(home, 'intent', first));
  chmodSync(home, 0o700);
  assert.equal(interruptedIntentCommit(home, intent['intent.md']), first);
  refused(() => requireLocalAcceptance(home, 'intent', first));
  chmodSync(root, 0o705);
  refused(() => acceptLocalStage(home, 'intent', first));
  chmodSync(root, 0o700);
  const saved = join(home, 'archive');
  renameSync(root, saved);
  symlinkSync(saved, root);
  refused(() => readLocalIntent(home));
  rmSync(root);
  renameSync(saved, root);
  symlinkSync(real, join(root, 'linked'));
  refused(() => verifyLocalStage(home, 'intent', intent, null, first));
});

Then('a separate local history has a distinct revision even for the same Intent', function () {
  const home = session(this);
  const first = localStageCommit(home, 'intent');
  const second = recordLocalStage(fresh(this), 'intent', intent, null);
  assert.notEqual(first, second);
  refused(() => acceptLocalStage(home, 'intent', second));
  refused(() => requireLocalAcceptance(home, 'intent', first));
});

Then('the host can reopen only the undecided Plan of this session', function () {
  const home = session(this);
  const first = recordLocalStage(home, 'intent', intent, null);
  acceptLocalStage(home, 'intent', first);
  const second = recordLocalStage(home, 'spec', spec, first);
  acceptLocalStage(home, 'spec', second);
  refused(() => pendingPlanCommit(home));
  const third = recordLocalStage(home, 'plan', plan, second);
  assert.equal(pendingPlanCommit(home), third);
  acceptLocalStage(home, 'plan', third);
  refused(() => pendingPlanCommit(home));
});

Then('a redirected session, a foreign owner, shared storage or a hard link prevents review', function () {
  const home = session(this);
  const root = repository(home);
  const alias = join(fresh(this), 'alias');
  symlinkSync(dirname(home), alias);
  refused(() => readLocalIntent(join(alias, basename(home))));
  const nested = join(root, 'refs', 'proposed', 'intent');
  const original = fs.statSync(nested);
  chmodSync(nested, original.mode | 0o020);
  refused(() => readLocalIntent(home));
  chmodSync(nested, original.mode);
  const link = join(home, 'duplicate');
  fs.linkSync(nested, link);
  refused(() => readLocalIntent(home));
  rmSync(link);
  const stat = fs.lstatSync;
  const foreign = mock.method(fs, 'lstatSync', (path: fs.PathLike, options?: fs.StatOptions) => {
    const found = stat(path, options);
    if (path === nested && found && !options?.bigint) (found as fs.Stats).uid = original.uid + 1;
    return found;
  });
  syncBuiltinESMExports();
  try {
    refused(() => readLocalIntent(home));
  } finally {
    foreign.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(readLocalIntent(home), intent['intent.md']);
});

// Keep real Git and its repository. Observe inputs or substitute the answer of just one command.
function withGitAnswer(
  home: string,
  answer: (args: readonly string[], options: SpawnSyncOptions, bytes: Buffer) => Buffer,
  run: () => void,
) {
  const start = child.spawnSync;
  const spy = mock.method(child, 'spawnSync', (file: string, args: string[], options: SpawnSyncOptions) => {
    const result = start(file, args, options);
    const cwd = options.cwd;
    if (
      file === 'git' &&
      typeof cwd === 'string' &&
      (cwd === repository(home) || (basename(cwd) === '.stages.git' && dirname(dirname(cwd)) === home)) &&
      result.status === 0
    )
      return { ...result, stdout: answer(args, options, result.stdout as Buffer) };
    return result;
  });
  syncBuiltinESMExports();
  try {
    run();
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
}

Then('Git stores a private local proposal without fetching and reads it back before returning', function () {
  const home = session(this);
  const root = repository(home);
  const operations: string[] = [];
  const mkdir = mock.method(fs, 'mkdirSync');
  syncBuiltinESMExports();
  try {
    withGitAnswer(
      home,
      (args, options, bytes) => {
        assert.equal(options.env?.GIT_NO_LAZY_FETCH, '1');
        for (const command of ['init', 'mktree', 'update-ref', 'fsck', 'cat-file'])
          if (args.includes(command)) operations.push(command);
        if (args.includes('mktree')) {
          const fd = (options.stdio as number[])[0]!;
          const end = Buffer.alloc(1);
          assert.equal(fs.readSync(fd, end, 0, 1, fs.fstatSync(fd).size - 1), 1);
          assert.equal(end.toString(), '\n');
        }
        return bytes;
      },
      () => {
        recordLocalStage(home, 'intent', intent, null);
      },
    );
    const creation = mkdir.mock.calls.find((c) => basename(String(c.arguments[0])) === '.stages.git');
    assert.deepEqual(creation?.arguments[1], { mode: 0o700 });
    const temporary = dirname(String(creation!.arguments[0]));
    assert.equal(dirname(temporary), home);
    assert.equal(existsSync(temporary), false);
    assert.equal(existsSync(root), true);
    assert.deepEqual(operations, ['init', 'mktree', 'update-ref', 'fsck', 'cat-file']);
  } finally {
    mkdir.mock.restore();
    syncBuiltinESMExports();
  }
});

Then('the local reader rejects missing entries, malformed records and inconsistent parents', function () {
  const home = session(this);
  const reject = (command: string, edit: (text: string) => string | Buffer, listed?: number) => {
    let trees = 0;
    withGitAnswer(
      home,
      (args, _options, bytes) => {
        if (args.includes('ls-tree')) trees++;
        return args.includes(command) ? Buffer.from(edit(bytes.toString())) : bytes;
      },
      () => refused(() => readLocalIntent(home)),
    );
    if (listed !== undefined) assert.equal(trees, listed);
  };
  reject('cat-file', () => Buffer.from([0xff]));
  reject('ls-tree', () => '');
  // Give every occurrence of the same blob the same malformed mode across all three trees.
  reject('ls-tree', (text) => text.replace(/^100644 /gm, '1100644 '));
  // Reject a bad revision before asking Git for that revision's tree.
  reject('rev-list', (text) => text.replace(/\n\S+ /, '\n '), 1);
  reject('rev-list', (text) => text.replace(/\n(\S+) \S+/, '\n$1 $1'), 1);
  reject(
    'rev-list',
    (text) => {
      const last = text.trim().split('\n').at(-1)!.split(' ')[0]!;
      return text + last + ' ' + last + '\n';
    },
    3,
  );
  assert.equal(readLocalIntent(home), intent['intent.md']);
});

Then('a failed first Git transaction leaves the local Intent available for a fresh proposal', function () {
  const home = session(this);
  for (const point of ['init', 'commit-tree', 'update-ref', 'cat-file']) {
    let interrupted = false;
    withGitAnswer(
      home,
      (args, _options, bytes) => {
        if (args.includes(point)) {
          interrupted = true;
          throw Error('interrupted');
        }
        return bytes;
      },
      () => refused(() => recordLocalStage(home, 'intent', intent, null)),
    );
    assert.equal(interrupted, true);
    assert.equal(interruptedIntentCommit(home, intent['intent.md']), undefined);
    assert.deepEqual(fs.readdirSync(home), []);
  }
});

function interruptPublication(home: string, point: 'before' | 'after' | { winner: string }) {
  const rename = fs.renameSync;
  let proposed: string | undefined;
  const spy = mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to !== repository(home)) return rename(from, to);
    proposed = gitInFixture(String(from), ['rev-parse', 'refs/proposed/intent']).trim();
    if (point === 'before') throw Error('interrupted before publication');
    if (typeof point === 'object') rename(repository(point.winner), to);
    rename(from, to);
    if (point === 'after') throw Error('interrupted after publication');
  });
  syncBuiltinESMExports();
  try {
    refused(() => recordLocalStage(home, 'intent', intent, null));
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(proposed);
  return proposed;
}

Then('an interrupted publication exposes either no local history or its complete Intent', function () {
  const home = session(this);
  // A killed process may leave an unrelated staging directory. Never reuse or remove it.
  const abandoned = mkdtempSync(join(home, '.intent-'));
  fs.mkdirSync(repository(abandoned));
  interruptPublication(home, 'before');
  assert.equal(interruptedIntentCommit(home, intent['intent.md']), undefined);
  const commit = interruptPublication(home, 'after');
  assert.equal(interruptedIntentCommit(home, intent['intent.md']), commit);
  refused(() => requireLocalAcceptance(home, 'intent', commit));
  assert.deepEqual(fs.readdirSync(home).sort(), [basename(abandoned), '.stages.git']);
  assert.deepEqual(fs.readdirSync(repository(abandoned)), []);
});

Then('an occupied archive name or another publisher keeps its original local history', function () {
  const home = session(this);
  // Even an empty directory discovered at the end of verification is not ours to replace.
  withGitAnswer(
    home,
    (args, _options, bytes) => {
      if (args.includes('cat-file')) fs.mkdirSync(repository(home), { mode: 0o700 });
      return bytes;
    },
    () => refused(() => recordLocalStage(home, 'intent', intent, null)),
  );
  assert.deepEqual(fs.readdirSync(repository(home)), []);
  refused(() => interruptedIntentCommit(home, intent['intent.md']));
  const winner = fresh(this);
  const other = fresh(this);
  const first = recordLocalStage(winner, 'intent', intent, null);
  acceptLocalStage(winner, 'intent', first);
  const lost = interruptPublication(other, { winner });
  assert.notEqual(first, lost);
  assert.equal(interruptedIntentCommit(other, intent['intent.md']), first);
  requireLocalAcceptance(other, 'intent', first);
  assert.deepEqual(fs.readdirSync(other), ['.stages.git']);
});
