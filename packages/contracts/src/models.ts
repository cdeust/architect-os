import { z } from 'zod';
import { specRoute } from './spec-pipeline.js';

// Planning names a provider explicitly; the trusted host separately admits its account and models.
/** The OpenAI models that may build or review, Astra first. */
export const codexModels = ['gpt-6.3-astra', 'gpt-6.2-sol'] as const;
export const codexModelSchema = z.enum(codexModels);
const effortSchema = () => z.enum(['low', 'medium', 'high', 'xhigh', 'max']);

const planningRoleSchema = () =>
  z.strictObject({
    provider: z.enum(['anthropic', 'openai']),
    model: specRoute.shape.model,
  });

const executionRoleSchema = () =>
  z.union([
    z.strictObject({
      provider: z.literal('anthropic'),
      model: specRoute.shape.model,
      effort: effortSchema(),
    }),
    z.strictObject({
      provider: z.literal('openai'),
      model: codexModelSchema,
      effort: z.enum(['low', 'medium', 'high', 'xhigh']),
    }),
  ]);

const modelPresetSchema = () =>
  z.strictObject({
    version: z.literal(1),
    planning: z
      .strictObject({
        drafter: planningRoleSchema(),
        reviewer: planningRoleSchema(),
        // The second judge of an architecture claim of the Define: Spec stops a reviewed run that would judge one twice
        // without it (`architecture_panel_route_required`), and the host cannot know at the request whether the Define
        // will hold such a claim, so every preset names it (journal, §279). Three models, as `specPlanningConfig` holds.
        panel_reviewer: planningRoleSchema(),
      })
      .refine(
        ({ drafter, reviewer, panel_reviewer }) =>
          new Set([drafter.model, reviewer.model, panel_reviewer.model]).size === 3,
      ),
    execution: z.strictObject({
      build: executionRoleSchema(),
      build_fast: executionRoleSchema(),
      review: executionRoleSchema(),
    }),
    // What the provider publishes of a model, and the page that says it. The host of the Responses API compacts a
    // conversation by it: the preset of that host names each model it builds and reviews with (model-preset.ts).
    published: z
      .record(
        z.string(),
        z.strictObject({ maxInputTokens: z.int().positive(), source: z.url({ protocol: /^https$/ }) }),
      )
      .optional(),
  });

export type ModelPreset = z.infer<ReturnType<typeof modelPresetSchema>>;

export function parseModelPreset(raw: unknown): ModelPreset {
  return modelPresetSchema().parse(raw);
}
