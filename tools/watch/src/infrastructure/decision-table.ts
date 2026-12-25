// Where the watch finds the tables of `rattle/tables` (journal, §430). The rule of reading is `decisionsIn` of
// packages/contracts.
import { DecisionRefusal, decisionsIn } from '@architect-os/contracts/decision-table';
import { BandsRefusal } from '../domain/bands.js';
import type { Decide } from '../domain/decision.js';
import type { Files } from '../domain/ports.js';

/**
 * The decisions of one program of `rattle/`, from the committed copy of what it prints. A question that the table has no
 * answer for is a refusal of the watch, by its name. Every command of the watch reads its tables here, so none loses it.
 */
export function decisionsOf(files: Files, program: string): Decide {
  const path = `rattle/tables/${program}.tsv`;
  const text = files.read(path);
  if (text === undefined) throw new BandsRefusal('DECISIONS_ABSENT', path);
  const decide = decisionsIn(text);
  return (decision, facts) => {
    try {
      return decide(decision, facts);
    } catch (error) {
      if (error instanceof DecisionRefusal) throw new BandsRefusal(error.message);
      throw error;
    }
  };
}
