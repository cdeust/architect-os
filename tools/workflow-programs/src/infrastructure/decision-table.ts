// The reader of a table of `rattle/tables` (docs/design/journal/430.md). The answer is what follows the first line that
// begins with the name of the decision and its cells: the rule that `rattle/decision_table/specs/Lemmas/Reading.antt`
// proves to give back the decision itself. `.github/claude/decisions.py` reads by the same rule.
import type { Decide } from '#workflow-programs/domain/ports.js';
import { ShapeError } from '#workflow-programs/domain/refusal.js';

/** The decisions of one program, from the text of its table, read when one is taken. */
export function decisionsOf(table: () => string): Decide {
  return (decision, facts) => {
    const lines = table().split('\n');
    const after = (cells: readonly string[]): string | undefined => {
      const start = [decision, ...cells, ''].join('\t');
      return lines.find((line) => line.startsWith(start))?.slice(start.length);
    };
    // The first line of a decision names its facts, in their order, then the answer.
    const title = [...Object.keys(facts), 'answer'];
    const answer = after(Object.values(facts).map((fact) => String(Number(fact))));
    if (after([]) !== title.join('\t') || answer === undefined)
      throw new ShapeError(`no table answers ${decision}: ${title.join(' ')}`);
    return answer;
  };
}
