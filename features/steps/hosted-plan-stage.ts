import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { INTENT_MAX_BYTES, STEP_ARTIFACT_MAX_BYTES, type SpecRoute } from '@architect-os/contracts';
import {
  withStartupFixture,
  type PlanningWorld,
} from '../../tools/define/features/steps/planning-transport.js';
import type { ClaudeModelDispatcher } from '../../tools/define/src/planning.js';
import { sample } from '../../tools/plan/features/steps/spec-stage.js';
import { packSpecStage } from '../../tools/plan/src/application/spec-stage.js';
import { readPlanStage } from '../../tools/plan/src/application/plan-stage.js';
import { readStepInputs } from '../../tools/plan/src/infrastructure/step-inputs.js';
import { loadPlanForm } from '../../tools/plan/src/infrastructure/forms.js';
import { ROOT } from './helpers.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const fixture = (name: string) => readFileSync(join(ROOT, 'tools/plan/features/fixtures/clsx-set', name));
const execution = 'a'.repeat(40);
const folder = 'steps/_review/clsx-set/';
const page = folder + 'spec.md';
const handoff = folder + 'define.json';
const receipt = folder + 'define-review.json';
const intent = folder + 'intent.md';
const text =
  '# Intent: Extend clsx\n\nAuthor: Team\nStatus: ready\n\n## Problem\n\nSets are ignored.\n\n## Proposed outcome\n\nSupport Sets.\n\n## Affected users and systems\n\nDevelopers.\n\n## Constraints\n\nPreserve size.';

function batch(role: string, route: SpecRoute) {
  const batch_id = 'spec_plan_' + role + '_' + sha(role);
  return {
    kind: 'spawn_subagents',
    purpose: role,
    batch_id,
    invocations: [
      {
        invocation_id: batch_id,
        prompt: 'prompt',
        subagent_type: 'agent',
        description: role,
        model: route.model,
        model_route: route,
        isolation: 'none',
      },
    ],
  };
}

