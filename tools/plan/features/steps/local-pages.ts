import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { Then } from '@cucumber/cucumber';
import { acceptLocalStage, recordLocalStage, requireLocalAcceptance } from '@architect-os/sandbox';
import { planApprovalOf, renderPlanSummary } from '../../src/application/summary.js';
import { productionIssuers } from '../../src/infrastructure/admission.js';
import { executionPlan, localPlan, planPage } from '../../src/local-pages.js';
import { runAdmit, runPlan } from '../../src/main.js';
import { localExample } from './grounded-policy.js';

const invalid = { message: 'LOCAL_STAGE_INVALID' };
const intent = 'Add a set of classes';

async function privatePlan(run: (root: string, home: string) => Promise<void>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-approval-')));
  const previous = process.env;
  try {
    process.env = { ...previous, ARCHITECT_OS_RUNTIME_ROOT: root };
    const home = join(root, 'state', 'spec-planning', 'fixture');
    mkdirSync(home, { recursive: true, mode: 0o700 });
    await run(root, home);
  } finally {
    process.env = previous;
    rmSync(root, { recursive: true, force: true });
  }
}

const pathsOf = (home: string) => ({
  define: join(home, 'define.json'),
  proposal: join(home, 'reviewed-plan.json'),
  policy: join(home, 'grounded-policy.json'),
});

Then(
  'a local Plan checks both the terminal and the exact accepted revision before materialization',
  async () => {
    await privatePlan(async (root, home) => {
      const { sources, draft, form, review } = localExample('OpenAI', intent);
      const page = renderPlanSummary(draft, form);
      const spec = {
        'define.json': sources.define,
        'define-review.json': review,
        'spec.md': draft.files['spec.md'],
      };
      const plan = {
        'reviewed-plan.json': sources.proposal,
        'grounded-policy.json': sources.policy,
        'plan.md': page,
      };
      const paths = pathsOf(home);
      for (const [file, text] of Object.entries({ ...spec, ...plan }))
        writeFileSync(join(home, file), text, { mode: 0o600 });
      const propose = () => {
        const first = recordLocalStage(home, 'intent', { 'intent.md': intent }, null);
        acceptLocalStage(home, 'intent', first);
        const second = recordLocalStage(home, 'spec', spec, first);
        acceptLocalStage(home, 'spec', second);
        return recordLocalStage(home, 'plan', plan, second);
      };
      const current = propose();
      const held = localPlan(paths, sources, draft, page);
      assert.equal(held.commit, current);
      assert.throws(held.requireAccepted, invalid);
      // The private commit stays the same when a clarification appears or disappears during review.
      const correction = join(home, 'plan-clarification.json');
      writeFileSync(
        correction,
        JSON.stringify({
          version: 1,
          original_approval_sha256: draft.approval_sha256,
          verification: 'Compare the decoded values separately.',
          risks: draft.approvalView.data.risks,
        }),
        { mode: 0o600 },
      );
      const revised = executionPlan(paths.policy, sources, form);
      const revisedPage = renderPlanSummary(revised, form);
      assert.notEqual(revisedPage, page);
      const changed = localPlan(paths, sources, revised, revisedPage);
      assert.equal(changed.commit, current);
      assert.equal(changed.originalPage, page);
      assert.throws(held.accept, invalid);
      assert.throws(held.requireAccepted, invalid);
      rmSync(correction);
      assert.throws(changed.accept, invalid);
      assert.throws(changed.requireAccepted, invalid);
      for (const [file, text] of Object.entries({ ...spec, ...plan })) {
        const path = join(home, file);
        writeFileSync(path, text + ' ');
        assert.throws(held.accept, invalid);
        writeFileSync(path, '!');
        assert.throws(held.accept, invalid);
        writeFileSync(path, text);
      }
      assert.throws(held.requireAccepted, invalid);
      const archive = join(home, '.stages.git');
      renameSync(archive, join(root, 'held'));
      const other = propose();
      assert.notEqual(current, other);
      assert.throws(held.accept, invalid);
      assert.throws(() => requireLocalAcceptance(home, 'plan', other), invalid);
      renameSync(archive, join(root, 'other'));
      renameSync(join(root, 'held'), archive);
      let output = '';
      const stdout = { isTTY: true, write: (text: string) => (output += text) };
      let error = '';
      const stderr = { isTTY: false, write: (text: string) => (error += text) };
      const args = Object.values(paths);
      const authority = {
        ...productionIssuers,
        approve: () => assert.fail('an unattended terminal tried to approve'),
        approval: () => planApprovalOf(draft, page),
      };
      const stdin = Object.assign(Readable.from([current + '\n']), { isTTY: true });
      assert.equal(
        await runPlan({ argv: ['node', 'plan', 'approve', ...args], stdin, stdout, stderr }, authority),
        2,
      );
      assert.equal(error, 'architect-os plan: PLAN_APPROVAL_TERMINAL_REQUIRED\n');
      assert.equal(output, '');
      const folder = join(root, draft.manifest.step);
      let proofs = 0;
      const requestProof = () =>
        runAdmit(
          { argv: ['node', 'admit', 'proof', ...args, folder, root, 'target'], stdout, stderr },
          {
            ...authority,
            proof(request) {
              proofs++;
              assert.equal(request.folder, folder);
              assert.deepEqual(request.plan.approval, planApprovalOf(draft, page));
              throw Error('ADMIT_SPECIMENS_NOT_HELD');
            },
          },
        );
      const materialize = () =>
        runPlan({ argv: ['node', 'plan', 'materialize', ...args, folder], stdout, stderr }, authority);
      error = '';
      assert.equal(await materialize(), 2);
      assert.equal(error, 'architect-os plan: PLAN_LOCAL_STAGE_INVALID\n');
      assert.equal(existsSync(folder), false);
      error = '';
      assert.equal(requestProof(), 2);
      assert.equal(error, 'architect-os admit: ADMIT_INPUT_INVALID\n');
      assert.equal(proofs, 0);
      held.accept();
      held.requireAccepted();
      error = '';
      assert.equal(await materialize(), 0, error);
      assert.equal(JSON.parse(output).status, 'materialized');
      assert.equal(readFileSync(join(folder, 'plan.md'), 'utf8'), page);
      output = '';
      assert.equal(requestProof(), 2);
      assert.equal(error, 'architect-os admit: ADMIT_SPECIMENS_NOT_HELD\n');
      assert.equal(proofs, 1);
      assert.equal(output, '');
    });
  },
);

