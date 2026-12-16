import { createHash } from 'node:crypto';
import { z } from 'zod';

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u);
const text = z
  .string()
  .min(1)
  .max(384)
  .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value));
const snapshot = z.strictObject({
  commit: oid,
  paths: z.array(text).min(1).max(32),
  symbol: text,
  tree: oid,
});
const pendingBinding = {
  run_id: text,
  step: text,
};
const expected = z.strictObject({ ...pendingBinding, snapshot, evidence_sha256: digest });
const projection = z.strictObject({
  ...pendingBinding,
  impact: z.strictObject({
    coverage: z.strictObject({
      checked_files: z.number().int().positive(),
      epistemic: z.literal('lower-bound'),
      freshness: z.literal('fresh'),
      incomplete: z.number().int().nonnegative(),
      truncated: z.boolean(),
    }),
    facts: z.array(z.strictObject({ caller: text, target: text })).max(32),
    producer: z.strictObject({ binary_sha256: digest, version: text }),
    snapshot,
    version: z.literal('impact_evidence_v1'),
    evidence_sha256: digest,
    provenance: z.literal('supplied_not_attested'),
    approval_binding: z.literal('none'),
  }),
});

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, field]) => JSON.stringify(key) + ':' + canonical(field))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}

function normalizedScope(scope: z.infer<typeof snapshot>) {
  return { ...scope, paths: [...scope.paths].sort() };
}

/** A read-only preview assertion; no part enters the Plan's manifest or approval. */
export function readSpecImpactContext(
  expectedInput: unknown,
  receivedInput: unknown,
  manifest: { readonly run_id: string; readonly step: string },
) {
  const sources = expected.parse(expectedInput);
  const result = projection.parse(receivedInput);
  const { provenance: _provenance, approval_binding: _approval, evidence_sha256, ...payload } = result.impact;
  if (
    sources.run_id !== manifest.run_id ||
    sources.step !== manifest.step ||
    result.run_id !== sources.run_id ||
    result.step !== sources.step ||
    canonical(normalizedScope(sources.snapshot)) !== canonical(normalizedScope(payload.snapshot)) ||
    evidence_sha256 !== sources.evidence_sha256 ||
    evidence_sha256 !== createHash('sha256').update(canonical(payload)).digest('hex')
  )
    throw new Error('PLAN_IMPACT_CONTEXT_MISMATCH');
  return result.impact;
}
