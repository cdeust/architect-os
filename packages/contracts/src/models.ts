import { z } from 'zod';
import { specRoute } from './spec-pipeline.js';

// An Anthropic preset is data for the existing Claude roles, not a provider router.
const providerSchema = () => z.literal('anthropic');
const effortSchema = () => z.enum(['low', 'medium', 'high', 'xhigh', 'max']);

const planningRoleSchema = () =>
  z.strictObject({
    provider: providerSchema(),
    model: specRoute.shape.model,
  });

const executionRoleSchema = () =>
  z.strictObject({
    provider: providerSchema(),
    model: specRoute.shape.model,
    effort: effortSchema(),
  });

const modelPresetSchema = () =>
  z.strictObject({
    version: z.literal(1),
    planning: z
      .strictObject({
        drafter: planningRoleSchema(),
        reviewer: planningRoleSchema(),
      })
      .refine(({ drafter, reviewer }) => drafter.model !== reviewer.model),
    execution: z.strictObject({
      build: executionRoleSchema(),
      build_fast: executionRoleSchema(),
      review: executionRoleSchema(),
    }),
  });

export type ModelPreset = z.infer<ReturnType<typeof modelPresetSchema>>;

export function parseModelPreset(raw: unknown): ModelPreset {
  return modelPresetSchema().parse(raw);
}
