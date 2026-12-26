import { usageModelId, type ApiPricing } from '@architect-os/contracts';

/** The estimate of what the answers of a planning would cost at the public API price: never an invoice. */
export interface PlanningCost {
  /** USD with every cache write priced as a 5-minute write, then as a 1-hour write: the record does not say which. */
  readonly low: number;
  readonly high: number;
  /** The lines read: one per answer of the API. */
  readonly answers: number;
  /** Answers that spent tokens of a model the pricing does not hold, by model ("unknown" when the answer named none). */
  readonly unpriced: Readonly<Record<string, number>>;
  /** Lines that are not a JSON object: counted, never guessed. */
  readonly unreadable: number;
}

const TOKENS = [
  'input_tokens',
  'output_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
] as const;

/** A count of tokens of a line, or 0 when the line holds none, or no finite count: an error answer spends none. */
const count = (line: Record<string, unknown>, key: (typeof TOKENS)[number]) => {
  const value = line[key];
  return Number.isFinite(value) ? Math.max(0, value as number) : 0;
};

function parsed(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Prices each answer on its own, from its model's columns: input, output, cache reads, and cache writes at the
 * 5-minute and at the 1-hour price. An answer that spent no token costs nothing whatever its model.
 */
export function planningCost(lines: readonly string[], pricing: ApiPricing): PlanningCost {
  let low = 0;
  let high = 0;
  let unreadable = 0;
  // A map, so that a model named after a key every object holds (`constructor`) is counted as any other.
  const unpriced = new Map<string, number>();
  for (const text of lines) {
    const line = parsed(text);
    if (!line) {
      unreadable += 1;
      continue;
    }
    // A refused or interrupted Responses stream may have consumed unknown usage. Count it as unavailable,
    // rather than treating the absence of native counters as a free turn.
    if (
      line.provider === 'openai' &&
      (!Number.isSafeInteger(line.input_tokens) ||
        Number(line.input_tokens) < 0 ||
        !Number.isSafeInteger(line.output_tokens) ||
        Number(line.output_tokens) < 0)
    ) {
      unreadable += 1;
      continue;
    }
    if (TOKENS.every((key) => count(line, key) === 0)) continue;
    // Shown and kept only as an identifier: a model of any other text (an escape, a line break) reads as unknown.
    const named = line['model'];
    const model = typeof named === 'string' && usageModelId.test(named) ? named : 'unknown';
    const price = Object.hasOwn(pricing.models, model) ? pricing.models[model] : undefined;
    if (!price) {
      unpriced.set(model, (unpriced.get(model) ?? 0) + 1);
      continue;
    }
    const fixed =
      count(line, 'input_tokens') * price.input +
      count(line, 'output_tokens') * price.output +
      count(line, 'cache_read_input_tokens') * price.cache_read;
    const written = count(line, 'cache_creation_input_tokens');
    low += (fixed + written * price.cache_write_5m) / 1e6;
    high += (fixed + written * price.cache_write_1h) / 1e6;
  }
  return { low, high, answers: lines.length, unpriced: Object.fromEntries(unpriced), unreadable };
}

/**
 * The line the operator reads: the cost of this command and of the planning so far, the page and day of the price, that
 * it is no invoice, how the host pays, and what was left unpriced or unread so far.
 */
export function costLine(
  command: PlanningCost,
  planning: PlanningCost,
  pricing: ApiPricing,
  billing: string,
): string {
  const usd = (cost: PlanningCost) =>
    cost.low === cost.high
      ? `${cost.low.toFixed(4)} USD`
      : `${cost.low.toFixed(4)} to ${cost.high.toFixed(4)} USD`;
  const unpriced = Object.entries(planning.unpriced)
    .map(([model, answers]) => `${model} x${answers}`)
    .join(', ');
  return (
    `estimated cost at the public API price (${pricing.source}, read on ${pricing.read_on}), not an invoice, ` +
    `billed as ${billing}: this command ${usd(command)} over ${command.answers} answers; ` +
    `the planning so far ${usd(planning)} over ${planning.answers} answers; ` +
    `unpriced so far: ${unpriced || 'none'}; unreadable lines so far: ${planning.unreadable}`
  );
}
