// Every case the features of the programs name, from the files that hold them by concern.

import { APPROVAL_RECEIPT_CASES } from './cases-approval-receipt.js';
import { DECISION_CASES } from './cases-decision.js';
import { GATE_RUN_CASES } from './cases-gate-run.js';
import { PROOF_CASES } from './cases-proof.js';
import { PULL_REQUEST_CASES } from './cases-pull-request.js';
import { SHARED_COMMIT_CASES } from './cases-shared-commit.js';
import { type Scenario } from './fixtures.js';

const entries = [
  PULL_REQUEST_CASES,
  GATE_RUN_CASES,
  APPROVAL_RECEIPT_CASES,
  PROOF_CASES,
  DECISION_CASES,
  SHARED_COMMIT_CASES,
].flatMap((cases) => Object.entries(cases));

/** Each case: the base scenario with one change. A name two files give would hide a case, so it is refused. */
export const CASES: Readonly<Record<string, (s: Scenario) => void>> = Object.fromEntries(entries);
if (Object.keys(CASES).length !== entries.length) throw new Error('two cases of the programs have one name');
