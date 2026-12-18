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
  });

export type ModelPreset = z.infer<ReturnType<typeof modelPresetSchema>>;

export function parseModelPreset(raw: unknown): ModelPreset {
  return modelPresetSchema().parse(raw);
}
