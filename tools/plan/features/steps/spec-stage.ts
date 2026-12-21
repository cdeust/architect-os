import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { parseReviewedPlan } from '@architect-os/contracts';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { packSpecStage, readSpecStage } from '../../src/application/spec-stage.js';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', 'fixtures', name), 'utf8');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const step = 'clsx-set';
const folder = 'steps/_review/clsx-set/';
const policy = {
  target_sha256: sha('target'),
  commit: 'a'.repeat(40),
  skills: [{ name: 'style', sha256: sha('rule') }],
};
const exampleIntent = { source_sha256: sha('source'), feature_sha256: sha('feature') };

export function sample(problem = '', policies = false, intent = exampleIntent) {
  const define = fixture('clsx-set/define.json');
  const {
    define_review,
    reviewed_plan: { run_id },
  } = parseReviewedPlan(JSON.parse(fixture('clsx-set/reviewed-plan.json')));
  const expected = {
    step,
    accepted_intent_v1: intent,
    drafter: define_review.drafter,
    reviewer: define_review.reviewer,
    policy_skills: policies ? policy : undefined,
  };
  // The producer puts accepted_intent_v1 before the review. Do not write a parsed
  // object's keys back to disk even when the schema accepts a different key order.
  const receipt = {
    run_id,
    step,
    accepted_intent_v1: { feature_sha256: intent.feature_sha256, source_sha256: intent.source_sha256 },
    define_review,
    ...(policies && { policy_skills: policy }),
  };
  const result = {
    status: 'define_reviewed' as const,
    run_id,
    step,
    define,
    review: JSON.stringify(receipt) + '\n',
  };
  if (problem === 'invalid step') expected.step = result.step = receipt.step = '../other';
  if (problem === 'self review') {
    expected.reviewer = define_review.reviewer = { ...define_review.drafter, provider: 'google' };
  }
  if (problem === 'result run') result.run_id = 'run_other_test';
  if (problem === 'result step') result.step = 'other';
  if (problem === 'unfinished') Object.assign(result, { status: 'needs_attention' });
  return { expected, result, receipt };
}

// Keep the JSON in producer order. An altered receipt must be refused even if the viewer
// would render the same Markdown from it, or if its Define digest has been recomputed.
function changed(problem: string, result: ReturnType<typeof sample>['result']) {
  const receipt = JSON.parse(result.review);
  const scope = receipt.define_review;
  let define = result.define;
  if (problem === 'wrong run') receipt.run_id = 'run_other_test';
  if (problem === 'wrong step') receipt.step = 'other';
  if (problem === 'wrong digest') scope.define_sha256 = sha('other');
  if (problem === 'changed intent') receipt.accepted_intent_v1.source_sha256 = sha('other');
  if (problem === 'changed feature') receipt.accepted_intent_v1.feature_sha256 = sha('other');
  if (problem === 'wrong drafter') scope.drafter.model = 'other';
  if (problem === 'wrong reviewer') scope.reviewer.provider = 'openai';
  if (problem === 'open finding') scope.axes.missing_edge_case.status = 'finding';
  if (problem === 'unexpected grounding') receipt.define_grounding_sha256 = sha('graph');
  if (problem === 'private receipt') scope.reviewer.session_id = 'private';
  if (problem === 'unexpected policy') receipt.policy_skills = policy;
  if (problem === 'missing policy') delete receipt.policy_skills;
  if (problem === 'changed policy') receipt.policy_skills.commit = 'b'.repeat(40);
  if (problem === 'changed Define') define = define.replace('Set', 'List');
  if (problem === 'absent Define LF') define = define.trimEnd();
  if (problem === 'extra Define LF') define += '\n';
  if (problem === 'invalid Define') define = define.replace('FR-1', 'XX-1');
  if (['absent Define LF', 'extra Define LF', 'invalid Define'].includes(problem))
    scope.define_sha256 = sha(define);
  let review = JSON.stringify(receipt) + '\n';
  if (problem === 'absent review LF') review = review.trimEnd();
  if (problem === 'duplicate field') review = '{"step":"other",' + review.slice(1);
  return { ...result, define, review };
}