Then(
  'local Plan approval refuses missing grounding, mismatched paths and an unrelated review channel',
  async () => {
    await privatePlan(async (root, home) => {
      const { sources, draft, policy, form } = localExample();
      const page = renderPlanSummary(draft, form);
      const paths = pathsOf(home);
      assert.equal(planPage(sources.define, sources.proposal, sources.policy), page);
      assert.throws(() => planPage(sources.define, sources.proposal, policy), {
        message: 'SPEC_LOCAL_PLAN_INVALID',
      });
      // Refuse the path before trying to parse any policy received there.
      const bind = (given: typeof paths) => localPlan(given, { ...sources, policy: '{' }, draft, page);
      assert.throws(() => bind(paths), SyntaxError);
      const privatePolicy = JSON.parse(sources.policy);
      const review = JSON.parse(privatePolicy.grounding.define_review_v1);
      delete review.accepted_intent_v1;
      privatePolicy.grounding.define_review_v1 = JSON.stringify(review);
      assert.throws(
        () => localPlan(paths, { ...sources, policy: JSON.stringify(privatePolicy) }, draft, page),
        { name: 'ZodError' },
      );
      assert.throws(() => bind({ ...paths, proposal: paths.policy }), invalid);
      assert.throws(() => bind(pathsOf(join(root, 'unrelated'))), invalid);
      assert.equal(existsSync(join(root, 'state', 'spec-planning', 'unrelated')), false);
      for (const session of ['-bad', 'bad!'])
        assert.throws(() => bind(pathsOf(join(root, 'state', 'spec-planning', session))), invalid);
      const exposed = { message: 'unsafe private state directory: ' + home };
      chmodSync(home, 0o755);
      assert.throws(() => bind(paths), exposed);
      assert.throws(() => executionPlan(paths.policy, sources, form), exposed);
      chmodSync(home, 0o700);
      const correction = join(home, 'plan-clarification.json');
      writeFileSync(correction, '{}');
      chmodSync(correction, 0o644);
      assert.throws(() => executionPlan(paths.policy, sources, form), {
        message: 'PLAN_CLARIFICATION_INVALID',
      });
      const claude = localExample('Claude defaults');
      assert.deepEqual(executionPlan(paths.policy, claude.sources, claude.form), claude.draft);
      const external = pathsOf(root);
      // A clarification outside the admitted session cannot change this execution, even if unreadable.
      const externalCorrection = join(root, 'plan-clarification.json');
      writeFileSync(externalCorrection, 'invalid');
      assert.deepEqual(executionPlan(external.policy, sources, form), draft);
      assert.equal(existsSync(join(root, 'state', 'spec-planning', basename(root))), false);
      const args = ['node', 'plan', 'approve', ...Object.values(external)];
      for (const route of ['OpenAI', 'Claude defaults']) {
        const example = localExample(route);
        writeFileSync(external.define, example.sources.define);
        writeFileSync(external.proposal, example.sources.proposal);
        writeFileSync(external.policy, example.policy);
        let error = '';
        let requested = false;
        const result = await runPlan({
          argv: args,
          stdout: { write: () => assert.fail('unexpected output') },
          stderr: { write: (text) => (error += text) },
          async reviewPull() {
            requested = true;
            throw Error('unexpected review');
          },
        });
        assert.equal(result, 2);
        assert.equal(requested, false);
        assert.equal(
          error,
          'architect-os plan: ' +
            (route === 'OpenAI' ? 'PLAN_LOCAL_GROUNDING_REQUIRED' : 'PLAN_LOCAL_STAGE_INVALID') +
            '\n',
        );
      }
    });
  },
);
