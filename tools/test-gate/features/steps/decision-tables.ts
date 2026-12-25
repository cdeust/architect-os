import assert from 'node:assert/strict';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { breaksAnswer, joinAnswer, leftOf, lookAnswer, trialAnswer } from '../../src/domain/finding.js';
import { Then } from './repository.js';

type Facts = Readonly<Record<string, boolean>>;
type Decide = (facts: Facts) => unknown;

/** `ask` with the decisions of `program`, as the component that asks it is given them. */
const of =
  <Asked>(program: string, ask: (decide: ReturnType<typeof provedIn>, facts: Asked) => unknown) =>
  (facts: Asked) =>
    ask(provedIn(program), facts);

/** What the code asks of the programs of `rattle/`, by its name: each takes the facts its table names, and no other. */
const decisions: Readonly<Record<string, (facts: never) => unknown>> = {
  breaksAnswer: of('mutant_finding', breaksAnswer),
  joinAnswer: of('mutant_finding', joinAnswer),
  leftOf: of('mutant_finding', leftOf),
  lookAnswer: of('mutant_finding', lookAnswer),
  trialAnswer: of('mutant_finding', trialAnswer),
};

function decisionOf(name: string): Decide {
  assert.ok(name in decisions, 'no decision ' + name);
  return decisions[name] as Decide;
}

/** Every combination of yes and no for `names`. */
const combinations = (names: readonly string[]): Facts[] =>
  names.reduce<Facts[]>(
    (known, name) => known.flatMap((facts) => [true, false].map((value) => ({ ...facts, [name]: value }))),
    [{}],
  );

const CELLS: Readonly<Record<string, readonly boolean[]>> = { yes: [true], no: [false], '-': [true, false] };

/**
 * Hold `decide` against `table` on every combination of its facts: one row matches each. A fact the decision reads and
 * the table does not name fails, and so does one the table names and the decision never reads.
 */
Then('the decision {word} is, for every yes and no:', (name: string, table: { raw(): string[][] }) => {
  const decide = decisionOf(name);
  const [header, ...rows] = table.raw() as [string[], ...string[][]];
  const names = header.slice(0, -1);
  const read = new Set<string>();
  for (const facts of combinations(names)) {
    const matched = rows.filter((row) => names.every((name, at) => CELLS[row[at]!]!.includes(facts[name]!)));
    assert.equal(matched.length, 1, 'one row for each combination');
    const watched = new Proxy(facts, {
      get(target, name) {
        assert.ok(typeof name === 'string' && name in target, 'the table does not name ' + String(name));
        read.add(name);
        return target[name];
      },
    });
    assert.equal(decide(watched), matched[0]!.at(-1), JSON.stringify(facts));
  }
  assert.deepEqual([...read].sort(), [...names].sort());
});

Then(
  /^the decision (\w+), told only that (.+) (?:holds|hold), is (\w+)$/,
  (name: string, told: string, answer: string) => {
    const known = told.split(' and ').map((fact) => [fact, true]);
    const facts = { passes: false, selected: false, ...Object.fromEntries(known) };
    assert.equal(decisionOf(name)(facts), answer);
  },
);
