import type { preparePlan } from './prepare.js';

export type PreparedPlan = ReturnType<typeof preparePlan>;

interface BriefData {
  readonly objective: string;
  readonly acceptance_ids: readonly string[];
  readonly acceptance: readonly { readonly id: string; readonly text: string }[];
  readonly tickets?: readonly {
    readonly id: string;
    readonly story_points: number;
    readonly depends_on: readonly string[];
    readonly acceptance_ids: readonly string[];
  }[];
}

interface StepPolicyData {
  readonly build: { readonly model: string; readonly effort: string };
  readonly checks: readonly { readonly name: string }[];
  readonly reviews: readonly { readonly name: string; readonly model: string; readonly effort: string }[];
}

export function isApprovalConfirmation(input: string | null): boolean {
  if (input === null) return false;
  const normalized = input.trim().toLowerCase();
  return normalized === 'approve' || normalized === 'yes' || normalized === 'y';
}

export function renderPlanSummary(prepared: PreparedPlan): string {
  const brief = prepared.files['brief.md'];
  const data = JSON.parse(
    brief.slice(brief.indexOf('```json\n') + 8, brief.lastIndexOf('\n```')),
  ) as BriefData;
  const step = JSON.parse(prepared.files['step.json']) as StepPolicyData;
  const acceptanceById = new Map(data.acceptance.map(({ id, text }) => [id, text]));

  const lines: string[] = [
    `# Plan: ${prepared.manifest.step}`,
    '',
    `- Run: ${prepared.manifest.run_id}`,
    `- Approval fingerprint: ${prepared.approval_sha256.slice(0, 12)}`,
    '',
    '## Objective',
    '',
    data.objective,
    '',
    '## Tickets',
    '',
  ];

  if (data.tickets) {
    lines.push('| ID | Points | Depends on | Acceptance |', '| --- | --- | --- | --- |');
    for (const ticket of data.tickets) {
      const deps = ticket.depends_on.length > 0 ? ticket.depends_on.join(', ') : 'none';
      lines.push(`| ${ticket.id} | ${ticket.story_points} | ${deps} | ${ticket.acceptance_ids.join(', ')} |`);
    }
  } else {
    lines.push('None');
  }

  lines.push('', `## Acceptance criteria (${data.acceptance_ids.length})`, '');
  for (const id of data.acceptance_ids) {
    lines.push(`- ${id}: ${acceptanceById.get(id)}`);
  }

  const checks = step.checks.length > 0 ? step.checks.map(({ name }) => name).join(', ') : 'none';
  const reviews =
    step.reviews.length > 0
      ? step.reviews.map(({ name, model, effort }) => `${name} (${model}, ${effort})`).join(', ')
      : 'none';

  lines.push(
    '',
    '## Execution policy',
    '',
    `- Build: ${step.build.model} (${step.build.effort})`,
    `- Checks: ${checks}`,
    `- Independent reviews: ${reviews}`,
    '',
    '## Independent planning review',
    '',
  );

  if (prepared.independent_reviews) {
    const { define, plan } = prepared.independent_reviews;
    lines.push(
      `- Define: ${define.drafter.model} -> ${define.reviewer.model} (${define.status})`,
      `- Plan: ${plan.drafter.model} -> ${plan.reviewer.model} (${plan.status})`,
    );
  } else {
    lines.push('None (unreviewed proposal)');
  }

  return `${lines.join('\n')}\n`;
}
