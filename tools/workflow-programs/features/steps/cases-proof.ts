// The cases on what would decide on main after a merge (docs/design/journal/430.md): what the gate run proved, what main
// has now, and what git makes of the two. The resolver reads the first in the receipt of the gate run, and the job merge
// reads the three in the variables of its step.

import { merged } from './changes.js';
import {
  GATE_PREDICATE,
  type Json,
  SURFACE,
  type Scenario,
  gateReceipt,
  proofOf,
  pullRequest,
  surfaceOf,
} from './fixtures.js';

const OTHER = surfaceOf('6'.repeat(40));
const BOTH = surfaceOf('9'.repeat(40));

/** A pull request that merges when nothing holds it: read again after the PUT, it is merged. */
const surfaces =
  (proved: Json, main: Json, after: Json) =>
  (s: Scenario): void => {
    s.receipts[GATE_PREDICATE] = [gateReceipt({ proof: proofOf(proved) })];
    s.environment['PROVED_SURFACE'] = JSON.stringify(proved);
    s.environment['MAIN_SURFACE'] = JSON.stringify(main);
    s.environment['MERGED_SURFACE'] = JSON.stringify(after);
    s.answers['GET /repos/o/r/pulls/7'] = { '(in turn)': [pullRequest(), merged()] };
  };
const step =
  (name: string, value: string | undefined) =>
  (s: Scenario): void => {
    s.environment[name] = value;
  };

/** Each case: the base scenario with one change. */
export const PROOF_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  'decisions changed here alone': surfaces(OTHER, SURFACE, OTHER),
  'decisions changed on main alone': surfaces(SURFACE, OTHER, OTHER),
  'decisions changed here and on main': surfaces(OTHER, SURFACE, BOTH),
  'a head that conflicts with main': step('MERGED_SURFACE', ''),
  'a step that did not make the merge': step('MERGED_SURFACE', undefined),
  'a step that did not read main': step('MAIN_SURFACE', ''),
  'a decision that names nothing proved': step('PROVED_SURFACE', ''),
};
