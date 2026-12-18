import { createHash } from 'node:crypto';
import type { PlanApprovalDecision, PlanForm, PlanSectionKey } from '@architect-os/contracts';
import type { preparePlan } from './prepare.js';

type PreparedPlan = ReturnType<typeof preparePlan>;

const sha256 = (document: string) => createHash('sha256').update(document).digest('hex');

/** Plain text for a terminal, not terminal instructions. Keep only the LF that forms the displayed lines. */
function displayText(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, (character) =>
    character === '\n' ? character : '\\u{' + character.codePointAt(0)!.toString(16) + '}',
  );
}

/** Indent input text, so Markdown syntax in it is shown as data, not interpreted as document structure. */
function literalBlock(text: string): string {
  return displayText(text)
    .split('\n')
    .map((line) => '    ' + line)
    .join('\n');
}

/**
 * A string shown as data on one line: a JSON string in a code span. `displayText` rewrites every control and format
 * character, `JSON.stringify` escapes the quote and the line break, and the backtick is written `\u0060`, so the text
 * can leave neither its quotes nor its span, whatever a model wrote in it (journal, §230).
 */
function quotedText(text: string): string {
  return '`' + JSON.stringify(displayText(text)).replace(/\x60/g, '\\u0060') + '`';
}

/** Each entry a model wrote, one quoted item per line; `undefined` when it wrote none. */
function quotedItems(entries: readonly string[] | undefined): string[] | undefined {
  return entries?.length ? entries.map((entry) => '- ' + quotedText(entry)) : undefined;
}

/** Preserve every policy field including argv boundaries, not only the names chosen for displays. */
function policyLines(value: object, indent: string): string[] {
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const label = indent + '* ' + key + ':';
    if (child instanceof Object) {
      const nested = policyLines(child, indent + '  ');
      return nested.length ? [label, ...nested] : [label + ' none'];
    }
    const shown = typeof child === 'string' ? quotedText(child) : String(child);
    return [label + ' ' + shown];
  });
}

export function isApprovalConfirmation(input: string | null): boolean {
  return input?.trim().toLowerCase() === 'approve';
}

type PlanContent = Record<PlanSectionKey, string[] | undefined>;

/** What each part of the form shows; `undefined` when the producer gave nothing for it. */
function planContent(prepared: PreparedPlan): PlanContent {
  const { data, policy, questions } = prepared.approvalView;
  const criteria = new Map(data.acceptance.map((entry) => [entry.id, entry]));
  const items = (entries: string[][]) => entries.flatMap((entry, index) => (index ? ['', ...entry] : entry));
  const reviews = prepared.independent_reviews;
  const route = ({ provider, model }: NonNullable<typeof reviews>['define']['drafter']) =>
    provider + ' / ' + model;
  return {
    objective: [literalBlock(data.objective)],
    verification: [literalBlock(data.verification)],
    requirements: items(data.requirements.map(({ id, text }) => ['### ' + id, '', literalBlock(text)])),
    tickets: data.tickets && [
      '| ID | Points | Depends on | Acceptance |',
      '| --- | --- | --- | --- |',
      ...data.tickets.map(
        (ticket) =>
          '| ' +
          [
            ticket.id,
            ticket.story_points,
            ticket.depends_on.length > 0 ? ticket.depends_on.join(', ') : 'none',
            ticket.acceptance_ids.join(', '),
          ].join(' | ') +
          ' |',
      ),
    ],
    acceptance: items(
      data.acceptance_ids.map((id) => {
        // preparePlan proves the exact coverage and uniqueness of the same handoff.
        const { text, requirement_ids } = criteria.get(id)!;
        return ['### ' + id + ' (' + requirement_ids.join(', ') + ')', '', literalBlock(text)];
      }),
    ),
    files: quotedItems(data.files),
    risks: quotedItems(data.risks),
    policy: [
      ...policyLines(policy, ''),
      ...(prepared.manifest.policy_skills
        ? policyLines({ policy_skills: prepared.manifest.policy_skills }, '')
        : []),
    ],
    scout_questions:
      Object.keys(questions).length > 0
        ? items(Object.entries(questions).map(([file, text]) => ['### ' + file, '', literalBlock(text)]))
        : undefined,
    independent_review: reviews && [
      '- Define: ' +
        route(reviews.define.drafter) +
        ' -> ' +
        route(reviews.define.reviewer) +
        ' (' +
        reviews.define.status +
        ')',
      '- Plan: ' +
        route(reviews.plan.drafter) +
        ' -> ' +
        route(reviews.plan.reviewer) +
        ' (' +
        reviews.plan.status +
        ')',
    ],
  };
}

/** What an absent part shows: the same words as before the form (journal, §191), so no approved document changes. */
const ABSENT: Partial<Record<PlanSectionKey, string>> = { independent_review: 'None (unreviewed proposal)' };

/** The title of the first part the form requires and the producer left empty, if any. */
export function missingPlanSection(prepared: PreparedPlan, form: PlanForm): string | undefined {
  const content = planContent(prepared);
  return form.sections.find(({ key, required }) => required && content[key] === undefined)?.title;
}

function modernizationSection(prepared: PreparedPlan): string[] {
  if (prepared.modernization === undefined) return [];
  return [
    '',
    '## Modernization behavior contract',
    '',
    'The operator supplies these phase obligations for this Plan. The Plan approval covers the written obligations, not the phase outcome.',
    'Source references are not attested. Validation is planned, not executed. This contract does not establish equivalence or replace the independent Spec reviews.',
    '',
    literalBlock(JSON.stringify(prepared.modernization.contract, null, 2)),
  ];
}

/** The one versioned human document shared by preview, confirmation and verification, in the order of the Plan form. */
export function renderPlanSummary(prepared: PreparedPlan, form: PlanForm): string {
  const content = planContent(prepared);
  const count = prepared.approvalView.data.acceptance_ids.length;
  const sections = form.sections.map(({ key, title }) => [
    '## ' + title + (key === 'acceptance' ? ' (' + count + ')' : ''),
    '',
    ...(content[key] ?? [ABSENT[key] ?? 'None']),
  ]);
  return (
    [
      '# Plan: ' + prepared.manifest.step,
      '',
      'Run:',
      '',
      literalBlock(prepared.manifest.run_id),
      '',
      'Execution fingerprint (SHA-256): ' + prepared.approval_sha256,
      '',
      ...sections.flatMap((lines, index) => (index ? ['', ...lines] : lines)),
      ...modernizationSection(prepared),
    ].join('\n') + '\n'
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
