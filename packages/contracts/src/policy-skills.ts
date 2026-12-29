import { z } from 'zod';

/**
 * Le nom d'une skill qu'une cible déclare : des a-z, 0-9 et -, sans - en tête. Ni `/`, ni `.`, ni `:`, ni `*`,
 * `?`, `[`, barre oblique inverse ou espace : aucun nom ne sort du dépôt ni ne porte une magie de chemin de git.
 */
export function skillNameSchema() {
  return z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'a skill name is made of a-z, 0-9 and -, not starting with -');
}

// The order of these properties is the byte order of Spec's reviewed_plan_v1 binding.
const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const policyProof = z.strictObject({
  target_sha256: digest,
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  skills: z
    .array(z.strictObject({ name: skillNameSchema(), sha256: digest }))
    .min(1)
    .refine((items) => new Set(items.map((item) => item.name)).size === items.length),
});
export type PolicyProof = z.infer<typeof policyProof>;
export interface PolicySnapshot {
  readonly target_sha256: string;
  readonly commit: string;
  readonly skills: readonly { readonly name: string; readonly text: string }[];
}
