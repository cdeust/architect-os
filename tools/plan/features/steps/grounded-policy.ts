import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { acceptLocalStage, recordLocalStage, requireLocalAcceptance } from '@architect-os/sandbox';
import { runPlan, runAdmit } from '../../src/main.js';
import { planPage, specificationPage } from '../../src/local-pages.js';
import { productionIssuers } from '../../src/infrastructure/admission.js';
import {
  codexModels,
  parseHostedDefineReview,
  parsePlanPolicy,
  type DefineGrounding,
} from '@architect-os/contracts';
import { approvedReviewedPlan } from '../../src/application/admit.js';
import { clarifyVerification } from '../../src/application/clarification.js';
import { preparePlan } from '../../src/application/prepare.js';
import { planApprovalOf, renderPlanSummary, verifiedPlanApproval } from '../../src/application/summary.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';
import { reviewedPlanExample } from './plan-stage.js';
import { laid, type World } from './readable-documents.js';

const [ASTRA, SOL] = codexModels;

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => JSON.stringify(value) + '\n';
const digest = (packet: DefineGrounding) => sha(JSON.stringify(packet));
const scout = { name: 'scope', model: 'claude-haiku-4-5', effort: 'low', limitSeconds: 60 };
const question = 'Where does clsx join class names?';
const freshInputs = (enabled: boolean) => ({
  enabled,
  count: 2,
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  limitSeconds: 600,
  runner: { command: ['npx', 'cucumber-js'], limitSeconds: 60 },
  runnerFiles: ['cucumber.mjs'],
});

// Use the committed Define, proposal and verified binding. Neither receipt carries a model session ID.
// The policy holds the original review text, the digest of the *bytes* of the Plan receipt, and the graph.
function example(route = 'OpenAI', skills = true) {
  const { expected, receipt, form } = reviewedPlanExample(skills);
  const read = (file: string) => Buffer.from(expected.spec['steps/_review/clsx-set/' + file]!).toString();
  const review = parseHostedDefineReview(read('define-review.json'));
  const policy = JSON.parse(expected.policy.toString());
  if (route === 'OpenAI' || route === 'OpenAI, fresh inputs off') {
    const drafter = { provider: 'openai', model: ASTRA } as const;
    const reviewer = { provider: 'openai', model: SOL } as const;
    for (const scope of [receipt.define_review, receipt.reviewed_plan, review.define_review]) {
      scope.drafter = { ...drafter };
      scope.reviewer = { ...reviewer };
    }
    Object.assign(policy.step.build, drafter);
    Object.assign(policy.step.reviews[0], reviewer);
    if (route === 'OpenAI, fresh inputs off') policy.step.freshInputs = freshInputs(false);
  } else if (route === 'Claude with fresh inputs') {
    policy.step.freshInputs = freshInputs(true);
  } else if (route === 'Claude with a scout') {
    policy.step.scouts = [scout];
    policy.scout_questions = { scope: question };
  } else assert.equal(route, 'Claude defaults');
  const packet: DefineGrounding = {
    commit: 'a'.repeat(40),
    tree: 'b'.repeat(40),
    producer: { version: '0.17.0', binary_sha256: sha('Codebase') },
    graph_stats: { nodes: 18, edges: 12, communities: 2, processes: 1 },
    matched_symbols: [
      { qualified_name: 'src/index.js::clsx', file_path: 'src/index.js', match_mode: 'exact_name' },
    ],
  };
  review.define_grounding_sha256 = digest(packet);
  const grounding = {
    packet,
    define_review_v1: json(review),
    reviewed_plan_sha256: sha(json(receipt)),
    target_sha256: sha('target'),
  };
  return { form, define: read('define.json'), receipt, review, policy, grounding };
}

type Example = ReturnType<typeof example>;

/** Reuse the reviewed producer files for the terminal, materialization and recovery scenarios. */
export function localExample(provider = 'OpenAI', raw?: string) {
  const item = example(provider, false);
  if (raw !== undefined)
    item.review.accepted_intent_v1 = { feature_sha256: sha(raw), source_sha256: sha(raw) };
  item.grounding.define_review_v1 = json(item.review);
  return {
    ...prepare(item),
    form: item.form,
    policy: json(item.policy),
    review: item.grounding.define_review_v1,
  };
}

