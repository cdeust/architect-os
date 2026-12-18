import type { PlanningCost } from './planning-cost.js';

/**
 * The port through which the planning host keeps the cost of each command of one planning (its start and each resume):
 * `add` records the cost of a command and gives the cost of the planning so far, this command included
 * (docs/design/journal/283.md).
 */
export interface CostLedger {
  add(cost: PlanningCost): PlanningCost;
}

/** The sum of two estimates: their figures, their answers, and their unpriced and unreadable lines. */
export function sumCosts(a: PlanningCost, b: PlanningCost): PlanningCost {
  const unpriced = new Map(Object.entries(a.unpriced));
  for (const [model, answers] of Object.entries(b.unpriced))
    unpriced.set(model, (unpriced.get(model) ?? 0) + answers);
  return {
    low: a.low + b.low,
    high: a.high + b.high,
    answers: a.answers + b.answers,
    unpriced: Object.fromEntries(unpriced),
    unreadable: a.unreadable + b.unreadable,
  };
}

export const NO_COST: PlanningCost = { low: 0, high: 0, answers: 0, unpriced: {}, unreadable: 0 };
