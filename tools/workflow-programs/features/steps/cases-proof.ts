// The cases on the decisions of rattle/ that a merge would give main (docs/design/journal/430.md): what the gate run
// proved, the main it was judged against, and main now. The resolver reads the first two in the receipt of the gate run,
// and the job merge in the variables of its step.

import { merged } from './changes.js';
import {
  GATE_PREDICATE,
  MAIN_TREE,
  OTHER_TREE,
  type Scenario,
  TREE,
  mainTree,
  pullRequest,
  receiptOf,
} from './fixtures.js';

const THIRD_TREE = '9'.repeat(40);

/** What was proved, on which main, and what main has now; none is a repository without the folder. */
const decisions =
  (proved: string, destination?: string, now?: string) =>
  (s: Scenario): void => {
    s.receipts[GATE_PREDICATE] = [receiptOf(proved, destination ?? null)];
    s.environment['PROVED_TREE'] = proved;
    s.environment['DESTINATION_TREE'] = destination ?? '';
    s.answers[MAIN_TREE] = mainTree(now);
  };
const step =
  (name: string, value: string | undefined) =>
  (s: Scenario): void => {
    s.environment[name] = value;
  };

/** Each case: the base scenario with one change. */
export const PROOF_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  'decisions changed here alone': decisions(OTHER_TREE, TREE, TREE),
  'decisions changed on main alone': decisions(TREE, TREE, OTHER_TREE),
  'decisions changed here and on main': decisions(OTHER_TREE, TREE, THIRD_TREE),
  'the first decisions of the repository': decisions(OTHER_TREE),
  'a merge of the first decisions of the repository': (s) => {
    decisions(OTHER_TREE)(s);
    s.answers['GET /repos/o/r/pulls/7'] = { '(in turn)': [pullRequest(), merged()] };
  },
  'the first decisions here, and others on main since': decisions(OTHER_TREE, undefined, TREE),
  'a tree of main that GitHub cut': (s) => {
    s.answers[MAIN_TREE] = { ...mainTree(TREE), truncated: true };
  },
  'a tree of main without its list': (s) => {
    s.answers[MAIN_TREE] = { ...mainTree(TREE), tree: null };
  },
  'a tree of main refused': (s) => {
    s.answers[MAIN_TREE] = { '(http status)': 500 };
  },
  'a folder of main that has no name': (s) => {
    s.answers[MAIN_TREE] = { tree: ['a word', { path: 'rattle' }], truncated: false };
  },
  'a step without the proved tree': step('PROVED_TREE', undefined),
  'a step without the destination tree': step('DESTINATION_TREE', undefined),
  'a proved tree that the decision left empty': step('PROVED_TREE', ''),
  'a destination tree that is short': step('DESTINATION_TREE', 'abc'),
};
