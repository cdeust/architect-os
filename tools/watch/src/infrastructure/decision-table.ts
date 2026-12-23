// The reader of the tables of `rattle/tables` (journal, §430). The answer is what follows the first line that begins with
// the name of the decision and its cells: the rule that `rattle/decision_table/specs/Lemmas/Reading.antt` proves to give
// back the decision itself, for each of them and each combination.
import { BandsRefusal } from '../domain/bands.js';
import type { Decide } from '../domain/decision.js';
import type { Files } from '../domain/ports.js';

/** The decisions of one program of `rattle/`, from the committed copy of what it prints. */
export function decisionsOf(files: Files, program: string): Decide {
  const path = `rattle/tables/${program}.tsv`;
  const text = files.read(path);
  if (text === undefined) throw new BandsRefusal('DECISIONS_ABSENT', path);
  const lines = text.split('\n');
  const after = (start: string): string | undefined =>
    lines.find((line) => line.startsWith(start))?.slice(start.length);
  return (decision, facts) => {
    // The first line of a decision names its cells, in their order, then the answer.
    const title = Object.keys(facts).concat('answer');
    const cells = Object.values(facts).map((cell) => `${Number(cell)}\t`);
    const answer = after(`${decision}\t${cells.join('')}`);
    if (after(`${decision}\t`) !== title.join('\t') || answer === undefined)
      throw new BandsRefusal('DECISION_UNKNOWN', `${decision}: ${title.join(' ')}`);
    return answer;
  };
}
