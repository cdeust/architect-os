import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { parsePlanForm, parseReviewedPlan } from '@architect-os/contracts';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';
import { preparePlan } from '../../src/application/prepare.js';
import { renderPlanSummary } from '../../src/application/summary.js';
import { packSpecStage } from '../../src/application/spec-stage.js';
import { packPlanStage, readPlanStage } from '../../src/application/plan-stage.js';
import { sample } from './spec-stage.js';

const json = (value: unknown) => JSON.stringify(value) + '\n';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', 'fixtures', 'clsx-set', name));
const folder = 'steps/_review/clsx-set/';
type Receipt = ReturnType<typeof parseReviewedPlan>;

function bind({ reviewed_plan: plan }: Receipt) {
  const { version, run_id, define_sha256, policy_skills } = plan;
  const proposal_sha256 = sha(json(plan.proposal));
  plan.proposal_sha256 = proposal_sha256;
  plan.plan_sha256 = plan.verdict.plan_sha256 = sha(
    json({ version, run_id, define_sha256, proposal_sha256, policy_skills }),
  );
}

export function reviewedPlanExample(skills = false, binding?: Parameters<typeof sample>[2]) {
  const { expected, result } = sample('', skills, binding);
  const form = loadPlanForm();
  const spec = { ...packSpecStage(expected, result, form) };
  const receipt = parseReviewedPlan(JSON.parse(fixture('reviewed-plan.json').toString()));
  if (expected.policy_skills) {
    receipt.reviewed_plan.policy_skills = expected.policy_skills;
    bind(receipt);
  }
  const policy = fixture('policy.json');
  const plan = {
    status: 'plan_reviewed' as const,
    step: result.step,
    run_id: result.run_id,
    transport_run_id: 'run_fresh_transport',
    reviewed_plan: json({ define_review: receipt.define_review, reviewed_plan: receipt.reviewed_plan }),
  };
  return { expected: { ...expected, policy, spec, readStepInputs }, plan, receipt, form };
}

function changeSpec(expected: ReturnType<typeof reviewedPlanExample>['expected'], problem: string) {
  if (problem === 'changed Spec page') expected.spec[folder + 'spec.md'] = Buffer.from('other');
  if (problem === 'changed Define') expected.spec[folder + 'define.json'] = Buffer.from('{}');
  if (problem === 'changed Define review') expected.spec[folder + 'define-review.json'] = Buffer.from('{}');
}

Then('packing a Plan result refuses {string}', function (problem: string) {
  const { expected, plan, receipt, form: original } = reviewedPlanExample(problem !== 'unexpected skills');
  const form =
    problem === 'missing section'
      ? parsePlanForm({
          ...original,
          sections: original.sections.map((section) =>
            section.key === 'scout_questions' ? { ...section, required: true } : section,
          ),
        })
      : original;
  const candidate = receipt.reviewed_plan;
  changeSpec(expected, problem);
  if (problem === 'unfinished') Object.assign(plan, { status: 'needs_attention' });
  if (problem === 'result step') plan.step = 'other';
  if (problem === 'result run') plan.run_id = 'run_other_step';
  if (problem === 'missing transport') Reflect.deleteProperty(plan, 'transport_run_id');
  if (problem === 'reused transport') plan.transport_run_id = plan.run_id;
  if (problem === 'wrong step') candidate.proposal.step = 'other';
  if (problem === 'wrong run') candidate.run_id = 'run_other_step';
  if (problem === 'substituted scope') receipt.define_review.input_sha256 = sha('other');
  if (problem === 'wrong drafter') candidate.drafter.provider = 'google';
  if (problem === 'wrong reviewer') candidate.reviewer.model = 'another';
  if (problem === 'unexpected skills') candidate.policy_skills = sample('', true).expected.policy_skills;
  if (problem === 'missing skills') delete candidate.policy_skills;
  if (problem === 'changed skills')
    candidate.policy_skills = { ...candidate.policy_skills!, commit: 'b'.repeat(40) };
  if (problem === 'open finding') Object.assign(candidate.verdict, { status: 'finding' });
  if (problem === 'private receipt') Object.assign(candidate.reviewer, { session_id: 'private' });
  if (problem === 'reversed criteria') candidate.proposal.acceptance_ids.reverse();
  if (problem === 'invalid policy') expected.policy = Buffer.from('{}');
  if (problem === 'workstation evidence') {
    // Even a permissive policy reader cannot make the private evidence public.
    const inputs = readStepInputs(expected.policy.toString());
    expected.readStepInputs = () => inputs;
    expected.policy = Buffer.from(json({ ...JSON.parse(expected.policy.toString()), grounding: {} }));
  }
  if (problem === 'policy BOM') expected.policy = Buffer.concat([Buffer.from('\ufeff'), expected.policy]);
  if (problem === 'invalid policy UTF-8') {
    const pos = expected.policy.indexOf('"test"');
    assert.ok(pos > 0);
    expected.policy[pos + 1] = 255;
    assert.doesNotThrow(() => readStepInputs(expected.policy.toString()));
  }
  bind(receipt);
  if (problem === 'invalid proposal') candidate.proposal.objective = 'Unreviewed change.';
  plan.reviewed_plan = json(problem === 'unreviewed proposal' ? candidate.proposal : receipt);
  if (problem === 'missing LF') plan.reviewed_plan = plan.reviewed_plan.trimEnd();
  if (problem === 'extra LF') plan.reviewed_plan += '\n';
  if (problem === 'duplicate field')
    plan.reviewed_plan = plan.reviewed_plan.replace('{', '{"define_review":null,');
  assert.throws(() => packPlanStage(expected, plan, form), { message: 'PLAN_STAGE_INVALID' });
});

