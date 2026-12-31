import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acceptLocalStage,
  localStageCommit,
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
  refused(() => recordLocalStage(home, 'spec', spec, first));
  refused(() => recordLocalStage(home, 'intent', intent, null));
  refused(() => localStageCommit(home, 'spec'));
  acceptLocalStage(home, 'intent', first);
  refused(() => recordLocalStage(home, 'spec', spec, null));
  refused(() => recordLocalStage(home, 'spec', spec, '0'.repeat(40)));
  refused(() => recordLocalStage(home, 'plan', plan, first));
  refused(() => recordLocalStage(home, 'spec', { 'spec.md': spec['spec.md'] }, first));
  const second = recordLocalStage(home, 'spec', spec, first);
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
  const invalid: Record<string, string>[] = [
    { ...intent, extra: 'unexpected' },
    { '../intent.md': 'other' },
    { 'intent.md': '\ud800' },
    { 'intent.md': secretShape },
  ];
  for (const files of invalid) {
    const home = fresh(this);
    refused(() => recordLocalStage(home, 'intent', files, null));
    refused(() => localStageCommit(home, 'intent'));
  }
});

Then('a shared session or a link cannot hold local revisions', function () {
  const home = session(this);
  const root = repository(home);
  chmodSync(home, 0o750);
  refused(() => recordLocalStage(home, 'intent', intent, null));
  assert.equal(existsSync(root), false);
  chmodSync(home, 0o700);
  const real = fresh(this);
  symlinkSync(real, root);
  refused(() => recordLocalStage(home, 'intent', intent, null));
  rmSync(root);
  const first = recordLocalStage(home, 'intent', intent, null);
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
