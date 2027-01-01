import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseDefinePlanningReply, parseHostedDefineReview, parsePlanPolicy } from '@architect-os/contracts';
import {
  acceptLocalStage,
  loadPlanForm,
  requireLocalAcceptance,
  verifiedPlanRevision,
} from '@architect-os/sandbox';
import { readBoundedFile, ownedPrivately, readPrivateText } from '@architect-os/sandbox/private-text';
import type { PlanForm } from '@architect-os/contracts';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { preparePlan, type PlanSources } from './application/prepare.js';
import { renderSpecification } from './application/readable.js';
import { missingPlanSection, renderPlanSummary } from './application/summary.js';
import { readStepInputs } from './infrastructure/step-inputs.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** Only a private host session can supply corrections. The producer's archived
 * page is always derived separately from the original three sealed sources. */
export function executionPlan(policyPath: string, sources: PlanSources, form: PlanForm) {
  const inputs = readStepInputs(sources.policy);
  const home = dirname(policyPath);
  const runtime = process.env.ARCHITECT_OS_RUNTIME_ROOT;
  let correction: string | undefined;
  if (
    runtime &&
    inputs.shown.build.provider === 'openai' &&
    home === join(runtime, 'state', 'spec-planning', basename(home)) &&
    home === privateStateDirectory(runtime, ['spec-planning', basename(home)])
  ) {
    try {
      correction = readPrivateText(
        join(home, 'plan-clarification.json'),
        process.getuid!(),
        'PLAN_CLARIFICATION_INVALID',
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return preparePlan(sources, inputs, form, correction);
}

/** Reuse the forms of the launcher. The producer supplies the evidence, never the displayed page. */
export function specificationPage(define: string, review: string) {
  const { handoff } = parseDefinePlanningReply([{ type: 'text', text: define }]);
  const { step, define_review } = parseHostedDefineReview(review);
  return renderSpecification(loadPlanForm(), {
    step,
    handoff,
    review: define_review,
    define_sha256: digest(define),
  });
}

export function planPage(define: string, proposal: string, policy: string) {
  const form = loadPlanForm();
  const draft = preparePlan({ define, proposal, policy }, readStepInputs(policy), form);
  if (!draft.grounding || missingPlanSection(draft, form)) throw Error('SPEC_LOCAL_PLAN_INVALID');
  return renderPlanSummary(draft, form);
}

/** A grounded approval belongs to one private session. Re-read all seven files at each transition. */
export function localPlan(
  paths: PlanSources,
  sources: PlanSources,
  draft: ReturnType<typeof preparePlan>,
  displayed: string,
) {
  const home = dirname(paths.policy);
  const session = basename(home);
  const runtime = process.env.ARCHITECT_OS_RUNTIME_ROOT!;
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(session) ||
    home !== join(runtime, 'state', 'spec-planning', session) ||
    home !== privateStateDirectory(runtime, ['spec-planning', session]) ||
    !isDeepStrictEqual(paths, {
      define: join(home, 'define.json'),
      proposal: join(home, 'reviewed-plan.json'),
      policy: join(home, 'grounded-policy.json'),
    })
  )
    throw Error('LOCAL_STAGE_INVALID');
  const { define, proposal, policy } = sources;
  const review = parsePlanPolicy(JSON.parse(policy)).grounding!.define_review_v1;
  const accepted = parseHostedDefineReview(review).accepted_intent_v1;
  const specFiles = {
    'spec.md': draft.files['spec.md'],
    'define.json': define,
    'define-review.json': review,
  };
  const originalPage = draft.original_approval_sha256 ? planPage(define, proposal, policy) : undefined;
  const planFiles = {
    'plan.md': originalPage ?? displayed,
    'reviewed-plan.json': proposal,
    'grounded-policy.json': policy,
  };
  if (!accepted) throw Error('LOCAL_STAGE_INVALID');
  const check = () => {
    if (originalPage) {
      const form = loadPlanForm();
      const current = executionPlan(paths.policy, sources, form);
      if (renderPlanSummary(current, form) !== displayed) throw Error('LOCAL_STAGE_INVALID');
    }
    for (const [file, text] of Object.entries({ ...specFiles, ...planFiles })) {
      const bytes = readBoundedFile(
        join(home, file),
        Buffer.byteLength(text),
        'LOCAL_STAGE_INVALID',
        ownedPrivately(process.getuid!()),
      );
      if (!bytes.equals(Buffer.from(text))) throw Error('LOCAL_STAGE_INVALID');
    }
    return verifiedPlanRevision(home, accepted.feature_sha256, specFiles, planFiles);
  };
  const commit = check();
  return {
    commit,
    originalPage,
    accept() {
      if (check() !== commit) throw Error('LOCAL_STAGE_INVALID');
      acceptLocalStage(home, 'plan', commit);
    },
    requireAccepted() {
      requireLocalAcceptance(home, 'plan', commit);
    },
  };
}
