// The seven files a person approved before a Build, packed by the code of the Spec and Plan stages from the versioned
// example of tools/plan. Shared by the scenarios of the admission of a hosted Build and by those of its jobs.
import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  canonicalIntent,
  parseIntent,
  reviewFolder,
  type AcceptedIntent,
  type SpecRoute,
} from '@architect-os/contracts';
import { loadIntentForm, loadPlanForm } from '@architect-os/sandbox';
import { packPlanStage } from '../../tools/plan/dist/src/application/plan-stage.js';
import { packSpecStage } from '../../tools/plan/dist/src/application/spec-stage.js';
import { readStepInputs } from '../../tools/plan/dist/src/infrastructure/step-inputs.js';

const EXAMPLE = join(import.meta.dirname, '../../tools/plan/features/fixtures/clsx-set');
const SOURCE =
  '# Intent: Extend clsx\nAuthor: Team\nStatus: ready\n\n## Problem\nSets are ignored.\n\n## Proposed outcome\nSupport Sets.\n\n## Affected users and systems\nDevelopers.\n\n## Constraints\nPreserve size.\n';

type Files = Readonly<Record<string, Uint8Array>>;

/** What the launcher selects, and the Step the example is approved for. */
export interface PlanRequest {
  readonly step: string;
  readonly policy: Uint8Array;
  readonly drafter: SpecRoute;
  readonly reviewer: SpecRoute;
  /** Absent for a review of before the grounding of a Define. */
  readonly grounding?: string | undefined;
  /** How many of the criteria of the example the Plan covers, the first ones; all of them when absent. */
  readonly criteria?: number;
}

/** What each stage brought to the branch of the Step, in one commit each, and the digests of the accepted intent. */
export interface ApprovedPlan {
  readonly accepted: AcceptedIntent;
  readonly stages: readonly [intent: Files, spec: Files, plan: Files];
}

const example = (name: string) => JSON.parse(readFileSync(join(EXAMPLE, name), 'utf8'));
const json = (value: unknown) => JSON.stringify(value) + '\n';
const sha256 = (text: string) => hash('sha256', text);

/** The Define of the example, with what its first criteria need: their requirements and their tickets. */
function defineOf(criteria?: number): { text: string; ids: string[]; run_id: string } {
  const { handoff } = example('define.json');
  const acceptance: { id: string; requirement_ids: string[] }[] = handoff.acceptance.slice(0, criteria);
  const ids = acceptance.map(({ id }) => id);
  const needed = acceptance.flatMap(({ requirement_ids }) => requirement_ids);
  const text = json({
    handoff: {
      ...handoff,
      requirements: handoff.requirements.filter(({ id }: { id: string }) => needed.includes(id)),
      acceptance,
      tickets: handoff.tickets.filter(({ acceptance_ids }: { acceptance_ids: string[] }) =>
        acceptance_ids.every((id) => ids.includes(id)),
      ),
    },
  });
  return { text, ids, run_id: handoff.run_id };
}

/** Pack the example as the two stages publish it, with the routes and the policy that the launcher selects. */
export function approvedPlan(request: PlanRequest): ApprovedPlan {
  const { step, policy, drafter, reviewer, grounding, criteria } = request;
  const intentForm = loadIntentForm();
  const accepted = {
    source_sha256: sha256(SOURCE),
    feature_sha256: sha256(canonicalIntent(intentForm, parseIntent(intentForm, SOURCE)).trim()),
  };
  const define = defineOf(criteria);
  const { run_id } = define;
  const define_sha256 = sha256(define.text);
  const reviewed = example('reviewed-plan.json');
  const define_review = { ...reviewed.define_review, define_sha256, drafter, reviewer };
  const proposal = { ...reviewed.reviewed_plan.proposal, step, acceptance_ids: define.ids };
  const proposal_sha256 = sha256(json(proposal));
  const plan_sha256 = sha256(json({ version: 1, run_id, define_sha256, proposal_sha256 }));
  const reviewed_plan = {
    ...reviewed.reviewed_plan,
    define_sha256,
    proposal_sha256,
    plan_sha256,
    proposal,
    drafter,
    reviewer,
    verdict: { ...reviewed.reviewed_plan.verdict, plan_sha256 },
  };
  const form = loadPlanForm();
  const expected = {
    step,
    accepted_intent_v1: accepted,
    drafter,
    reviewer,
    ...(grounding !== undefined && { define_grounding_sha256: grounding }),
  };
  const spec = packSpecStage(
    expected,
    {
      status: 'define_reviewed',
      step,
      run_id,
      define: define.text,
      review: json({
        step,
        run_id,
        accepted_intent_v1: accepted,
        define_review,
        define_grounding_sha256: grounding,
      }),
    },
    form,
  );
  const plan = packPlanStage(
    { ...expected, spec, policy, readStepInputs },
    {
      status: 'plan_reviewed',
      step,
      run_id,
      transport_run_id: 'run_fresh_transport',
      reviewed_plan: json({ define_review, reviewed_plan }),
    },
    form,
  );
  return { accepted, stages: [{ [reviewFolder(step) + '/intent.md']: Buffer.from(SOURCE) }, spec, plan] };
}
