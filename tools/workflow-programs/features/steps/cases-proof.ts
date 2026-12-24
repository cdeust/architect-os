// The cases on what would decide on main after a merge (docs/design/journal/430.md): what the gate run proved, what main
// has now, and what git makes of the two. The resolver reads the first in the receipt of the gate run, and the job merge
// reads the three in the variables of its step.

import { gateIs, mergedOnceAsked } from './changes.js';
import {
  APPROVALS,
  GATE_LIST,
  GATE_RECEIPT,
  type Json,
  MAIN_REF,
  SURFACE,
  type Scenario,
  askedAgain,
  gateReceipt,
  gateRun,
  notice,
  proofOf,
  surfaceOf,
} from './fixtures.js';

const OTHER = surfaceOf('6'.repeat(40));
const BOTH = surfaceOf('9'.repeat(40));

/**
 * A pull request that merges when nothing holds it: read again after the PUT, it is merged. The run decides with what main
 * has now, unless `run` says with what else it does.
 */
const surfaces =
  (proved: Json, main: Json, after: Json, run: Json = main) =>
  (s: Scenario): void => {
    s.receipts[GATE_RECEIPT] = [gateReceipt({ proof: proofOf(proved) })];
    s.environment['RUN_SURFACE'] = JSON.stringify(run);
    s.environment['MAIN_SURFACE'] = JSON.stringify(main);
    s.environment['MERGED_SURFACE'] = JSON.stringify(after);
    mergedOnceAsked(s);
  };
const step =
  (name: string, value: string | undefined) =>
  (s: Scenario): void => {
    s.environment[name] = value;
  };

/** A new run of the file, given this as the number of the run that woke an earlier one. */
const asked =
  (run: unknown, change: (s: Scenario) => void = () => {}) =>
  (s: Scenario): void => {
    s.event = askedAgain(run);
    change(s);
  };
const RUN_50 = 'GET /repos/o/r/actions/runs/50';

const RUNNING = { status: 'in_progress', conclusion: null };
/** The gate runs of the head as the job reads them, then with one more just before it merges. */
const gatesThen =
  (another: Json) =>
  (s: Scenario): void => {
    s.answers[GATE_LIST] = {
      '(in turn)': [{ workflow_runs: [gateRun()] }, { workflow_runs: [another, gateRun()] }],
    };
    mergedOnceAsked(s);
  };

/** Each case: the base scenario with one change. */
export const PROOF_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  'decisions changed here alone': surfaces(OTHER, SURFACE, OTHER),
  'decisions changed on main alone': surfaces(SURFACE, OTHER, OTHER),
  'decisions changed here and on main': surfaces(OTHER, SURFACE, BOTH),
  'another merge changed what decides, and this one brings none of it': surfaces(
    SURFACE,
    OTHER,
    OTHER,
    SURFACE,
  ),
  'another merge changed what decides, and this one was judged with it': surfaces(BOTH, OTHER, BOTH, SURFACE),
  'another merge changed what decides, and nobody judged the two': surfaces(SURFACE, OTHER, BOTH, SURFACE),
  'another merge changed what decides, on a head that conflicts with it': (s) => {
    surfaces(SURFACE, OTHER, OTHER, SURFACE)(s);
    s.environment['MERGED_SURFACE'] = '';
  },
  'another merge changed what decides, on a head that waits for its approval': (s) => {
    surfaces(SURFACE, OTHER, OTHER, SURFACE)(s);
    s.answers[APPROVALS] = [];
  },
  'a step that does not say what this run decides with': step('RUN_SURFACE', ''),
  'the number of the gate run': asked('50'),
  'the number of the review run': asked('12'),
  'the number of the notice of the approval': asked('70'),
  'a number of one digit': asked('7', (s) => {
    s.answers['GET /repos/o/r/actions/runs/7'] = notice({ id: 7 });
  }),
  'a number of eleven digits': asked('51409451335', (s) => {
    s.answers['GET /repos/o/r/actions/runs/51409451335'] = notice({ id: 51_409_451_335 });
  }),
  'the number of the gate run, on another branch': (s) => {
    s.event = { ...(askedAgain('50') as object), ref: 'refs/heads/topic' };
  },
  'a number that is not a text': asked(50),
  'a number with a zero before it': asked('050'),
  'a number with a word before it': asked('x50'),
  'a number with a word after it': asked('50x'),
  'no number': asked(undefined),
  'inputs that are not an object': (s) => {
    s.event = { repository: { full_name: 'o/r' }, inputs: null };
  },
  'a number that GitHub answers with another': asked('50', (s) => (s.answers[RUN_50] = gateRun({ id: 51 }))),
  'a number that GitHub answers with a list': asked('50', (s) => (s.answers[RUN_50] = [])),
  'the number of a gate run that failed': (s) => {
    gateIs(s, { conclusion: 'failure' });
    s.event = askedAgain('50');
  },
  'the number of a run of another repository': (s) => {
    s.event = { repository: { full_name: 'o/other' }, inputs: { run: '50' } };
  },
  'a head that conflicts with main': step('MERGED_SURFACE', ''),
  'a step that did not make the merge': step('MERGED_SURFACE', undefined),
  'a step that did not read main': step('MAIN_SURFACE', ''),
  'a step that does not name the commit of main': step('MAIN_SHA', ''),
  'a decision that names no gate': step('GATE', ''),
  'a decision that names no review': (s) => {
    delete s.environment['REVIEW'];
  },
  'a main that moved after git made the merge': (s) => {
    mergedOnceAsked(s);
    s.answers[MAIN_REF] = { ref: 'refs/heads/main', object: { type: 'commit', sha: 'd'.repeat(40) } };
  },
  'a gate of the pull request that begins meanwhile': gatesThen(gateRun({ id: 51, ...RUNNING })),
  'a gate of the pull request started again meanwhile': (s) => {
    s.answers[GATE_LIST] = {
      '(in turn)': [
        { workflow_runs: [gateRun()] },
        { workflow_runs: [gateRun({ run_attempt: 2, ...RUNNING })] },
      ],
    };
    mergedOnceAsked(s);
  },
  'a gate of another branch on the commit that begins meanwhile': gatesThen(
    gateRun({ id: 51, head_branch: 'other', ...RUNNING }),
  ),
  'a list of gates without the newest that the resolver was given': step('GATE', '51'),
};
