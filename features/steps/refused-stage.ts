// The evidence of a refused hosted stage (`scripts/refused-stage.mjs`, §411).
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After, Then, When } from '@cucumber/cucumber';

interface RefusedWorld {
  refusedStage?: { work: string; output: string; kept: unknown };
}

const DOCUMENTS = ['', '.rev1', '.rev2'].flatMap((revision) => [
  '01-prd' + revision + '.md',
  '07-jira-tickets' + revision + '.md',
  '10-verification-report' + revision + '.md',
]);
const PRIVATE = ['.host.json', '.lease-1', '.merged-intent.md', 'define.json', 'notes.md', '01-prd.md.orig'];
const refusal = {
  status: 'needs_attention',
  action: {
    kind: 'done',
    summary: 'private summary',
    outcome: { status: 'needs_attention', reasons: ['AC-002 leaves an edge open', 'policy'] },
    define_refusal_v1: { blocked_claims: [{ claim_id: 'AC-002' }] },
  },
  activity: { received: 57 },
};
// Assembled here: no committed line has the shape.
const credential = ['sk', 'ant', 'api03', 'A'.repeat(48)].join('-');

async function keep(
  world: RefusedWorld,
  files: readonly string[],
  result: unknown = refusal,
  prepare?: (session: string, output: string) => void,
) {
  const { keepRefusal } = await import(new URL('../../scripts/refused-stage.mjs', import.meta.url).href);
  const work = mkdtempSync(join(tmpdir(), 'refused-stage-'));
  const session = join(work, 'session');
  const output = join(work, 'refused-spec');
  mkdirSync(session);
  for (const name of files) writeFileSync(join(session, name), 'content of ' + name + '\n');
  world.refusedStage = { work, output, kept: undefined };
  prepare?.(session, output);
  world.refusedStage.kept = keepRefusal(session, result, output);
}

After(function (this: RefusedWorld) {
  if (this.refusedStage) rmSync(this.refusedStage.work, { recursive: true, force: true });
});

When<RefusedWorld>('a review refuses a session after two revisions', function () {
  return keep(this, [...DOCUMENTS, ...PRIVATE]);
});
Then<RefusedWorld>(
  'the job keeps the exported documents of the three reviews and the reasons, byte for byte',
  function () {
    const { output, kept } = this.refusedStage!;
    const names = [...DOCUMENTS].sort();
    assert.deepEqual(kept, [...names, 'refusal.json']);
    for (const name of names)
      assert.equal(readFileSync(join(output, name), 'utf8'), 'content of ' + name + '\n');
    assert.deepEqual(JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8')), {
      status: 'needs_attention',
      reasons: refusal.action.outcome.reasons,
      define_refusal_v1: refusal.action.define_refusal_v1,
      activity: refusal.activity,
    });
  },
);
Then<RefusedWorld>(
  'it keeps neither the journal, the prompts, the intent nor the handoff of the session',
  function () {
    assert.deepEqual(readdirSync(this.refusedStage!.output).sort(), [...DOCUMENTS, 'refusal.json'].sort());
  },
);

When<RefusedWorld>('a session fails before Spec writes a document', function () {
  const action = { kind: 'failed', reason: 'review_share: too long', step: 'self_check' };
  return keep(this, PRIVATE, { status: 'failed', action });
});
Then<RefusedWorld>('the job keeps only the reason and the step that failed', function () {
  const { output, kept } = this.refusedStage!;
  assert.deepEqual(kept, ['refusal.json']);
  assert.deepEqual(readdirSync(output), ['refusal.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8')), {
    status: 'failed',
    step: 'self_check',
    reasons: ['review_share: too long'],
  });
});

When<RefusedWorld>('a refused session holds a credential shape in {string}', function (place: string) {
  if (place === 'a reason') {
    const outcome = { status: 'needs_attention', reasons: ['quoted ' + credential] };
    return keep(this, DOCUMENTS, { ...refusal, action: { ...refusal.action, outcome } });
  }
  const name = place === 'the reviewed text' ? '01-prd.md' : '10-verification-report.rev2.md';
  return keep(this, DOCUMENTS, refusal, (session) =>
    writeFileSync(join(session, name), 'quoted ' + credential + '\n'),
  );
});
When<RefusedWorld>('a refused session cannot be kept because {string}', function (fault: string) {
  return keep(this, DOCUMENTS, refusal, (session, output) => {
    if (fault === 'the output already exists') mkdirSync(output);
    else rmSync(session, { recursive: true });
  });
});
Then<RefusedWorld>('the job reports the refusal as {string} and creates no folder', function (kept: string) {
  assert.equal(this.refusedStage!.kept, kept);
  assert.ok(!existsSync(this.refusedStage!.output));
});
Then<RefusedWorld>(
  'the job reports the refusal as {string} and leaves the folder as it was',
  function (kept: string) {
    const { output } = this.refusedStage!;
    assert.equal(this.refusedStage!.kept, kept);
    if (existsSync(output)) assert.deepEqual(readdirSync(output), []);
  },
);
