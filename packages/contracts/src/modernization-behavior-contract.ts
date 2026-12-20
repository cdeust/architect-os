import { z } from 'zod';

export const BEHAVIOR_CONTRACT_MAX_BYTES = 64 * 1024;

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u);
const text = z
  .string()
  .min(1)
  .max(384)
  .refine(
    (value) =>
      /\S/u.test(value) &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u.test(value),
  );
// Keep lines separate during validation so isolated surrogate halves cannot pair across a line break.
// The parsed note retains the original LF or CRLF bytes.
const reviewNote = z
  .string()
  .max(384)
  .refine((value) => text.safeParse(value.replace(/\r?\n/gu, ' ')).success);
const names = z.array(text).max(32);
const source = z.strictObject({
  path: text.refine(
    (value) =>
      !value.includes('\\') &&
      value
        .split('/')
        .every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git'),
  ),
  sha256: digest,
});
const rule = z.strictObject({
  id: z.string().regex(/^[A-Z][A-Z0-9_-]{0,31}$/u),
  rule: text,
  inputs: names,
  expected_outputs: names,
  confidence: z.enum(['low', 'medium', 'high']),
  review: z.enum(['confirmed', 'unreviewed', 'wrong', 'discuss']),
  review_note: reviewNote.optional(),
  sources: z.array(source).max(8),
});
const basis = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('p0_rules'), rules: z.array(rule).max(24) }),
  z.strictObject({
    kind: z.literal('uplift_baseline'),
    baseline: source.optional(),
    results: z.array(source).max(16),
    inputs: names,
    expected_outputs: names,
  }),
]);
const packet = z
  .strictObject({
    version: z.literal('modernization_behavior_contract_v1'),
    source_commit: oid,
    phase: z.strictObject({
      id: text,
      mode: z.enum(['transform', 'reimagine', 'uplift']),
      modules: names,
      entry_conditions: names,
      exit_conditions: names,
    }),
    basis,
    validation: z
      .array(
        z.strictObject({
          method: z.enum(['characterization', 'contract', 'dual_execution', 'property_based', 'manual_uat']),
          independent: z.boolean(),
          expected_evidence: text,
        }),
      )
      .max(12),
    unresolved_questions: names,
  })
  .refine(
    ({ basis }) =>
      basis.kind !== 'p0_rules' || new Set(basis.rules.map(({ id }) => id)).size === basis.rules.length,
  );

export type ModernizationBehaviorContract = z.output<typeof packet>;

export const parseModernizationBehaviorContract = (raw: unknown): ModernizationBehaviorContract =>
  packet.parse(raw);

export function readModernizationBehaviorContract(raw: unknown) {
  const data = parseModernizationBehaviorContract(raw);
  const blockers: { code: string; rule_id?: string; review_note?: string }[] = [];
  if (!data.phase.modules.length || !data.phase.entry_conditions.length || !data.phase.exit_conditions.length)
    blockers.push({ code: 'PHASE_BOUNDARIES_MISSING' });
  if (!data.validation.some(({ independent }) => independent))
    blockers.push({ code: 'INDEPENDENT_VALIDATION_PLAN_MISSING' });
  if (data.unresolved_questions.length) blockers.push({ code: 'HUMAN_QUESTIONS_OPEN' });
  if (data.basis.kind === 'uplift_baseline') {
    if (data.phase.mode !== 'uplift') blockers.push({ code: 'BASELINE_BASIS_REQUIRES_UPLIFT' });
    if (!data.basis.baseline || !data.basis.results.length)
      blockers.push({ code: 'UPLIFT_BASELINE_OR_RESULTS_MISSING' });
    if (!data.basis.inputs.length || !data.basis.expected_outputs.length)
      blockers.push({ code: 'BASELINE_BEHAVIOR_MISSING' });
  } else {
    if (data.phase.mode === 'uplift') blockers.push({ code: 'UPLIFT_BASELINE_REQUIRED' });
    if (!data.basis.rules.length) blockers.push({ code: 'P0_RULES_MISSING' });
    for (const entry of data.basis.rules) {
      if (!entry.sources.length) blockers.push({ code: 'P0_SOURCE_MISSING', rule_id: entry.id });
      if (!entry.inputs.length || !entry.expected_outputs.length)
        blockers.push({ code: 'P0_BEHAVIOR_MISSING', rule_id: entry.id });
      if (entry.review === 'wrong' || entry.review === 'discuss')
        blockers.push({
          code: 'P0_REVIEW_UNRESOLVED',
          rule_id: entry.id,
          ...(entry.review_note === undefined ? {} : { review_note: entry.review_note }),
        });
      else if (entry.confidence !== 'high' && entry.review !== 'confirmed')
        blockers.push({ code: 'P0_CONFIRMATION_REQUIRED', rule_id: entry.id });
    }
  }
  return {
    ...data,
    status: blockers.length ? 'incomplete' : 'contract_inputs_present',
    provenance: 'supplied_not_attested',
    validation_status: 'not_executed',
    approval_binding: 'none',
    plan_association: 'not_checked',
    blockers,
  } as const;
}
