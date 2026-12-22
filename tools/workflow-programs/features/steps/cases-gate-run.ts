// The cases on the event that wakes the chain and the gate run it names.

import { block, byReview, gateIs, rereadGate, sourceOf } from './changes.js';
import { PULLS_OF_HEAD, type Scenario, bound, gateRun, pullRequest } from './fixtures.js';

/** The pull request once a newer commit is its head: GitHub lists it for its earlier commits too. */
const advanced = () => ({ ...pullRequest(), head: { sha: '2'.repeat(40), repo: { full_name: 'o/r' } } });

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
  'a gate run of main': (s) => {
    sourceOf(s)['head_branch'] = 'main';
  },
  'a gate run that failed': (s) => {
    sourceOf(s)['conclusion'] = 'failure';
  },
  'a gate run of another file': (s) => {
    sourceOf(s)['path'] = '.github/workflows/other.yml';
  },
  'a gate run of a push': (s) => {
    sourceOf(s)['event'] = 'push';
  },
  'a gate run without an attempt': (s) => {
    sourceOf(s)['run_attempt'] = 0;
  },
  'a gate run whose id is text': (s) => {
    sourceOf(s)['id'] = '50';
  },
  'a gate run whose head is short': (s) => {
    sourceOf(s)['head_sha'] = 'abc';
  },
  'a gate run with two pull requests': (s) => {
    sourceOf(s)['pull_requests'] = [bound(7), bound(8)];
  },
  'a gate run whose pull request has no number': (s) => {
    sourceOf(s)['pull_requests'] = [bound(0)];
  },
  'a gate run read again on a newer attempt': (s) => {
    s.answers['GET /repos/o/r/actions/runs/50'] = gateRun({ run_attempt: 2 });
  },
  'a gate run read again of another head': (s) => {
    s.answers['GET /repos/o/r/actions/runs/50'] = gateRun({ head_sha: '2'.repeat(40) });
  },
  'a gate run read again that failed': (s) => rereadGate(s, { conclusion: 'failure' }),
  'a gate run read again running': (s) => rereadGate(s, { status: 'in_progress', conclusion: null }),
  'a gate run read again of a fork': (s) => rereadGate(s, { head_repository: { full_name: 'fork/r' } }),
  'a gate run read again of another file': (s) => rereadGate(s, { path: '.github/workflows/other.yml' }),
  'a gate run read again of another name': (s) => rereadGate(s, { name: 'other' }),
  'a gate run read again of a push': (s) => rereadGate(s, { event: 'push' }),
  'a gate run read again of main': (s) => rereadGate(s, { head_branch: 'main' }),
  'a gate run read again with another id': (s) => rereadGate(s, { id: 51 }),
  'a gate run read again into another branch': (s) => rereadGate(s, { pull_requests: [bound(7, 'step/x')] }),
  'a gate run read again that is not an object': (s) => {
    s.answers['GET /repos/o/r/actions/runs/50'] = [];
  },
  'a block, its gate run read again refused': (s) => {
    block(s);
    rereadGate(s, { conclusion: 'failure' });
  },
  'a gate run of a pull request into another branch': (s) =>
    gateIs(s, { pull_requests: [bound(7, 'step/x')] }),
  'a gate run of two pull requests, one into main': (s) =>
    gateIs(s, { pull_requests: [bound(8, 'step/x'), bound(7)] }),
  'a gate run bound to no pull request, on a head without one': (s) => {
    gateIs(s, { pull_requests: null });
    s.answers[PULLS_OF_HEAD] = [];
  },
  'a review woken on a head of a pull request into another branch': (s) => {
    byReview(s);
    s.answers[PULLS_OF_HEAD] = [{ ...pullRequest(), base: { ref: 'step/x', repo: { full_name: 'o/r' } } }];
    rereadGate(s, { pull_requests: [bound(7, 'step/x')] });
  },
  'a review woken on a head of a fork': (s) => {
    byReview(s);
    s.answers[PULLS_OF_HEAD] = [];
    rereadGate(s, { head_repository: { full_name: 'fork/r' } });
  },
  'a review woken on a head no pull request holds': (s) => {
    byReview(s);
    s.answers[PULLS_OF_HEAD] = [];
  },
  'a review woken on a superseded head': (s) => {
    byReview(s);
    s.answers[PULLS_OF_HEAD] = [advanced()];
  },
  'a gate run bound to no pull request, on a superseded head': (s) => {
    gateIs(s, { pull_requests: null });
    s.answers[PULLS_OF_HEAD] = [advanced()];
  },
  'a superseded head also held by a pull request whose fork is deleted': (s) => {
    byReview(s);
    s.answers[PULLS_OF_HEAD] = [
      { ...advanced(), number: 8, head: { sha: '2'.repeat(40), repo: null } },
      advanced(),
    ];
  },
  'a gate run of a fork deleted since': (s) => {
    sourceOf(s)['head_repository'] = null;
  },
  'a review woken on a commit only pull requests elsewhere hold': (s) => {
    byReview(s);
    s.answers[PULLS_OF_HEAD] = [
      { ...advanced(), head: { sha: '2'.repeat(40), repo: { full_name: 'fork/r' } } },
      { ...advanced(), base: { ref: 'next', repo: { full_name: 'o/r' } } },
      { ...advanced(), base: { ref: 'main', repo: { full_name: 'x/r' } } },
    ];
  },
};
