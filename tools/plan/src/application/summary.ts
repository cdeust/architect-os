import { createHash } from 'node:crypto';
import {
  codeSpan,
  commandLine,
  duration,
  host,
  opening,
  say,
  textBlock,
  textItem,
  type PlanApprovalDecision,
  type PlanForm,
  type Said,
} from '@architect-os/contracts';
import type { preparePlan, SessionView } from './prepare.js';
import {
  criterionItems,
  PLAN_TEXTS,
  renderDocument,
  SPECIFICATION_TEXTS,
  requirementItems,
  hostTable,
  type SectionContent,
} from './readable.js';

type PreparedPlan = ReturnType<typeof preparePlan>;

const sha256 = (document: string) => createHash('sha256').update(document).digest('hex');

/**
 * A value of the exact settings that is no list and no object: a string in a code span, any other as JSON writes it, by
 * its type. A boolean or null is said in the host's own words, never as its value (`said.ts`).
 */
function scalar(child: unknown): Said {
  switch (typeof child) {
    case 'string':
      return codeSpan(child);
    case 'number':
      return say`${child}`;
    case 'boolean':
      return child ? say`true` : say`false`;
    default:
      return say`null`;
  }
}

/**
 * Every field of the policy and of its skills, as the host reads them, so nothing the operator approves is left out of
 * the page (journal, §191): a list of strings is one command line, an object is a nested list. A field the policy file
 * left out, which the host filled (`defaults`), says so: the page never gives the host's choice to the operator.
 */
export function settingLines(value: object, indent: Said, defaults?: readonly string[], at = ''): Said[] {
  const list = Array.isArray(value);
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const path = at + key;
    const name = list ? say`item ${Number(key) + 1}` : codeSpan(key);
    const label = defaults?.includes(path)
      ? say`${indent}- ${name} (host default):`
      : say`${indent}- ${name}:`;
    if (Array.isArray(child) && child.length > 0 && child.every((entry) => typeof entry === 'string'))
      return [say`${label} ${commandLine(child)}`];
    if (child instanceof Object) {
      const nested = settingLines(child, say`${indent}  `, defaults, path + '.');
      return nested.length ? [label, ...nested] : [say`${label} none`];
    }
    return [say`${label} ${scalar(child)}`];
  });
}

/** A model session in words: its model, the provider when the policy names one, its effort and its time limit. */
function session({ model, provider, effort, limitSeconds }: SessionView): Said {
  const of = provider === undefined ? say`` : say` of ${codeSpan(provider)}`;
  return say`the model ${codeSpan(model)}${of}, with ${codeSpan(effort)} effort, for at most ${duration(limitSeconds)}`;
}

/** The sessions of one kind, each on its line, or `none`. */
function named(title: Said, sessions: readonly (SessionView & { readonly name: string })[]): Said[] {
  if (sessions.length === 0) return [say`${title}: none.`];
  return [
    say`${title}:`,
    say``,
    ...sessions.map((entry) => say`- ${codeSpan(entry.name)}: ${session(entry)}.`),
  ];
}

/** Who builds, which checks run and who reviews, in sentences, then the exact settings. */
function policyContent(prepared: PreparedPlan): Said[] {
  const { policy } = prepared.approvalView;
  const checks =
    policy.checks.length === 0
      ? [say`Checks after the build: none.`]
      : [
          say`Checks after the build, each of which must pass:`,
          say``,
          ...policy.checks.map(
            ({ name, command, limitSeconds }) =>
              say`- ${codeSpan(name)}: runs ${commandLine(command)}, for at most ${duration(limitSeconds)}.`,
          ),
        ];
  const skills = prepared.manifest.policy_skills;
  return [
    say`The change is written by ${session(policy.build)}.`,
    say``,
    ...named(say`Scouts before the build`, policy.scouts),
    say``,
    ...checks,
    ...(policy.acceptanceChecks ?? []).map(
      ({ id, check }) =>
        say`- ${codeSpan(id)} requires ${codeSpan(check)}. All earlier checks must pass first.`,
    ),
    say``,
    ...named(say`Reviews after the checks`, policy.reviews),
    say``,
    // The operator approves the criteria: he reads here what can establish them.
    ...(policy.reviews.length === 0
      ? []
      : [
          say`A review reads the worktree, the change and what the checks printed, and it can change, compile and run a copy of the worktree, with no network. No review can find that a criterion is met when only a person, the network, a database, a sandbox or another machine can show it: the change is then refused.`,
          say``,
        ]),
    say`At most ${policy.parallel} sessions of the same kind run at the same time.`,
    say``,
    say`The exact settings:`,
    say``,
    ...settingLines(policy, say``, prepared.approvalView.defaults),
    ...(prepared.grounding ? settingLines({ grounding: prepared.grounding }, say``) : []),
    ...(skills ? settingLines({ policy_skills: skills }, say``) : []),
  ];
}

/** The words of the status a receipt of an independent review records: the one its schema admits. */
const REVIEW_STATUS: Record<'clear', Said> = { clear: say`clear` };

export function isApprovalConfirmation(input: string | null): boolean {
  return input?.trim().toLowerCase() === 'approve';
}

/** Show the operator's contract as quoted data, outside the words covered by the Spec reviews. */
function modernizationSection(prepared: PreparedPlan) {
  if (prepared.modernization === undefined) return [];
  return [
    ...host([
      say``,
      say`### Modernization behavior contract`,
      say``,
      say`The operator supplies these obligations for this phase. Plan approval covers the written obligations only.`,
      say`Source references are unverified. Validation is planned, not executed. The Spec reviews do not cover this contract or establish equivalence.`,
      say``,
    ]),
    ...textBlock(JSON.stringify(prepared.modernization.contract, null, 2)),
  ];
}

