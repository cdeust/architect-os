// The evidence of a refused hosted stage (`scripts/refused-stage.mjs`, §411).
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After, Then, When } from '@cucumber/cucumber';

interface RefusedWorld {
  refusedStage?: { work: string; output: string; kept: unknown; thrown?: unknown };
  handedOver?: unknown[];
  launcher?: Record<string, { account: string; quota: number }>;
}

const DOCUMENTS = ['', '.rev1', '.rev2'].flatMap((revision) => [
  '01-prd' + revision + '.md',
  '07-jira-tickets' + revision + '.md',
  '10-verification-report' + revision + '.md',
]);
const PRIVATE = ['.lease-1', '.merged-intent.md', 'define.json', 'notes.md', '01-prd.md.orig'];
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

const route = { provider: 'anthropic', model: 'claude-opus-5-6' };
/** The journal of a session whose batches got these replies: a model turn, then the question a person never answers. */
function journal(replies: readonly (readonly [batch: string, reply: string])[]) {
  const history = replies.map(([batch_id, raw_text]) => ({
    action: {
      kind: 'spawn_subagents',
      purpose: 'judge',
      batch_id,
      invocations: [
        {
          invocation_id: batch_id,
          prompt: 'private prompt',
          subagent_type: 'agent',
          description: 'turn',
          model: route.model,
          model_route: route,
          isolation: 'none',
        },
      ],
    },
    phase: 'acknowledged',
    reservations: ['private account'],
    receipts: [
      raw_text
        ? { invocation_id: batch_id, raw_text, model_receipt: { ...route, session_id: 'private-session' } }
        : { invocation_id: batch_id, error: 'private diagnostic' },
    ],
  }));
  const end = { action: { kind: 'failed', step: 'plan', reason: 'x' }, phase: 'pending' };
  return JSON.stringify({
    version: 1,
    config_sha256: 'a'.repeat(64),
    history: [...history, { ...end, reservations: [], receipts: [] }],
  });
}
const PLAN_TURNS = [
  ['spec_plan_draft_1', 'the first plan\n'],
  ['spec_plan_review_1', 'CONTESTED: AC-002'],
  ['spec_plan_draft_2', 'the second plan'],
  ['spec_plan_review_2', 'INCONCLUSIVE: AC-002'],
] as const;

const scripts = () => import(new URL('../../scripts/refused-stage.mjs', import.meta.url).href);