Then(
  'a grounded OpenAI Plan needs its two accepted parents and a new decision on the displayed revision',
  async function () {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-commits-')));
    const previous = process.env;
    try {
      process.env = { ...previous, ARCHITECT_OS_RUNTIME_ROOT: root };
      const home = join(root, 'state', 'spec-planning', 'fixture');
      mkdirSync(home, { recursive: true, mode: 0o700 });
      const item = example('OpenAI', false);
      const raw = 'The exact Intent';
      item.review.accepted_intent_v1 = { feature_sha256: sha(raw), source_sha256: sha(raw) };
      item.grounding.define_review_v1 = json(item.review);
      const { sources, draft } = prepare(item);
      const spec = specificationPage(sources.define, item.grounding.define_review_v1);
      const plan = planPage(sources.define, sources.proposal, sources.policy);
      assert.equal(spec, draft.files['spec.md']);
      assert.equal(plan, renderPlanSummary(draft, item.form));
      const specFiles = {
        'define.json': sources.define,
        'define-review.json': item.grounding.define_review_v1,
        'spec.md': spec,
      };
      const planFiles = {
        'plan.md': plan,
        'reviewed-plan.json': sources.proposal,
        'grounded-policy.json': sources.policy,
      };
      for (const [name, text] of Object.entries({ ...specFiles, ...planFiles }))
        writeFileSync(join(home, name), text, { mode: 0o600 });
      const paths = ['define.json', 'reviewed-plan.json', 'grounded-policy.json'].map((name) =>
        join(home, name),
      );
      let issued = 0;
      const authority = {
        ...productionIssuers,
        approve(decision: ReturnType<typeof planApprovalOf>) {
          assert.deepEqual(decision, planApprovalOf(draft, plan));
          issued++;
          return { path: 'fixture' };
        },
        proof: () => assert.fail('an altered history reached the issuer'),
      };
      let shown = '';
      const stdout = {
        write: (text: string) => {
          shown += text;
        },
      };
      const approve = (reply: () => string) =>
        runPlan(
          {
            argv: ['node', 'plan', 'approve', ...paths],
            stdout,
            stderr: stdout,
            readLine: async () => reply(),
          },
          authority,
        );
      assert.equal(await approve(() => assert.fail('no history')), 2);
      const first = recordLocalStage(home, 'intent', { 'intent.md': raw }, null);
      acceptLocalStage(home, 'intent', first);
      const second = recordLocalStage(home, 'spec', specFiles, first);
      acceptLocalStage(home, 'spec', second);
      const third = recordLocalStage(home, 'plan', planFiles, second);
      assert.equal(await approve(() => second), 2);
      assert.equal(await approve(() => 'approve'), 2);
      const pull = (allow: boolean) =>
        runPlan(
          {
            argv: ['node', 'plan', 'approve', ...paths],
            stdout,
            stderr: stdout,
            async reviewPull(stage, text, commit) {
              assert.deepEqual([stage, text, commit], ['plan', plan, third]);
              if (!allow) throw Error('SPEC_REVIEW_PULL_REFUSED');
            },
          },
          authority,
        );
      shown = '';
      assert.equal(await pull(false), 2);
      assert.equal(shown, 'architect-os plan: PLAN_REVIEW_NOT_APPROVED\n');
      assert.equal(issued, 0);
      assert.throws(() => requireLocalAcceptance(home, 'plan', third), /LOCAL_STAGE_INVALID/);
      const file = join(home, 'plan-clarification.json');
      const clarification = json({
        version: 1,
        original_approval_sha256: draft.approval_sha256,
        verification: 'Compare the decoded object separately.',
        risks: draft.approvalView.data.risks,
      });
      writeFileSync(file, clarification, { mode: 0o600 });
      assert.equal(await approve(() => third), 2);
      assert.ok(shown.includes('PLAN_REVIEW_PULL_REQUIRED'));
      let verified = false;
      assert.equal(
        await runPlan(
          {
            argv: ['node', 'plan', 'approve', ...paths],
            stdout,
            stderr: stdout,
            async reviewPull(stage, page, commit, original) {
              assert.deepEqual([stage, commit, original], ['plan', third, plan]);
              assert.ok(page.includes('Compare the decoded object separately.'));
              assert.notEqual(page, plan);
              verified = true;
              unlinkSync(file);
            },
          },
          authority,
        ),
        2,
      );
      assert.ok(verified);
      assert.equal(issued, 0);
      assert.throws(() => requireLocalAcceptance(home, 'plan', third), /LOCAL_STAGE_INVALID/);
      const path = join(home, 'spec.md');
      assert.equal(
        await approve(() => {
          writeFileSync(path, spec + ' ');
          return third;
        }),
        2,
      );
      assert.equal(issued, 0);
      writeFileSync(path, spec);
      shown = '';
      assert.equal(
        await approve(() => {
          assert.ok(shown.includes(plan) && shown.includes(third));
          assert.ok(
            shown.endsWith('\nPlan commit: ' + third + '\nEnter the full commit ID to approve this Plan: '),
          );
          return third;
        }),
        0,
      );
      assert.equal(issued, 1);
      assert.equal(await pull(true), 0);
      assert.equal(issued, 2);
      requireLocalAcceptance(home, 'plan', third);
      writeFileSync(path, 'changed');
      assert.equal(
        runAdmit(
          { argv: ['node', 'admit', 'auto', ...paths, 'step', 'work', 'target'], stdout, stderr: stdout },
          authority,
        ),
        2,
      );
      assert.ok(shown.includes('ADMIT_INPUT_INVALID'));
    } finally {
      process.env = previous;
      rmSync(root, { recursive: true, force: true });
    }
  },
);

