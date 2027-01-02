import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { acceptLocalStage, recordLocalStage } from '@architect-os/sandbox';
import { specHostJournal } from '@architect-os/contracts';
import { openPlanningJournal } from '../../src/infrastructure/planning-journal.js';
import { requirePendingRevision, retainedPlan } from '../../src/planning.js';
import { fixture } from './spec-host-recovery.js';

const conflict = { message: 'SPEC_ARTIFACT_CONFLICT' };
const invalid = { message: 'LOCAL_STAGE_INVALID' };
const mismatch = { message: 'SPEC_RUN_JOURNAL_MISMATCH' };
const proposal = '{"plan":"reviewed"}';

async function proposed(
  text: string,
  run: (journal: ReturnType<typeof openPlanningJournal>, commit: string) => Promise<void>,
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'retained-plan-')));
  const journal = openPlanningJournal(join(root, 'session'));
  try {
    const { home } = journal;
    const intent = recordLocalStage(home, 'intent', { 'intent.md': 'Propose a change' }, null);
    acceptLocalStage(home, 'intent', intent);
    const spec = recordLocalStage(
      home,
      'spec',
      {
        'spec.md': 'Approved spec',
        'define.json': '{}',
        'define-review.json': '{}',
      },
      intent,
    );
    acceptLocalStage(home, 'spec', spec);
    const files = {
      'plan.md': 'Plan pending review',
      'grounded-policy.json': '{}',
      'reviewed-plan.json': text,
    };
    for (const [file, body] of Object.entries(files)) journal.writeArtifact(file, body);
    await run(journal, recordLocalStage(home, 'plan', files, spec));
  } finally {
    journal.release();
    rmSync(root, { recursive: true, force: true });
  }
}

Then('a retained Plan checks every proposed file before and after the renewed reviews', async () => {
  await proposed(proposal + '\n', async (journal, commit) => {
    requirePendingRevision(journal.home, commit);
    assert.throws(() => requirePendingRevision(journal.home, '0'.repeat(40)), invalid);
    const page = join(journal.home, 'plan.md');
    const saved = journal.readArtifact('plan.md');
    writeFileSync(page, 'different from the proposed commit');
    assert.throws(() => retainedPlan(journal), invalid);
    writeFileSync(page, saved);
    const retained = retainedPlan(journal);
    assert.equal(typeof retained.review, 'function');
    await assert.rejects(
      retained.review(async () => undefined),
      { message: 'SPEC_REVIEW_PULL_REFUSED' },
    );
    for (const name of ['plan.md', 'reviewed-plan.json', 'grounded-policy.json']) {
      const path = join(journal.home, name);
      const original = journal.readArtifact(name);
      writeFileSync(path, 'changed before a decision');
      await assert.rejects(
        retained.review(async () => assert.fail('unexpected approval')),
        conflict,
      );
      writeFileSync(path, original);
      let verified = false;
      await assert.rejects(
        retained.review(async () => ({
          verify() {
            verified = true;
            writeFileSync(path, 'changed during the decision');
          },
        })),
        conflict,
      );
      assert.equal(verified, true);
      writeFileSync(path, original);
    }
    acceptLocalStage(journal.home, 'plan', commit);
    await assert.rejects(
      retained.review(async () => assert.fail('already accepted')),
      invalid,
    );
  });
});

Then('a retained Plan requires a completed journal and exactly the committed proposal bytes', async () => {
  const { host, files } = fixture();
  const done = { kind: 'done', outcome: { status: 'passed', reasons: [] }, summary: '' };
  const acknowledged = {
    phase: 'acknowledged',
    action: { kind: 'write_file', path: 'file', content: 'body' },
    reservations: [],
    receipts: [],
  };
  const last = { phase: 'pending', action: done, reservations: [], receipts: [] };
  const save = (...history: object[]) =>
    host.save(
      specHostJournal.parse({
        version: 1,
        config_sha256: '1'.repeat(64),
        history,
      }),
    );
  await proposed(proposal + '\n', async (journal) => {
    const retained = retainedPlan(journal);
    assert.equal(typeof retained.host, 'function');
    const reopen = () => retained.host(host);
    assert.throws(reopen, mismatch);
    save();
    assert.throws(reopen, mismatch);
    save(acknowledged, { ...acknowledged, phase: 'submitting' }, last);
    assert.throws(reopen, mismatch);
    for (const change of [
      { phase: 'acknowledged' },
      { action: { kind: 'failed', step: 'plan', reason: 'failed' } },
      { action: { ...done, outcome: { status: 'needs_attention', reasons: ['unreviewed'] } } },
      { reservations: ['still active'] },
      { receipts: [{ invocation_id: 'other', error: 'failed' }] },
      { result: { kind: 'file_written', path: 'file', bytes: 4 } },
    ]) {
      save(acknowledged, { ...last, ...change });
      assert.throws(reopen, mismatch);
    }
    save(acknowledged, acknowledged, last);
    const sealed = reopen();
    assert.equal(sealed.readCommittedPlan(), proposal);
    assert.deepEqual(sealed.load(), host.load());
    files.set('grounding.json', '{"original":true}');
    sealed.writeArtifact('grounding.json', '{"original":true}');
    assert.throws(() => sealed.writeArtifact('grounding.json', '{"original":false}'), conflict);
    assert.equal(files.get('grounding.json'), '{"original":true}');
  });
  await proposed(proposal, async (journal) => {
    const retained = retainedPlan(journal);
    assert.throws(() => retained.host(host), mismatch);
  });
});
