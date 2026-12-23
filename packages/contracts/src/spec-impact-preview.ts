import { createHash } from 'node:crypto';
import { z } from 'zod';

// The fields of Spec's `impact_evidence_v1` projection (`plan_impact_context_v1`), in the order Spec writes them, so
// that the digest of the parsed value is the digest Spec computed and acknowledged (journal §294).
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u);
// How long a name is, and how many paths and facts there are, follow the change: Spec bounds none of them either.
const text = z
  .string()
  .min(1)
  .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value));
const snapshot = z.strictObject({
  commit: oid,
  paths: z.array(text).min(1),
  symbol: text,
  tree: oid,
});
const binding = { run_id: text, step: text };
const expectedSchema = z.strictObject({ ...binding, snapshot, evidence_sha256: digest });
const projectionSchema = z.strictObject({
  ...binding,
  impact: z.strictObject({
    coverage: z.strictObject({
      checked_files: z.number().int().positive(),
      epistemic: z.literal('lower-bound'),
      freshness: z.literal('fresh'),
      incomplete: z.number().int().nonnegative(),
      truncated: z.boolean(),
    }),
    facts: z.array(z.strictObject({ caller: text, target: text })),
    producer: z.strictObject({ binary_sha256: digest, version: text }),
    snapshot,
    version: z.literal('impact_evidence_v1'),
    evidence_sha256: digest,
    provenance: z.literal('supplied_not_attested'),
    approval_binding: z.literal('none'),
  }),
});

type Snapshot = z.infer<typeof snapshot>;
export type SpecImpact = z.infer<typeof projectionSchema>['impact'];
export type SpecImpactRead =
  | { readonly status: 'ok'; readonly impact: SpecImpact }
  | {
      readonly status: 'refused';
      readonly code: 'PLAN_IMPACT_CONTEXT_INVALID' | 'PLAN_IMPACT_CONTEXT_MISMATCH';
    };

/** Spec compares the snapshots with their paths sorted: the same set of paths, in any order, is the same snapshot. */
function sameSnapshot(left: Snapshot, right: Snapshot): boolean {
  const sorted = (value: Snapshot) => JSON.stringify({ ...value, paths: [...value.paths].sort() });
  return sorted(left) === sorted(right);
}

/** The digest Spec acknowledged: SHA-256 of the projection's observation, without the three labels Spec adds after. */
function evidenceDigest({ coverage, facts, producer, snapshot, version }: SpecImpact): string {
  return createHash('sha256')
    .update(JSON.stringify({ coverage, facts, producer, snapshot, version }))
    .digest('hex');
}

/**
 * The Spec impact projection `received`, shown only if it is the one the operator `expected` for this Plan: the same
 * planning run and Step as the Plan's manifest, the same snapshot, the acknowledged digest, and that digest the
 * digest of its observation. A read-only preview: no part enters the Plan's manifest or its approval.
 */
export function readSpecImpactContext(
  expected: unknown,
  received: unknown,
  manifest: { readonly run_id: string; readonly step: string },
): SpecImpactRead {
  const sources = expectedSchema.safeParse(expected);
  const projection = projectionSchema.safeParse(received);
  if (!sources.success || !projection.success)
    return { status: 'refused', code: 'PLAN_IMPACT_CONTEXT_INVALID' };
  const bound = (value: { run_id: string; step: string }) =>
    value.run_id === manifest.run_id && value.step === manifest.step;
  const { impact } = projection.data;
  if (
    !bound(sources.data) ||
    !bound(projection.data) ||
    !sameSnapshot(sources.data.snapshot, impact.snapshot) ||
    impact.evidence_sha256 !== sources.data.evidence_sha256 ||
    impact.evidence_sha256 !== evidenceDigest(impact)
  )
    return { status: 'refused', code: 'PLAN_IMPACT_CONTEXT_MISMATCH' };
  return { status: 'ok', impact };
}
