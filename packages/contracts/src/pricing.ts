import { z } from 'zod';

/** A price in USD per million tokens. */
const price = () => z.number().finite().nonnegative();

/**
 * The price of one model, each column as the public price page writes it, never derived from a multiplier: a cache
 * read is 0.025 times the input on Claude Fable 5.2 and 0.05 times on Claude Opus 5.5 and Claude Sonnet 5.5.
 */
const modelPriceSchema = () =>
  z.strictObject({
    input: price(),
    cache_write_5m: price(),
    cache_write_1h: price(),
    cache_read: price(),
    output: price(),
  });

/**
 * The model of an answer as the host shows it and keeps it: an identifier of the API's form, nothing a terminal would
 * read as a command. The usage journal is data the proxy wrote from an answer: any other value reads as `unknown`
 * (docs/design/journal/283.md). A price is given by the same names, so that none is accepted that no answer can match.
 */
export const usageModelId = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/**
 * The public API price of the models a planning names, with the page it was read from and the day it was read: what
 * the host estimates a planning would cost at that price, never an invoice (docs/design/journal/283.md). A model whose
 * price depends on the length of its prompt (Claude Haiku 5.5) is left out, and an answer of it is shown unpriced.
 */
const apiPricingSchema = () =>
  z.strictObject({
    version: z.literal(1),
    source: z.url({ protocol: /^https$/ }),
    read_on: z.iso.date(),
    unit: z.literal('USD per million tokens'),
    models: z
      .record(z.string().regex(usageModelId), modelPriceSchema())
      .refine((models) => Object.keys(models).length > 0),
  });

export type ApiPricing = z.infer<ReturnType<typeof apiPricingSchema>>;

export function parseApiPricing(raw: unknown): ApiPricing {
  return apiPricingSchema().parse(raw);
}

/**
 * The answers left unpriced, by model. A record of zod skips a key named `__proto__` without an issue
 * (zod/v4/core/schemas.js, `$ZodRecord`): such a key is refused here, so that no count is lost on reading.
 */
const modelCounts = () =>
  z
    .custom<object>((raw) => !Object.hasOwn(Object(raw), '__proto__'))
    .pipe(z.record(z.string().regex(usageModelId), z.number().int().positive()));

/** A count of answers or lines. */
const count = () => z.number().int().nonnegative();

/** The estimate of the cost of one command of a planning, as the host keeps it in the session's ledger. */
const planningCostSchema = () =>
  z.strictObject({
    low: z.number().finite().nonnegative(),
    high: z.number().finite().nonnegative(),
    answers: count(),
    unpriced: modelCounts(),
    unreadable: count(),
  });

export function parsePlanningCost(raw: unknown): z.infer<ReturnType<typeof planningCostSchema>> {
  return planningCostSchema().parse(raw);
}
