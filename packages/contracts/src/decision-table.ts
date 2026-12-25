// A decision that is proved (journal, §430): what it reads is named by the caller, and every answer is in a table that a
// program of `rattle/` printed. The answer is what follows the first line that begins with the name of the decision and
// its cells: the rule that `rattle/decision_table/specs/Lemmas/Reading.antt` proves to give back the decision itself,
// for each of them and each combination.

/** The yes or no facts a decision reads, each by the name its table gives it, in the order of the table. */
export type Facts = Readonly<Record<string, boolean>>;

/** Takes a decision. One without a table, or facts that are not those it reads, throws a `DecisionRefusal`. */
export type Decide = (decision: string, facts: Facts) => string;

/** A question the table has no answer for: the decision, the facts it was asked with, then `answer`. */
export class DecisionRefusal extends Error {
  constructor(decision: string, title: readonly string[]) {
    super(`DECISION_UNKNOWN: ${decision}: ${title.join(' ')}`);
  }
}

/** The decisions of one program of `rattle/`, from the text it printed (`rattle/tables/<program>.tsv`). */
export function decisionsIn(table: string): Decide {
  const lines = table.split('\n');
  const after = (start: string): string | undefined =>
    lines.find((line) => line.startsWith(start))?.slice(start.length);
  return (decision, facts) => {
    // The first line of a decision names its cells, in their order, then the answer.
    const title = Object.keys(facts).concat('answer');
    const cells = Object.values(facts).map((cell) => `${Number(cell)}\t`);
    const answer = after(`${decision}\t${cells.join('')}`);
    if (after(`${decision}\t`) !== title.join('\t') || answer === undefined)
      throw new DecisionRefusal(decision, title);
    return answer;
  };
}