async function exercise(world: PlanningWorld, trial?: string, code?: string) {
  const { generateHostedPlan } = await import(new URL('../../scripts/hosted-plan.mjs', import.meta.url).href);
  await withStartupFixture(world, async (plugin) => {
    const form = loadPlanForm();
    const { expected, result, receipt: proof } = sample('', trial?.includes('skills'));
    const accepted = { source_sha256: sha(text + '\n'), feature_sha256: sha(text) };
    expected.accepted_intent_v1 = proof.accepted_intent_v1 = accepted;
    const define_grounding_sha256 = sha('observations');
    Object.assign(expected, { define_grounding_sha256 });
    Object.assign(proof, { define_grounding_sha256 });
    result.review = JSON.stringify(proof) + '\n';
    const spec = packSpecStage(expected, result, form);
    const blobs: Record<string, Uint8Array> = { ...spec, [intent]: Buffer.from(text + '\n') };
    const policy = fixture('policy.json');
    const { drafter, reviewer, step } = expected;
    const done = { kind: 'done', summary: 'complete', outcome: { status: 'passed', reasons: [] } };
    const actions: unknown[] = [batch('draft', drafter), batch('review', reviewer)];
    if (trial === 'question')
      actions[0] = {
        kind: 'ask_user',
        question_id: 'q',
        header: 'Choose',
        description: 'Choice',
        options: null,
        multi_select: false,
      };
    if (trial === 'failed') actions[0] = { kind: 'failed', step: 'plan', reason: 'failed' };
    if (trial === 'needs attention')
      actions[0] = { ...done, outcome: { status: 'needs_attention', reasons: ['open finding'] } };
    writeFileSync(
      join(plugin.root, 'mcp-server/projection.json'),
      JSON.stringify({
        actions,
        done,
        projection: JSON.parse(fixture('reviewed-plan.json').toString()),
        define: JSON.parse(result.define),
      }),
    );
    const turns: string[] = [];
    const model: ClaudeModelDispatcher = {
      billing: 'subscription',
      authorize: async () => true,
      async invoke(inv, account) {
        turns.push(inv.model);
        return { ...account, text: 'reply', session_id: 'session-' + inv.model };
      },
    };
    const reads: string[] = [];
    const refusals: { session: string; status: string }[] = [];
    const options = {
      node: process.execPath,
      specRoot: plugin.root,
      session: 'startup-check',
      model,
      form,
      policy,
      onRefusal: (session: string, { status }: { status: string }) => refusals.push({ session, status }),
      decision: { step, execution_sha: execution, accepted, define_grounding_sha256 },
      reader: {
        async file(commit: string, path: string, limit: number) {
          assert.equal(commit, execution);
          assert.equal(limit, path === intent ? INTENT_MAX_BYTES : STEP_ARTIFACT_MAX_BYTES);
          reads.push(path);
          return blobs[path];
        },
      },
      settings: {
        ...plugin.config,
        prd_context: 'feature',
        drafter: { ...plugin.config.drafter, route: drafter },
        reviewer: { ...plugin.config.reviewer, route: reviewer },
      },
    };
    if (trial) {
      if (trial === 'branch instead of SHA') options.decision.execution_sha = 'step/clsx-set';
      if (trial === 'changed grounding') options.decision.define_grounding_sha256 = sha('other');
      if (trial === 'invalid step') options.decision.step = '../clsx-set';
      if (trial === 'bad intent binding') options.decision.accepted.feature_sha256 = '';
      if (trial === 'invalid policy') options.policy = Buffer.from('{}');
      if (trial === 'invalid policy bytes') options.policy = Buffer.from([255]);
      if (trial === 'oversized policy')
        options.policy = Buffer.concat([policy, Buffer.alloc(STEP_ARTIFACT_MAX_BYTES + 1, 32)]);
      if (expected.policy_skills && trial !== 'missing skills') {
        const proof = structuredClone(expected.policy_skills);
        if (trial === 'changed skills') proof.commit = 'b'.repeat(40);
        options.settings.policy_source = {
          path: join(plugin.root, 'target.json'),
          worktree: plugin.root,
          proof,
        };
      }
      if (trial === 'non-byte page') Object.assign(blobs, { [page]: Buffer.from(blobs[page]!).toString() });
      if (trial === 'oversize') blobs[receipt] = Buffer.alloc(STEP_ARTIFACT_MAX_BYTES + 1);
      if (trial === 'changed intent') blobs[intent] = Buffer.from(text);
      for (const [part, path] of Object.entries({ page, handoff, receipt })) {
        if (trial === 'missing ' + part) delete blobs[path];
        if (trial === 'wrong ' + part) blobs[path] = Buffer.concat([blobs[path]!, Buffer.from(' ')]);
      }
      await assert.rejects(generateHostedPlan(options), { message: code });
      // Once the session runs, every end but a reviewed Plan is handed over with the session that explains it.
      const session = options.session + '-' + sha(options.policy.toString());
      const ends: Record<string, string> = { failed: 'failed', 'needs attention': 'needs_attention' };
      const ran = ['changed intent', 'question', 'matching skills', ...Object.keys(ends)].includes(trial);
      assert.deepEqual(refusals, ran ? [{ session, status: ends[trial] ?? 'stopped' }] : []);
      if (code?.startsWith('PLAN_DECISION') || code === 'PLAN_POLICY_INVALID') assert.deepEqual(reads, []);
      assert.deepEqual(turns, []);
      return;
    }
    await assert.rejects(generateHostedPlan(options), /Connection closed/);
    // The two replies of this session are what its refusal would keep.
    const [stopped] = refusals;
    assert.equal(stopped!.status, 'stopped');
    const { keepRefusal } = await import(new URL('../../scripts/refused-stage.mjs', import.meta.url).href);
    const { planningDirectory } = await import('../../tools/define/src/planning.js');
    const refused = join(plugin.root, 'refused-plan');
    assert.deepEqual(
      keepRefusal(() => planningDirectory(stopped!.session), { status: 'stopped', action: {} }, refused),
      ['plan-1-draft.txt', 'plan-2-review.txt', 'refusal.json'],
    );
    assert.equal(readFileSync(join(refused, 'plan-1-draft.txt'), 'utf8'), 'reply');
    assert.deepEqual(reads.slice().sort(), [page, handoff, receipt, intent].sort());
    assert.deepEqual(turns, [drafter.model, reviewer.model]);
    await assert.rejects(
      generateHostedPlan(
        { ...options, policy: Buffer.concat([policy, Buffer.from('\n')]) },
        'resume_projection',
      ),
      { message: 'SPEC_RUN_JOURNAL_MISMATCH' },
    );
    const {
      files,
      run_id,
      transport_run_id,
      step: returned,
    } = await generateHostedPlan(options, 'resume_projection');
    assert.equal(run_id, result.run_id);
    assert.equal(transport_run_id, 'run_fixture_native');
    assert.equal(returned, step);
    assert.deepEqual(turns, [drafter.model, reviewer.model]);
    const restored = readPlanStage({ ...expected, spec, policy, readStepInputs }, files, form);
    assert.equal(restored.run_id, run_id);
    assert.equal(restored.sources.define, result.define);
    assert.equal(restored.sources.policy, policy.toString());
  });
}

Then<PlanningWorld>(
  'the hosted Plan adapter reads a fixed snapshot and returns the independently verified package',
  function () {
    return exercise(this);
  },
);
Then<PlanningWorld>(
  'the hosted Plan adapter refuses {string} with {string} without spending a model turn',
  function (trial: string, code: string) {
    return exercise(this, trial, code);
  },
);