Then('reading a Plan commit refuses {string}', function (problem: string) {
  const { expected, plan, form, receipt } = reviewedPlanExample();
  const page = folder + 'plan.md',
    review = folder + 'reviewed-plan.json',
    policy = folder + 'policy.json';
  if (problem === 'invalid UTF-8') {
    receipt.reviewed_plan.proposal.objective = 'Contains \ufffd in data';
    bind(receipt);
    plan.reviewed_plan = json(receipt);
  }
  const files = { ...packPlanStage(expected, plan, form) };
  if (problem === 'invalid step') expected.step = '../other';
  changeSpec(expected, problem);
  if (problem === 'changed page') files[page] = Buffer.concat([files[page]!, Buffer.from('\n')]);
  const trusted =
    problem === 'changed document form'
      ? parsePlanForm({
          ...form,
          sections: form.sections.map((section) =>
            section.key === 'objective' ? { ...section, title: 'Other goal' } : section,
          ),
        })
      : form;
  if (problem === 'changed receipt') files[review] = Buffer.from(json(receipt));
  if (problem === 'changed policy') files[policy] = Buffer.concat([files[policy]!, Buffer.from(' ')]);
  if (problem === 'coherent other policy') {
    // Both files match one another. Only the launcher's copy proves these settings are foreign.
    const other = Buffer.from(expected.policy.toString().replace('"test"', '"other"'));
    Object.assign(files, packPlanStage({ ...expected, policy: other }, plan, form));
  }
  if (problem === 'missing page') delete files[page];
  if (problem === 'missing receipt') delete files[review];
  if (problem === 'missing policy') delete files[policy];
  if (problem === 'inherited policy') {
    Object.setPrototypeOf(files, { [policy]: files[policy] });
    delete files[policy];
    files['other'] = Buffer.from('data');
  }
  if (problem === 'another folder') {
    files['steps/_review/other/plan.md'] = files[page]!;
    delete files[page];
  }
  if (problem === 'unexpected file') files[folder + 'private.json'] = Buffer.from('private');
  if (problem === 'substituted scope') {
    receipt.define_review.input_sha256 = sha('other');
    files[review] = Buffer.from(json(receipt));
  }
  if (problem === 'invalid UTF-8') {
    const bytes = Buffer.from(files[review]!);
    const pos = bytes.indexOf('\ufffd');
    assert.ok(pos > 0);
    files[review] = Buffer.concat([
      bytes.subarray(0, pos),
      Buffer.from([255]),
      bytes.subarray(pos + Buffer.byteLength('\ufffd')),
    ]);
    assert.equal(Buffer.from(files[review]!).toString(), plan.reviewed_plan);
  }
  assert.throws(() => readPlanStage(expected, files, trusted), { message: 'PLAN_STAGE_INVALID' });
});

Then(
  /^a fresh reader reconstructs the reviewed Plan (with|without) repository skills$/,
  function (mode: string) {
    const { expected, plan, form } = reviewedPlanExample(mode === 'with');
    const files = packPlanStage(expected, plan, form);
    const sources = {
      define: fixture('define.json').toString(),
      proposal: plan.reviewed_plan,
      policy: fixture('policy.json').toString(),
    };
    const prepared = preparePlan(sources, readStepInputs(sources.policy), form);
    const detached = {
      [folder + 'plan.md']: Buffer.from(renderPlanSummary(prepared, form)),
      [folder + 'reviewed-plan.json']: Buffer.from(sources.proposal),
      [folder + 'policy.json']: Buffer.from(sources.policy),
    };
    assert.deepEqual(files, detached);
    const fresh = reviewedPlanExample(mode === 'with');
    assert.deepEqual(readPlanStage(fresh.expected, structuredClone(detached), fresh.form), {
      step: plan.step,
      run_id: plan.run_id,
      sources,
      prepared,
    });
    assert.equal(prepared.files['spec.md'], Buffer.from(expected.spec[folder + 'spec.md']!).toString());
  },
);
