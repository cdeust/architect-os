import assert from 'node:assert/strict';
import {
  afterPass,
  afterRefusal,
  incidentOf,
  pauseOf,
  provedIn,
  stillServes,
  takesUp,
  takeUpOf,
} from '../../packages/sandbox/src/proved-decisions.js';
import { asksTrial, holdsLauncher } from '../../tools/deliver/src/domain/trial.js';
import {
  afterRegistry,
  answerRefusals,
  beforeRegistry,
  registryAnswer,
  sourceRefusals,
} from '../../tools/evidence/src/domain/decide.js';
import { joinAnswer, leftOf, lookAnswer, trialAnswer } from '../../tools/test-gate/src/domain/finding.js';
import { Then } from './helpers.js';

type Facts = Readonly<Record<string, boolean>>;
type Decide = (facts: Facts) => unknown;

/** `ask` with the decisions of `program`, as the component that asks it is given them. */
const of =
  <Asked>(program: string, ask: (decide: ReturnType<typeof provedIn>, facts: Asked) => unknown) =>
  (facts: Asked) =>
    ask(provedIn(program), facts);

/** What the code asks of the programs of `rattle/`, by its name: each takes the facts its table names, and no other. */
const decisions: Readonly<Record<string, (facts: never) => unknown>> = {
  afterPass,
  afterRefusal,
  afterRegistry: of('evidence_desk', afterRegistry),
  answerRefusals: of('evidence_desk', answerRefusals),
  asksTrial: of('delivery', asksTrial),
  beforeRegistry: of('evidence_desk', beforeRegistry),
  holdsLauncher: of('delivery', holdsLauncher),
  incidentOf,
  joinAnswer: of('mutant_finding', joinAnswer),
  leftOf: of('mutant_finding', leftOf),
  lookAnswer: of('mutant_finding', lookAnswer),
  pauseOf,
  registryAnswer: of('evidence_desk', registryAnswer),
  sourceRefusals: of('evidence_desk', sourceRefusals),
  stillServes,
  takesUp,
  takeUpOf,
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
 * Hold `decide` against `table` on every combination of its facts: `expected` reads the rows that match one. A fact the
 * decision reads and the table does not name fails, and so does one the table names and the decision never reads.
 */
function holds(decide: Decide, table: string[][], expected: (answers: readonly string[]) => unknown): void {
  const [header, ...rows] = table as [string[], ...string[][]];
  const names = header.slice(0, -1);
  const read = new Set<string>();
  for (const facts of combinations(names)) {
    const matched = rows.filter((row) => names.every((name, at) => CELLS[row[at]!]!.includes(facts[name]!)));
    const watched = new Proxy(facts, {
      get(target, name) {
        assert.ok(typeof name === 'string' && name in target, 'the table does not name ' + String(name));
        read.add(name);
        return target[name];
      },
    });
    assert.deepEqual(decide(watched), expected(matched.map((row) => row.at(-1)!)), JSON.stringify(facts));
  }
  assert.deepEqual([...read].sort(), [...names].sort());
}

const ANSWERS: Readonly<Record<string, unknown>> = { yes: true, no: false, nothing: undefined };

Then('the decision {word} is, for every yes and no:', (name: string, table: { raw(): string[][] }) => {
  holds(decisionOf(name), table.raw(), (answers) => {
    assert.equal(answers.length, 1, 'one row for each combination');
    const [answer] = answers as [string];
    return answer in ANSWERS ? ANSWERS[answer] : answer;
  });
});

Then('the codes of {word} are, for every yes and no:', (name: string, table: { raw(): string[][] }) => {
  holds(decisionOf(name), table.raw(), (answers) => answers);
});

Then(
  /^the decision (\w+), told only that (.+) (?:holds|hold), is (\w+)$/,
  (name: string, told: string, answer: string) => {
    const known = told === 'nothing' ? [] : told.split(' and ');
    const facts = { passes: false, failed: false, ...Object.fromEntries(known.map((fact) => [fact, true])) };
    assert.equal(decisionOf(name)(facts), answer in ANSWERS ? ANSWERS[answer] : answer);
  },
);