/** What each part of the Plan shows; `undefined` when the producer gave nothing for it. */
function planContent(prepared: PreparedPlan): SectionContent {
  const { data, questions } = prepared.approvalView;
  const criteria = new Map(data.acceptance.map((entry) => [entry.id, entry]));
  const reviews = prepared.independent_reviews;
  const route = ({ provider, model }: NonNullable<typeof reviews>['define']['drafter']) =>
    codeSpan(provider + ' ' + model);
  const reviewed = (what: Said, review: NonNullable<typeof reviews>['define']) =>
    say`- ${opening(what)} were drafted by ${route(review.drafter)} and reviewed by ${route(review.reviewer)}: ${REVIEW_STATUS[review.status]}, no finding left open.`;
  return {
    objective: textBlock(data.objective),
    verification: textBlock(data.verification),
    requirements: requirementItems(data.requirements),
    tickets: hostTable(data.tickets),
    // preparePlan proves the exact coverage and uniqueness of the same handoff.
    acceptance: criterionItems(data.acceptance_ids.map((id) => criteria.get(id)!)),
    files: data.files?.length ? host(data.files.map((path) => say`- ${codeSpan(path)}`)) : undefined,
    // A risk is one line (`planRiskRefusal`): a code span shows it as written.
    risks: data.risks?.length ? host(data.risks.map((risk) => say`- ${codeSpan(risk)}`)) : undefined,
    policy: [...host(policyContent(prepared)), ...modernizationSection(prepared)],
    scout_questions:
      Object.keys(questions).length > 0
        ? Object.entries(questions).flatMap(([file, text]) =>
            textItem(codeSpan(file.slice('scout.'.length, -'.md'.length)), text),
          )
        : undefined,
    independent_review:
      reviews &&
      host([
        reviewed(
          prepared.original_approval_sha256 ? say`the original specification texts` : SPECIFICATION_TEXTS,
          reviews.define,
        ),
        reviewed(prepared.original_approval_sha256 ? say`the original plan texts` : PLAN_TEXTS, reviews.plan),
        ...(prepared.original_approval_sha256
          ? [
              say`- The host clarified verification, risks and the timing of evidence after those reviews. The model reviews cover the original inputs only. The new human decision covers this page and its revised Build brief.`,
              say`- Original execution manifest (SHA-256) ${codeSpan(prepared.original_approval_sha256)}`,
            ]
          : []),
        // `plan_sha256` binds the skills of the target too (prepare.ts): they are the reviewed plan's, not the operator's.
        ...(prepared.manifest.policy_skills
          ? [
              say`- The skills of the target listed under ${codeSpan('policy_skills')} in the exact settings, at the commit shown there, are bound by the receipt of that review of the plan.`,
            ]
          : []),
      ]),
  };
}

/** The title of the first part the form requires and the producer left empty, if any. */
export function missingPlanSection(prepared: PreparedPlan, form: PlanForm): string | undefined {
  const content = planContent(prepared);
  return form.sections.find(({ key, required }) => required && content[key] === undefined)?.title;
}

/**
 * `plan.md`: the one versioned document shared by preview, confirmation, verification and the Step's commit, in the
 * order of the Plan form. Its fingerprint is the digest of the execution manifest the approval and the admission
 * receipt bind (`approval_sha256`), and the approval binds its own bytes (`document_sha256`).
 */
export function renderPlanSummary(prepared: PreparedPlan, form: PlanForm): string {
  return renderDocument(
    form,
    {
      words: form.plan,
      name: prepared.manifest.step,
      fingerprint: prepared.approval_sha256,
      run_id: prepared.manifest.run_id,
      drafted: prepared.original_approval_sha256
        ? say`the original inputs to the revised instructions`
        : say`${SPECIFICATION_TEXTS}, ${PLAN_TEXTS}`,
      reviews: prepared.independent_reviews
        ? [prepared.independent_reviews.define, prepared.independent_reviews.plan]
        : [],
      operator: form.plan.operator,
    },
    form.sections.map(({ key }) => key),
    planContent(prepared),
    { acceptance: prepared.approvalView.data.acceptance_ids.length },
  );
}

/** The decision the operator typed on the displayed Plan, as the issuer records it in the host authority (§172). */
export function planApprovalOf(prepared: PreparedPlan, displayed: string): PlanApprovalDecision {
  return {
    version: 2,
    decision: 'approve',
    approval_sha256: prepared.approval_sha256,
    document_sha256: sha256(displayed),
  };
}

/**
 * The decision read from the authority, if it approves the Markdown rendered again from the same sources in the Plan
 * form of the launcher (journal, §191). The reader of the authority found it under the manifest digest of this Plan and
 * refused a content that names another, or any version other than 2 (`readPlanApproval` of the issuer, journal §172):
 * the document digest is what remains to check. A Plan form that renames or moves a part changes that document, so a
 * decision taken under the former form no longer approves it.
 */
export function verifiedPlanApproval(
  prepared: PreparedPlan,
  decision: PlanApprovalDecision,
  form: PlanForm,
): PlanApprovalDecision | undefined {
  return decision.document_sha256 === sha256(renderPlanSummary(prepared, form)) ? decision : undefined;
}