function prepare(
  item: Example,
  proposal = json(item.receipt),
  policy = json({ ...item.policy, grounding: item.grounding }),
) {
  const sources = { define: item.define, proposal, policy };
  const inputs = readStepInputs(policy);
  const draft = preparePlan(sources, inputs, item.form);
  return { draft, inputs, sources };
}

Then(
  'a private clarification binds the revised page and brief while preserving the original sources',
  function () {
    const { form } = example();
    const { draft, inputs, sources } = prepare(example());
    const edits = {
      version: 1,
      original_approval_sha256: draft.approval_sha256,
      verification: 'Check equal fixture bytes and the decoded value independently.',
      risks: draft.approvalView.data.risks,
    };
    const project = (extra: object) => preparePlan(sources, inputs, form, json({ ...edits, ...extra }));
    const revised = project({});
    const page = renderPlanSummary(revised, form);
    const before = renderPlanSummary(draft, form);
    assert.ok(page.includes(edits.verification) && page.includes('original inputs only'));
    const manifest = '- Original execution manifest (SHA-256) `' + draft.approval_sha256 + '`';
    assert.ok(page.includes('The original specification texts were drafted by'));
    assert.ok(page.includes('The original plan texts were drafted by'));
    assert.ok(page.includes(manifest));
    assert.equal(before.includes(manifest), false);
    assert.ok(revised.files['brief.md'].includes(edits.verification));
    assert.equal(revised.files['step.json'], draft.files['step.json']);
    assert.equal(revised.files['spec.md'], draft.files['spec.md']);
    assert.deepEqual(revised.manifest.source_sha256, draft.manifest.source_sha256);
    assert.deepEqual(revised.approvalView.data.acceptance, draft.approvalView.data.acceptance);
    assert.notEqual(draft.approval_sha256, revised.approval_sha256);
    assert.equal(verifiedPlanApproval(revised, planApprovalOf(draft, before), form), undefined);
    const decision = planApprovalOf(revised, page);
    assert.equal(verifiedPlanApproval(revised, decision, form), decision);
    const admission = approvedReviewedPlan(revised, form);
    assert.equal(admission.approval.version, 2);
    assert.equal(admission.approval.document_sha256, sha(page));
    assert.equal(admission.manifest.files_sha256['brief.md'], sha(revised.files['brief.md']));
    for (const extra of [
      { original_approval_sha256: sha('stale') },
      { risks: [] },
      { step: 'other' },
      { verification: '\u200b' },
      { draft_criterion: 'unknown' },
      { draft_criterion: draft.approvalView.data.acceptance[0]!.id },
    ])
      assert.throws(() => project(extra));
    const claude = prepare(example('Claude defaults'));
    assert.throws(
      () =>
        preparePlan(
          claude.sources,
          claude.inputs,
          form,
          json({ ...edits, original_approval_sha256: claude.draft.approval_sha256 }),
        ),
      /PLAN_CLARIFICATION_INVALID/,
    );
  },
);