Then(
  /^a fresh Plan job can read the exact Spec files (with|without) repository policies$/,
  function (mode: string) {
    const { expected, result, receipt } = sample('', mode === 'with');
    const files = packSpecStage(expected, result, loadPlanForm());
    const page = fixture('readable/clsx-set.spec.md');
    assert.deepEqual(
      Object.keys(files).sort(),
      ['define-review.json', 'define.json', 'spec.md'].map((name) => folder + name),
    );
    const detached = {
      [folder + 'spec.md']: Buffer.from(page),
      [folder + 'define.json']: Buffer.from(result.define),
      [folder + 'define-review.json']: Buffer.from(result.review),
    };
    assert.deepEqual(files, detached);
    const read = readSpecStage(structuredClone(expected), structuredClone(detached), loadPlanForm());
    assert.deepEqual(read, {
      run_id: result.run_id,
      step,
      define: result.define,
      review: result.review,
      handoff: JSON.parse(result.define).handoff,
      receipt,
    });
  },
);

Then('packing a Spec result refuses {string}', function (problem: string) {
  const { expected, result, receipt } = sample(problem, true);
  result.review = JSON.stringify(receipt) + '\n';
  const altered = changed(problem, result);
  assert.throws(() => packSpecStage(expected, altered, loadPlanForm()), { message: 'SPEC_STAGE_INVALID' });
});

Then('reading a Spec commit refuses {string}', function (problem: string) {
  const { expected, result } = sample('', problem !== 'unexpected policy');
  const form = loadPlanForm();
  const files = { ...packSpecStage(expected, result, form) };
  if (problem === 'invalid step') expected.step = '../other';
  const altered = changed(problem, result);
  files[folder + 'define.json'] = Buffer.from(altered.define);
  files[folder + 'define-review.json'] = Buffer.from(altered.review);
  if (problem === 'invalid UTF-8') {
    // A replacement decoder would still leave a nonempty citation and a valid receipt.
    const bytes = Buffer.from(
      altered.review.replace('"citations":[]', '"citations":[{"source_id":"condition","quote":"?"}]'),
    );
    bytes[bytes.indexOf('?')] = 0xff;
    files[folder + 'define-review.json'] = bytes;
  }
  if (problem === 'missing page') delete files[folder + 'spec.md'];
  if (problem === 'missing Define') delete files[folder + 'define.json'];
  if (problem === 'missing review') delete files[folder + 'define-review.json'];
  if (problem === 'unexpected file') files[folder + 'extra'] = Buffer.from('other');
  if (problem === 'changed page') files[folder + 'spec.md'] = Buffer.from('other');
  if (problem === 'another folder') {
    files['steps/_review/other/spec.md'] = files[folder + 'spec.md']!;
    delete files[folder + 'spec.md'];
  }
  assert.throws(() => readSpecStage(expected, files, form), { message: 'SPEC_STAGE_INVALID' });
});

Then('the Spec writer and reader require the exact expected grounding', function () {
  const { expected, result, receipt } = sample('', true);
  const form = loadPlanForm();
  const grounding = sha('approved graph');
  const bound = { ...expected, define_grounding_sha256: grounding };
  const reviewed = {
    ...result,
    review: JSON.stringify({ ...receipt, define_grounding_sha256: grounding }) + '\n',
  };
  const blobs = packSpecStage(bound, reviewed, form);
  assert.equal(readSpecStage(structuredClone(bound), blobs, form).review, reviewed.review);
  for (const other of [expected, { ...bound, define_grounding_sha256: sha('different graph') }]) {
    assert.throws(() => packSpecStage(other, reviewed, form), /SPEC_STAGE_INVALID/);
    assert.throws(() => readSpecStage(other, blobs, form), /SPEC_STAGE_INVALID/);
  }
  assert.throws(() => packSpecStage(bound, result, form), /SPEC_STAGE_INVALID/);
  assert.throws(
    () => readSpecStage(bound, packSpecStage(expected, result, form), form),
    /SPEC_STAGE_INVALID/,
  );
});