async function keep(
  world: RefusedWorld,
  files: readonly string[],
  result: unknown = refusal,
  prepare?: (session: string, output: string) => void,
) {
  const { keepRefusal } = await scripts();
  const work = mkdtempSync(join(tmpdir(), 'refused-stage-'));
  const session = join(work, 'session');
  const output = join(work, 'refused-spec');
  mkdirSync(session);
  for (const name of files) writeFileSync(join(session, name), 'content of ' + name + '\n');
  // What a Define leaves: replies the documents already carry, so none of them is kept a second time.
  writeFileSync(join(session, '.host.json'), journal([['judge_batch_1', 'a private reply']]));
  world.refusedStage = { work, output, kept: undefined };
  prepare?.(session, output);
  world.refusedStage.kept = keepRefusal(() => session, result, output);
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

When<RefusedWorld>('a review refuses a Plan after one revision', function () {
  // A turn without a reply leaves only its diagnostic, which stays private.
  return keep(this, PRIVATE, { ...refusal, action: { outcome: refusal.action.outcome } }, (session) =>
    writeFileSync(join(session, '.host.json'), journal([...PLAN_TURNS, ['spec_plan_draft_3', '']])),
  );
});
Then<RefusedWorld>(
  'the job keeps the two drafts and the two reviews as the models wrote them, and the reasons',
  function () {
    const { output, kept } = this.refusedStage!;
    const names = ['plan-1-draft.txt', 'plan-2-review.txt', 'plan-3-draft.txt', 'plan-4-review.txt'];
    assert.deepEqual(kept, [...names, 'refusal.json']);
    assert.deepEqual(readdirSync(output).sort(), [...names, 'refusal.json']);
    names.forEach((name, turn) =>
      assert.equal(readFileSync(join(output, name), 'utf8'), PLAN_TURNS[turn]![1]),
    );
    const { reasons } = JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8'));
    assert.deepEqual(reasons, refusal.action.outcome.reasons);
  },
);

When<RefusedWorld>('a refused session holds a link and a folder under the names of documents', function () {
  return keep(this, ['01-prd.md', 'notes.md'], refusal, (session) => {
    symlinkSync(join(session, 'notes.md'), join(session, '02-link.md'));
    symlinkSync(join(session, 'notes.md'), join(session, '02-link.rev1.md'));
    mkdirSync(join(session, '03-folder.md'));
  });
});
Then<RefusedWorld>('the job keeps neither the link nor the folder', function () {
  assert.deepEqual(this.refusedStage!.kept, ['01-prd.md', 'refusal.json']);
});

When<RefusedWorld>('a session throws {string} after Spec wrote a document', async function (message: string) {
  const { explained } = await scripts();
  const error = Error(message);
  let handed: unknown;
  const run = () => Promise.reject(error);
  const thrown = await explained('session', (_: string, end: unknown) => (handed = end), run, 'x').catch(
    (caught: unknown) => caught,
  );
  await keep(this, ['01-prd.md'], handed);
  assert.equal(thrown, error);
});
Then<RefusedWorld>(
  'the job keeps the document with the reason {string} and the error goes on to the job',
  function (reason: string) {
    const { output, kept } = this.refusedStage!;
    assert.deepEqual(kept, ['01-prd.md', 'refusal.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(output, 'refusal.json'), 'utf8')), {
      status: 'stopped',
      reasons: [reason],
    });
  },
);

When<RefusedWorld>('a session ends on a reviewed text', async function () {
  const { explained } = await scripts();
  const reviewed = { status: 'plan_reviewed' };
  const handedOver: unknown[] = [];
  this.handedOver = handedOver;
  const result = await explained(
    'session',
    (session: string, end: unknown) => handedOver.push([session, end]),
    async () => reviewed,
    'plan_reviewed',
  );
  assert.equal(result, reviewed);
});
Then<RefusedWorld>('nothing is handed over as a refusal', function () {
  assert.deepEqual(this.handedOver, []);
});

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
  if (place === 'a reply of the Plan')
    return keep(this, [], refusal, (session) =>
      writeFileSync(join(session, '.host.json'), journal([['spec_plan_draft_1', 'quoted ' + credential]])),
    );
  const name = place === 'the reviewed text' ? '01-prd.md' : '10-verification-report.rev2.md';
  return keep(this, DOCUMENTS, refusal, (session) =>
    writeFileSync(join(session, name), 'quoted ' + credential + '\n'),
  );
});
When<RefusedWorld>('a refused session cannot be kept because {string}', function (fault: string) {
  return keep(this, DOCUMENTS, refusal, (session, output) => {
    if (fault === 'the output already exists') mkdirSync(output);
    else if (fault === 'the journal is unreadable') writeFileSync(join(session, '.host.json'), '{}');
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

When<RefusedWorld>('the launcher reads its planning settings', async function () {
  const { settingsForLauncher } = await import(
    new URL('../../scripts/planning-launcher.mjs', import.meta.url).href
  );
  this.launcher = settingsForLauncher().settings;
});
Then<RefusedWorld>(
  'the drafter, the reviewer and the panel reviewer reserve {int} turns against one account',
  function (quota: number) {
    const { drafter, reviewer, panel_reviewer } = this.launcher!;
    for (const role of [drafter, reviewer, panel_reviewer]) {
      assert.equal(role!.quota, quota);
      assert.equal(role!.account, drafter!.account);
    }
  },
);