Then(
  'only the draft criterion can split the time of verification without losing the approved obligation',
  function () {
    const { draft, sources } = prepare(example());
    const handoff = JSON.parse(sources.define).handoff;
    const original = JSON.parse(sources.proposal).reviewed_plan.proposal;
    const criterion = handoff.acceptance.at(-1);
    criterion.text = 'Given the final pull request, it remains in draft with human approval required.';
    const result = clarifyVerification(
      original,
      handoff,
      draft.approval_sha256,
      json({
        version: 1,
        original_approval_sha256: draft.approval_sha256,
        verification: 'Check the draft restriction in the local patch.',
        risks: original.risks,
        draft_criterion: criterion.id,
      }),
    );
    assert.deepEqual(result.acceptance.slice(0, -1), handoff.acceptance.slice(0, -1));
    const revised = result.acceptance.at(-1)!;
    assert.deepEqual({ ...revised, text: criterion.text }, criterion);
    assert.ok(
      revised.text.includes('Before publication') && !revised.text.includes('Given the final pull request'),
    );
    assert.ok(result.proposal.verification.includes('After publication only'));
    assert.ok(result.proposal.verification.includes(criterion.text));
    assert.ok(
      result.proposal.verification.includes(
        'The original delivery obligation for ' + criterion.id + ' remains mandatory. ' + criterion.text,
      ),
    );
    assert.deepEqual(result.proposal.acceptance_ids, original.acceptance_ids);
  },
);

Then(
  'a clarification can defer only a known draft pull request and must preserve the risk count',
  function () {
    const { draft, sources } = prepare(example());
    const handoff = JSON.parse(sources.define).handoff;
    const original = JSON.parse(sources.proposal).reviewed_plan.proposal;
    const criterion = handoff.acceptance.at(-1);
    const change = {
      version: 1,
      original_approval_sha256: draft.approval_sha256,
      verification: 'Inspect the implementation before delivery.',
      risks: original.risks,
    };
    const invalid = { message: 'PLAN_CLARIFICATION_INVALID' };
    const apply = (draft_criterion?: string) =>
      clarifyVerification(original, handoff, draft.approval_sha256, json({ ...change, draft_criterion }));
    assert.throws(() => apply('unknown'), invalid);
    for (const text of [
      'Check the pull request.',
      'Check the draft.',
      'A redraft is no pull request.',
      'The draft describes a pull requester.',
    ]) {
      criterion.text = text;
      assert.throws(() => apply(criterion.id), invalid);
    }
    delete original.risks;
    assert.throws(() => apply(), invalid);
  },
);

Then(
  /^a grounded Plan for "([^"]+)" (with|without) repository skills binds approval and admission$/,
  function (route: string, skills: string) {
    const item = example(route, skills === 'with');
    const { grounding, form, receipt } = item;
    const { packet, target_sha256 } = grounding;
    const { draft, inputs, sources } = prepare(item);
    assert.deepEqual(parsePlanPolicy(JSON.parse(sources.policy)).grounding, grounding);
    assert.deepEqual(inputs.grounding, grounding);
    const binding = {
      commit: packet.commit,
      tree: packet.tree,
      target_sha256,
      define_grounding_sha256: digest(packet),
    };
    assert.deepEqual(draft.grounding, binding);
    assert.deepEqual(draft.manifest.source_sha256, {
      define: sha(sources.define),
      proposal: sha(json(receipt.reviewed_plan.proposal)),
      reviewed_plan: sha(sources.proposal),
      policy: sha(sources.policy),
    });
    assert.equal(draft.approval_sha256, sha(JSON.stringify(draft.manifest)));
    const document = renderPlanSummary(draft, form);
    const summary = [
      '- `grounding`:',
      ...Object.entries(binding).map(([field, value]) => '  - `' + field + '`: `' + value + '`'),
    ].join('\n');
    assert.ok(document.includes(summary));
    if (item.policy.step.freshInputs) {
      const expected = freshInputs(route === 'Claude with fresh inputs');
      assert.deepEqual(JSON.parse(draft.files['step.json']).freshInputs, expected);
      assert.ok(document.includes('- `enabled`: ' + expected.enabled));
    }
    if (route === 'Claude with a scout') {
      assert.equal(inputs.shown.scouts[0]?.provider, 'anthropic');
      assert.ok(inputs.defaults.includes('scouts.0.provider'));
      assert.ok(document.includes('- `scope`: the model `claude-haiku-4-5` of `anthropic`'));
      const files: Record<string, string> = draft.files;
      assert.equal(files['scout.scope.md'], question);
    }
    const decision = planApprovalOf(draft, document);
    assert.deepEqual(decision, {
      version: 2,
      decision: 'approve',
      approval_sha256: draft.approval_sha256,
      document_sha256: sha(document),
    });
    assert.deepEqual(verifiedPlanApproval(draft, decision, form), decision);
    const admitted = approvedReviewedPlan(draft, form);
    assert.deepEqual(admitted.grounding, binding);
    assert.deepEqual(admitted.approval, decision);
    assert.deepEqual(admitted.manifest, draft.manifest);
    assert.equal(admitted.plan.raw_receipt_sha256, sha(sources.proposal));
    assert.deepEqual(admitted.plan.review, draft.independent_reviews!.plan);
    assert.deepEqual(admitted.define.review, draft.independent_reviews!.define);
    const visible = json({ draft, document, admitted });
    for (const privateValue of [
      'define_review_v1',
      'matched_symbols',
      packet.matched_symbols[0]!.qualified_name,
      packet.producer.binary_sha256,
      item.review.accepted_intent_v1.feature_sha256,
    ])
      assert.equal(visible.includes(privateValue), false, privateValue);
    // Grounding must not become an executable Step setting or additional model input.
    const legacy = prepare(item, sources.proposal, json(item.policy));
    assert.deepEqual(draft.files, legacy.draft.files);
    assert.deepEqual(
      legacy.inputs.defaults,
      inputs.defaults.filter((name) => name !== 'scouts.0.provider'),
    );
  },
);

