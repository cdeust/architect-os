import assert from 'node:assert/strict';
import { afterRefusal } from '../../packages/sandbox/src/refusal-items.js';
import { incidentOf } from '../../packages/sandbox/src/session-incident.js';
import { pauseOf, stillServes, takesUp } from '../../packages/sandbox/src/paused-pass.js';
import { asksTrial, holdsLauncher } from '../../tools/deliver/src/domain/trial.js';
import {
  afterRegistry,
  answerRefusals,
  beforeRegistry,
  registryAnswer,
  sourceRefusals,
} from '../../tools/evidence/src/domain/decide.js';
import { joinAnswer, leftOf, lookAnswer, trialAnswer } from '../../tools/test-gate/src/domain/finding.js';
import { afterSearch } from '../../tools/workflow-programs/src/domain/review.js';
import { Then } from './helpers.js';

type Facts = Readonly<Record<string, boolean>>;
type Decide = (facts: Facts) => unknown;

/** The decisions of TypeScript, by their name: each takes the facts its table names, and no other. */
const decisions: Readonly<Record<string, (facts: never) => unknown>> = {
  afterRefusal,
  afterRegistry,
  afterSearch,
  answerRefusals,
  asksTrial,
  beforeRegistry,
  holdsLauncher,
  incidentOf,
  joinAnswer,
  leftOf,
  lookAnswer,
  pauseOf,
  registryAnswer,
  sourceRefusals,
  stillServes,
  takesUp,
  trialAnswer,
};

/** The one of `name`; the ones of the scripts are read from their files, which are JavaScript. */
async function decisionOf(name: string): Promise<Decide> {
  if (name in decisions) return decisions[name] as Decide;
  const file = { afterPass: 'run-hosted-build', takeUpOf: 'stage-resume' }[name];
  assert.ok(file, 'no decision ' + name);
  return ((await import(new URL('../../scripts/' + file + '.mjs', import.meta.url).href)) as never)[name];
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

Then('the decision {word} is, for every yes and no:', async (name: string, table: { raw(): string[][] }) => {
  holds(await decisionOf(name), table.raw(), (answers) => {
    assert.equal(answers.length, 1, 'one row for each combination');
    const [answer] = answers as [string];
    return answer in ANSWERS ? ANSWERS[answer] : answer;
  });
});

Then('the codes of {word} are, for every yes and no:', async (name: string, table: { raw(): string[][] }) => {
  holds(await decisionOf(name), table.raw(), (answers) => answers);
});
