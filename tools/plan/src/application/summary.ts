import { createHash } from 'node:crypto';
import type { PlanApprovalDecision } from '@architect-os/contracts';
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

/** Preserve every policy field including argv boundaries, not only the names chosen for displays. */
function policyLines(value: object, indent: string): string[] {
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const label = indent + '* ' + key + ':';
    if (child instanceof Object) {
      const nested = policyLines(child, indent + '  ');
      return nested.length ? [label, ...nested] : [label + ' none'];
    }
    const shown =
      typeof child === 'string'
        ? '`' + JSON.stringify(displayText(child)).replace(/\x60/g, '\\u0060') + '`'
        : String(child);
    return [label + ' ' + shown];
  });
}

export function isApprovalConfirmation(input: string | null): boolean {
  return input?.trim().toLowerCase() === 'approve';
}

/** The one versioned human document shared by preview, confirmation and verification. */
export function renderPlanSummary(prepared: PreparedPlan): string {
  const { data, policy, questions } = prepared.approvalView;
  const criteria = new Map(data.acceptance.map((entry) => [entry.id, entry]));
  const lines = [
    '# Plan: ' + prepared.manifest.step,
    '',
    'Run:',
    '',
    literalBlock(prepared.manifest.run_id),
    '',
    'Execution fingerprint (SHA-256): ' + prepared.approval_sha256,
    '',
    '## Objective',
    '',
    literalBlock(data.objective),
    '',
    '## Verification',
    '',
    literalBlock(data.verification),
    '',
    '## Requirements',
    '',
  ];
  for (const requirement of data.requirements) {
    lines.push('### ' + requirement.id, '', literalBlock(requirement.text), '');
  }

  lines.push('## Tickets', '');
  if (data.tickets) {
    lines.push('| ID | Points | Depends on | Acceptance |', '| --- | --- | --- | --- |');
    for (const ticket of data.tickets) {
      const deps = ticket.depends_on.length > 0 ? ticket.depends_on.join(', ') : 'none';
      lines.push(
        '| ' + [ticket.id, ticket.story_points, deps, ticket.acceptance_ids.join(', ')].join(' | ') + ' |',
      );
    }
  } else {
    lines.push('None');
  }
  lines.push('', '## Acceptance criteria (' + data.acceptance_ids.length + ')', '');
  for (const id of data.acceptance_ids) {
    // preparePlan proves the exact coverage and uniqueness of the same handoff.
    const { text, requirement_ids } = criteria.get(id)!;
    lines.push('### ' + id + ' (' + requirement_ids.join(', ') + ')', '', literalBlock(text), '');
  }

  lines.push('## Execution policy', '', ...policyLines(policy, ''), '', '## Scout questions', '');
  for (const [file, text] of Object.entries(questions)) {
    lines.push('### ' + file, '', literalBlock(text), '');
  }
  if (Object.keys(questions).length === 0) lines.push('None', '');

  lines.push('## Independent planning review', '');
  if (prepared.independent_reviews) {
    const { define, plan } = prepared.independent_reviews;
    const route = ({ provider, model }: typeof define.drafter) => provider + ' / ' + model;
    lines.push(
      '- Define: ' + route(define.drafter) + ' -> ' + route(define.reviewer) + ' (' + define.status + ')',
      '- Plan: ' + route(plan.drafter) + ' -> ' + route(plan.reviewer) + ' (' + plan.status + ')',
    );
  } else {
    lines.push('None (unreviewed proposal)');
  }
  return lines.join('\n') + '\n';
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
 * The decision read from the authority, if it approves the Markdown rendered again from the same sources. The reader of
 * the authority found it under the manifest digest of this Plan and refused a content that names another, or any
 * version other than 2 (`readPlanApproval` of the issuer, journal §172): the document digest is what remains to check.
 */
export function verifiedPlanApproval(
  prepared: PreparedPlan,
  decision: PlanApprovalDecision,
): PlanApprovalDecision | undefined {
  return decision.document_sha256 === sha256(renderPlanSummary(prepared)) ? decision : undefined;
}
