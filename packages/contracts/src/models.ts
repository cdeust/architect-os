import { z } from 'zod';

const modelIdSchema = () => z.string().regex(/^[a-z0-9][a-z0-9._:-]*$/);
const providerSchema = () => z.enum(['anthropic', 'openai', 'google']);
const effortSchema = () => z.enum(['low', 'medium', 'high', 'xhigh', 'max']);

const planningRoleSchema = () =>
  z.strictObject({
    provider: providerSchema(),
    model: modelIdSchema(),
  });

const executionRoleSchema = () =>
  z.strictObject({
    provider: providerSchema(),
    model: modelIdSchema(),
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
