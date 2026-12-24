// The decisions in memory: the answer of each question it is given, the facts by their names and in their order, as a table
// has them. It refuses any other question as the reader of a table does (docs/design/journal/430.md).
import type { Decide } from '#workflow-programs/domain/ports.js';
import { unanswered } from '#workflow-programs/domain/refusal.js';

/** The two arguments of a question, and its answer. */
export type Answered = readonly [...Parameters<Decide>, string];

export function memoryDecisions(answers: readonly Answered[]): Decide {
  const asked = (decision: string, facts: Parameters<Decide>[1]): string =>
    JSON.stringify([decision, Object.entries(facts)]);
  const held = new Map(answers.map(([decision, facts, answer]) => [asked(decision, facts), answer]));
  return (decision, facts) => {
    const answer = held.get(asked(decision, facts));
    if (answer === undefined) throw unanswered(decision, facts);
    return answer;
  };
}