Then('a previous Plan approval cannot be reused after a private policy change', function () {
  const item = example('OpenAI', false);
  const { draft, sources } = prepare(item);
  const document = renderPlanSummary(draft, item.form);
  const decision = planApprovalOf(draft, document);
  const whitespace = prepare(item, sources.proposal, sources.policy + '\n').draft;
  assert.deepEqual(whitespace.grounding, draft.grounding);
  item.grounding.target_sha256 = sha('another target');
  const other = prepare(item).draft;
  assert.equal(other.grounding!.target_sha256, item.grounding.target_sha256);
  for (const changed of [whitespace, other]) {
    assert.deepEqual(changed.files, draft.files);
    assert.notEqual(changed.manifest.source_sha256.policy, draft.manifest.source_sha256.policy);
    assert.notEqual(changed.approval_sha256, decision.approval_sha256);
    assert.equal(verifiedPlanApproval(changed, decision, item.form), undefined);
    assert.notDeepEqual(approvedReviewedPlan(changed, item.form).approval, decision);
  }
});

Then('the reviewed Plan without private grounding retains the original approval', function (this: World) {
  const { sources } = laid(this);
  const form = loadPlanForm();
  const inputs = readStepInputs(sources.policy);
  const draft = preparePlan(sources, inputs, form);
  const admitted = approvedReviewedPlan(draft, form);
  for (const record of [parsePlanPolicy(JSON.parse(sources.policy)), inputs, draft, admitted])
    assert.equal(Object.hasOwn(record, 'grounding'), false);
  const original = readFileSync(
    join(import.meta.dirname, '..', 'fixtures', 'readable', 'clsx-set.plan.md'),
    'utf8',
  );
  assert.equal(renderPlanSummary(draft, form), original);
  assert.deepEqual(admitted.approval, planApprovalOf(draft, original));
  assert.deepEqual(admitted.manifest, draft.manifest);
});

Then('both Plan policy readers refuse grounding with {string}', function (defect: string) {
  const { policy, grounding } = example();
  const raw = { ...policy, grounding };
  const { packet } = grounding;
  const match = packet.matched_symbols[0]!;
  const changes: Record<string, () => unknown> = {
    'a null record': () => (raw.grounding = null),
    'an extra key': () => Object.assign(grounding, { session_id: 'private' }),
    'no packet': () => Reflect.deleteProperty(grounding, 'packet'),
    'no Define review': () => Reflect.deleteProperty(grounding, 'define_review_v1'),
    'a non-text Define review': () => Object.assign(grounding, { define_review_v1: {} }),
    'no reviewed Plan digest': () => Reflect.deleteProperty(grounding, 'reviewed_plan_sha256'),
    'a short reviewed Plan digest': () => (grounding.reviewed_plan_sha256 = 'a'.repeat(63)),
    'no target digest': () => Reflect.deleteProperty(grounding, 'target_sha256'),
    'an uppercase target digest': () => (grounding.target_sha256 = 'A'.repeat(64)),
    'a lexical match': () => Object.assign(match, { match_mode: 'lexical' }),
    'a private field in a match': () => Object.assign(match, { source: 'private' }),
    'a repeated declaration': () => packet.matched_symbols.push(match),
    'an invalid producer digest': () => (packet.producer.binary_sha256 = 'invalid'),
  };
  changes[defect]!();
  assert.throws(() => parsePlanPolicy(raw), { name: 'ZodError' });
  assert.throws(() => readStepInputs(json(raw)), { name: 'ZodError' });
});

