import { parsePlanningCost } from '@architect-os/contracts';
import { acceptedCost, NO_COST, sumCosts, type CostLedger } from '../domain/cost-ledger.js';

/** What the ledger needs of a journal: a line appended whole under its lock, and its bytes read under the same lock. */
export interface CostJournal {
  appendLine(line: string): void;
  read(): Buffer;
}

/**
 * The ledger over a journal in the private folder of the planning session (`cost.jsonl`): one line per command, the
 * total read back from every line. A line that is not a cost refuses the total (`PLAN_COST_UNAVAILABLE`), never a
 * total that leaves it out.
 */
export function journalCostLedger(journal: CostJournal): CostLedger {
  return {
    add(cost) {
      journal.appendLine(JSON.stringify(acceptedCost(cost)));
      const lines = journal.read().toString('utf8').split('\n').slice(0, -1);
      try {
        return lines.map((line) => parsePlanningCost(JSON.parse(line))).reduce(sumCosts, NO_COST);
      } catch {
        throw Error('PLAN_COST_UNAVAILABLE');
      }
    },
  };
}
