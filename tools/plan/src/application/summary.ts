import { createHash } from 'node:crypto';
import type { PlanApprovalDecision, PlanForm } from '@architect-os/contracts';
import type { preparePlan, SessionView } from './prepare.js';
import { codeSpan, commandLine, duration, host, textBlock, textItem } from './markdown.js';
import {
  criterionItems,
  opening,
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
 * Every field of the policy and of its skills, as the host reads them, so nothing the operator approves is left out of
 * the page (journal, §191): a list of strings is one command line, an object is a nested list. A field the policy file
 * left out, which the host filled (`defaults`), says so: the page never gives the host's choice to the operator.
 */
export function settingLines(value: object, indent: string, defaults?: readonly string[], at = ''): string[] {
  const list = Array.isArray(value);
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const path = at + key;
    const name = list ? 'item ' + (Number(key) + 1) : codeSpan(key);
    const label = indent + '- ' + name + (defaults?.includes(path) ? ' (host default)' : '') + ':';
    if (Array.isArray(child) && child.length > 0 && child.every((entry) => typeof entry === 'string'))
      return [label + ' ' + commandLine(child)];
    if (child instanceof Object) {
      const nested = settingLines(child, indent + '  ', defaults, path + '.');
      return nested.length ? [label, ...nested] : [label + ' none'];
    }
    return [label + ' ' + (typeof child === 'string' ? codeSpan(child) : String(child))];
  });
}

/** A model session in words: its model, the provider when the policy names one, its effort and its time limit. */
function session({ model, provider, effort, limitSeconds }: SessionView): string {
  return (
    'the model ' +
    codeSpan(model) +
    (provider === undefined ? '' : ' of ' + codeSpan(provider)) +
    ', with ' +
    codeSpan(effort) +
    ' effort, for at most ' +
    duration(limitSeconds)
  );
}

/** The sessions of one kind, each on its line, or `none`. */
function named(title: string, sessions: readonly (SessionView & { readonly name: string })[]): string[] {
  if (sessions.length === 0) return [title + ': none.'];
  return [
    title + ':',
    '',
    ...sessions.map((entry) => '- ' + codeSpan(entry.name) + ': ' + session(entry) + '.'),
  ];
}

/** Who builds, which checks run and who reviews, in sentences, then the exact settings. */
function policyContent(prepared: PreparedPlan): string[] {
  const { policy } = prepared.approvalView;
  const checks =
    policy.checks.length === 0
      ? ['Checks after the build: none.']
      : [
          'Checks after the build, each of which must pass:',
          '',
          ...policy.checks.map(
            ({ name, command, limitSeconds }) =>
              '- ' +
              codeSpan(name) +
              ': runs ' +
              commandLine(command) +
              ', for at most ' +
              duration(limitSeconds) +
              '.',
          ),
        ];
  const skills = prepared.manifest.policy_skills;
  return [
    'The change is written by ' + session(policy.build) + '.',
    '',
    ...named('Scouts before the build', policy.scouts),
    '',
    ...checks,
    '',
    ...named('Reviews after the checks', policy.reviews),
    '',
    'At most ' + policy.parallel + ' sessions of the same kind run at the same time.',
    '',
    'The exact settings:',
    '',
    ...settingLines(policy, '', prepared.approvalView.defaults),
    ...(skills ? settingLines({ policy_skills: skills }, '') : []),
  ];
}

export function isApprovalConfirmation(input: string | null): boolean {
  return input?.trim().toLowerCase() === 'approve';
}

/** What each part of the Plan shows; `undefined` when the producer gave nothing for it. */
function planContent(prepared: PreparedPlan): SectionContent {
  const { data, questions } = prepared.approvalView;
  const criteria = new Map(data.acceptance.map((entry) => [entry.id, entry]));
  const reviews = prepared.independent_reviews;
  const route = ({ provider, model }: NonNullable<typeof reviews>['define']['drafter']) =>
    codeSpan(provider + ' ' + model);
  const reviewed = (what: string, review: NonNullable<typeof reviews>['define']) =>
    '- ' +
    opening(what) +
    ' were drafted by ' +
    route(review.drafter) +
    ' and reviewed by ' +
    route(review.reviewer) +
    ': ' +
    review.status +
    ', no finding left open.';
  return {
    objective: textBlock(data.objective),
    verification: textBlock(data.verification),
    requirements: requirementItems(data.requirements),
    tickets: hostTable(data.tickets),
    // preparePlan proves the exact coverage and uniqueness of the same handoff.
    acceptance: criterionItems(data.acceptance_ids.map((id) => criteria.get(id)!)),
    files: data.files?.length ? host(data.files.map((path) => '- ' + codeSpan(path))) : undefined,
    // A risk is one line (`planRiskRefusal`): a code span shows it as written.
    risks: data.risks?.length ? host(data.risks.map((risk) => '- ' + codeSpan(risk))) : undefined,
    policy: host(policyContent(prepared)),
    scout_questions:
      Object.keys(questions).length > 0
        ? Object.entries(questions).flatMap(([file, text]) =>
            textItem(codeSpan(file.slice('scout.'.length, -'.md'.length)), text),
          )
        : undefined,
    independent_review:
      reviews &&
      host([
        reviewed(SPECIFICATION_TEXTS, reviews.define),
        reviewed(PLAN_TEXTS, reviews.plan),
        // `plan_sha256` binds the skills of the target too (prepare.ts): they are the reviewed plan's, not the operator's.
        ...(prepared.manifest.policy_skills
          ? [
              '- The skills of the target listed under ' +
                codeSpan('policy_skills') +
                ' in the exact settings, at the commit shown there, are bound by the receipt of that review of the plan.',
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
      drafted: SPECIFICATION_TEXTS + ', ' + PLAN_TEXTS,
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