// Keep all unrelated digests current. In particular a model change in a rehashed receipt must be
// refused by the route comparison, not because an earlier byte check already failed.
function changed(change: string) {
  const item = example();
  const { grounding, review, receipt, policy } = item;
  const { packet } = grounding;
  const { reviewed_plan: plan } = receipt;
  const scope = review.define_review;
  const { build, reviews } = policy.step;
  let body: string | undefined;
  let approved: string | undefined;
  let privateReview: string | undefined;
  const changes: Record<string, () => unknown> = {
    'an unreviewed proposal': () => (body = json(plan.proposal)),
    'a valid packet without matches': () => {
      packet.matched_symbols = [];
      review.define_grounding_sha256 = digest(packet);
    },
    'a different commit': () => (packet.commit = 'c'.repeat(40)),
    'a different tree': () => (packet.tree = 'c'.repeat(40)),
    'a different producer': () => (packet.producer.binary_sha256 = sha('other')),
    'different graph statistics': () => packet.graph_stats.nodes++,
    'a different verified symbol': () => (packet.matched_symbols[0]!.qualified_name = 'src/index.js::other'),
    'a missing grounding digest': () => delete review.define_grounding_sha256,
    'another grounding digest': () => (review.define_grounding_sha256 = sha('other')),
    'a new reviewed Plan digest': () => (approved = sha('other')),
    'an extra LF in the Plan receipt': () => {
      approved = grounding.reviewed_plan_sha256;
      body = json(receipt) + '\n';
    },
    'a different run': () => (review.run_id = 'run_other_test'),
    'a different Step': () => (review.step = 'another-step'),
    'different Define bytes': () => (scope.define_sha256 = sha('other')),
    'different Define inputs': () => (scope.input_sha256 = sha('other')),
    'different Define citations': () =>
      scope.axes.scope_creep.citations.push({ source_id: 'FR-1', quote: 'Set' }),
    'missing repository skills': () => delete review.policy_skills,
    'changed repository skills': () => (review.policy_skills!.skills[0]!.sha256 = sha('other')),
    'a different Plan drafter': () => (plan.drafter.model = 'other-drafter'),
    'a different Plan reviewer': () => (plan.reviewer.model = 'other-reviewer'),
    'a cross-provider review pair': () => {
      for (const role of [scope.reviewer, receipt.define_review.reviewer, plan.reviewer]) {
        Object.assign(role, { provider: 'anthropic', model: 'claude-opus-5-5' });
      }
    },
    'a different builder provider': () =>
      Object.assign(build, { provider: 'anthropic', model: 'claude-sonnet-5-5' }),
    'a default builder provider': () => delete build.provider,
    'a different Step reviewer': () =>
      Object.assign(reviews[0], { provider: 'anthropic', model: 'claude-opus-5-5' }),
    'a default second Step reviewer': () => reviews.push({ ...scout, name: 'safety' }),
    'a Claude scout on OpenAI': () => {
      policy.step.scouts = [scout];
      policy.scout_questions = { scope: question };
    },
    'Claude fresh inputs on OpenAI': () => (policy.step.freshInputs = freshInputs(true)),
    'a changed Define document': () => (item.define += '\n'),
    'an edited reviewed proposal': () => (plan.proposal.objective = 'Change the published package.'),
    'an unreadable Define review': () => (privateReview = '{'),
    'a private Define review key': () => Object.assign(review, { session_id: 'private' }),
    'an uncleared Define review': () => Object.assign(scope.axes.missing_edge_case, { status: 'finding' }),
  };
  changes[change]!();
  const proposal = body ?? json(receipt);
  grounding.reviewed_plan_sha256 = approved ?? sha(proposal);
  grounding.define_review_v1 = privateReview ?? json(review);
  return { item, proposal };
}

Then('preparing a grounded Plan refuses {string} with {string}', function (change: string, error: string) {
  const { item, proposal } = changed(change);
  assert.throws(
    () => prepare(item, proposal),
    error.startsWith('PLAN_') ? { message: error } : { name: error },
  );
});
