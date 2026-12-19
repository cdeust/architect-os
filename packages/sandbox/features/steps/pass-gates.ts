// The passes of a series whose gates the host committed on its branch (journal §333): Step checks the gates before
// any session, and the first pass publishes into the folder of the gates without writing its documents again.
import assert from 'node:assert/strict';
import { InMemoryStageReceipts } from '../../src/in-memory-stage-repository.js';
import { commitStage } from '../../src/stage-commit.js';
import { repositoryGates } from '../../src/stage-documents.js';
import { gitStageRepository } from '../../src/stage-repository.js';
import { rootOf } from '../../src/step-tool.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { Given, Then } from './helpers.js';
import { nameOf, passCommits, passes, PLAN_DOCUMENTS, SECONDS, sha256, type Passes } from './pass-commit.js';

/** The gates of production on the branch of the passes, against the receipts the issuer recorded. */
const gatesOf = (p: Passes, receipts: InMemoryStageReceipts) =>
  repositoryGates(() => ({ repository: gitStageRepository(() => rootOf(p.worktree)), receipts }));

/** The accepted intent of the series, as the gate of the intent commits it. */
const INTENT = '# Intent\n\nKeep a Set in insertion order.\n';

Given(
  'the host committed the gates of {string} on the branch: its intent, then {string}, then {string}',
  function (series: string, spec: string, plan: string) {
    const p = passes(this);
    const documents: Record<string, string> = {
      'the spec.md of the Plan': PLAN_DOCUMENTS['spec.md'],
      'the plan.md of the Plan': PLAN_DOCUMENTS['plan.md'],
      'another spec.md': '# Specification: p1\n\n- **FR-1**: Keep a Set sorted.\n',
    };
    const repository = gitStageRepository(() => rootOf(p.worktree));
    // The receipts the issuer records at each gate, held in memory: their own contract is stage-receipts.feature.
    const receipts = new InMemoryStageReceipts();
    const gates = [
      ['intent', INTENT],
      ['spec', documents[spec]],
      ['plan', documents[plan]],
    ] as const;
    for (const [stage, text] of gates) {
      assert.ok(text !== undefined, `no document ${stage}`);
      commitStage({ repository, receipts }, { series, stage, bytes: Buffer.from(text), seconds: SECONDS });
    }
    p.gates = gatesOf(p, receipts);
  },
);

Then('no session of the passes ran', function () {
  assert.equal(passes(this).builds, 0);
});

Given('the passes of the worktree check the gates of their branch', function () {
  const p = passes(this);
  p.gates = gatesOf(p, new InMemoryStageReceipts());
});

Then(
  'the commit of {string} leaves the documents of its gates as they were, and its record hashes them',
  function (name: string) {
    const p = passes(this);
    const commit = passCommits(p).at(-1)!;
    assert.equal(nameOf(p, commit), name);
    const record = JSON.parse(gitInFixture(p.worktree, ['show', `${commit}:steps/${name}/record.json`])) as {
      inputs: Record<string, string>;
    };
    for (const [file, text] of Object.entries({ 'intent.md': INTENT, ...PLAN_DOCUMENTS })) {
      assert.equal(gitInFixture(p.worktree, ['show', `${commit}:steps/${name}/${file}`]), text);
      if (file !== 'intent.md') assert.equal(record.inputs[file], sha256(text));
    }
    // The pass adds its own files and its report (journal §287), and writes none of the gates again: they keep the
    // blobs their gates committed.
    const changed = gitInFixture(p.worktree, ['diff-tree', '--no-commit-id', '--name-only', '-r', commit])
      .trim()
      .split('\n')
      .filter((path) => path.startsWith('steps/'));
    const own = ['brief.md', 'record.json', 'report.md', 'step.json'];
    assert.deepEqual(
      changed.sort(),
      own.map((file) => `steps/${name}/${file}`),
    );
  },
);

Given('the branch of the passes holds a file in place of the folder {string}', function (path: string) {
  const { worktree } = passes(this);
  mkdirSync(join(worktree, 'steps'), { recursive: true });
  writeFileSync(join(worktree, path), 'not a folder\n');
  commitAllInFixture(worktree, 'a file in place of a folder');
});
