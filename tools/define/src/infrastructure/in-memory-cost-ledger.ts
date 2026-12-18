import type { PlanningCost } from '../domain/planning-cost.js';
import { acceptedCost, NO_COST, sumCosts, type CostLedger } from '../domain/cost-ledger.js';

/** The in-memory ledger: the costs added, in order. */
export function recordedCosts(): CostLedger & { readonly costs: PlanningCost[] } {
  const costs: PlanningCost[] = [];
  return {
    costs,
    add(cost) {
      costs.push(acceptedCost(cost));
      return costs.reduce(sumCosts, NO_COST);
    },
  };
}
