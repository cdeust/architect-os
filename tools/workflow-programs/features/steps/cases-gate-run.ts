// The cases on the event that wakes the chain and the gate run it names.

import { block, byReview, gateIs, mergedBefore, rereadGate, sourceOf } from './changes.js';
import {
  GATE_JOBS,
  GATE_LIST,
  GATE_RECEIPT,
  RECEIPT_OF_GATE,
  RUN_OF,
  type Scenario,
  gateJob,
  gateReceipt,
  gateRun,
  headOn,
  pullRequest,
} from './fixtures.js';

const NEWER = '2'.repeat(40);
/** The pull request once a newer commit is its head: GitHub lists it for its earlier commits too. */
const advanced = () => ({ ...pullRequest(), head: headOn({ sha: NEWER }) });

/** The gate run once it was started again: what its first attempt came to, then what its second one did. */
const startedAgain = (s: Scenario, second: 'success' | 'failure'): void => {
  gateIs(s, { run_attempt: 2, conclusion: second });
  s.answers[GATE_JOBS] = {
    jobs: [
      gateJob(1, 'gate-linux'),
      gateJob(2, 'gate-macos', { conclusion: second === 'success' ? 'failure' : 'success' }),
      gateJob(3, 'gate-macos', { run_attempt: 2, conclusion: second }),
    ],
  };
  delete s.receipts[GATE_RECEIPT];
  s.receipts[RECEIPT_OF_GATE(50, 2)] = [
    gateReceipt(
      { run_attempt: 2, jobs: { 'gate-linux': 'success', 'gate-macos': second } },
      { runInvocationURI: 'https://github.com/o/r/actions/runs/50/attempts/2' },
    ),
  ];
};

/** Each case: the base scenario with one change. */
export const GATE_RUN_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  'another repository in the event': (s) => {
    s.event = { repository: { full_name: 'x/r' }, workflow_run: gateRun() };
  },
  'an event without its run': (s) => {
    s.event = { repository: { full_name: 'o/r' } };
  },
  'a repository that is not a name': (s) => {
    s.environment['GITHUB_REPOSITORY'] = 'o/r/x';
    s.event = { repository: { full_name: 'o/r/x' }, workflow_run: gateRun() };
  },
  'a gate run of a fork': (s) => {
    sourceOf(s)['head_repository'] = { full_name: 'fork/r' };
  },
  'a gate run of a fork deleted since': (s) => {
    sourceOf(s)['head_repository'] = null;
  },
  'a gate run of another file': (s) => {
    sourceOf(s)['path'] = '.github/workflows/other.yml';
  },
  'a gate run of a push': (s) => {
    sourceOf(s)['event'] = 'push';
  },
  'a gate run whose id is text': (s) => {
    sourceOf(s)['id'] = '50';
  },
  'a gate run whose head is short': (s) => {
    sourceOf(s)['head_sha'] = 'abc';
  },
  'a gate run without its branch': (s) => {
    sourceOf(s)['head_branch'] = null;
  },
  'a gate run of a branch without a name': (s) => {
    sourceOf(s)['head_branch'] = '';
  },
  'a gate run that GitHub does not list yet': (s) => {
    s.answers[GATE_LIST] = { workflow_runs: [] };
  },
  'a gate run of a name that its author chose': (s) => gateIs(s, { name: 'my gate' }),
  'a gate run that failed': (s) => gateIs(s, { conclusion: 'failure' }),
  'a gate run that failed, then passed when it was started again': (s) => startedAgain(s, 'success'),
  'a gate run that passed, then failed when it was started again': (s) => startedAgain(s, 'failure'),
  // The list, the event and the jobs are those of the attempt before: the run itself, read last, says that it runs.
  'a gate run started again between its jobs and its state': (s) => {
    const again = gateRun({ run_attempt: 2, status: 'in_progress', conclusion: null });
    s.answers[RUN_OF(50)] = { '(until)': [GATE_JOBS, gateRun(), again] };
  },
  'a gate run read again of another head': (s) => rereadGate(s, { head_sha: NEWER }),
  'a gate run read again of a fork': (s) => rereadGate(s, { head_repository: { full_name: 'fork/r' } }),
  'a gate run read again of another file': (s) => rereadGate(s, { path: '.github/workflows/other.yml' }),
  'a gate run read again of a push': (s) => rereadGate(s, { event: 'push' }),
  'a gate run read again of another branch': (s) => rereadGate(s, { head_branch: 'other' }),
  'a gate run read again with another id': (s) => rereadGate(s, { id: 51 }),
  'a gate run read again that is not an object': (s) => {
    s.answers['GET /repos/o/r/actions/runs/50'] = [];
  },
  'a gate list whose run has no number': (s) => {
    s.answers[GATE_LIST] = { workflow_runs: [gateRun({ id: '51' })] };
  },
  'a block woken by a gate run that failed': (s) => {
    block(s);
    gateIs(s, { conclusion: 'failure' });
  },
  'a review woken on a head no pull request holds': (s) => {
    byReview(s);
    s.pulls = [];
  },
  'a review woken on a superseded head': (s) => {
    byReview(s);
    s.pulls = [advanced()];
  },
  'a gate run on a superseded head': (s) => {
    s.pulls = [advanced()];
  },
  'a run before this one on a superseded head': (s) => {
    mergedBefore(s);
    s.pulls = [advanced()];
  },
  'a superseded head also held by a pull request whose fork is deleted': (s) => {
    byReview(s);
    s.pulls = [{ ...advanced(), number: 8, head: headOn({ sha: NEWER, repo: null }) }, advanced()];
  },
  'a review woken on a commit only pull requests elsewhere hold': (s) => {
    byReview(s);
    s.pulls = [
      { ...pullRequest(), number: 9, head: headOn({ repo: { full_name: 'fork/r' } }) },
      { ...pullRequest(), number: 10, base: { ref: 'next', repo: { full_name: 'o/r' } } },
      { ...pullRequest(), number: 11, base: { ref: 'main', repo: { full_name: 'x/r' } } },
    ];
  },
};
