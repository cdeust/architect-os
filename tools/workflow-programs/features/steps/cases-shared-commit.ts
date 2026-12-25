// The cases on a commit that several gate runs judged, for one pull request or for several (docs/design/journal/445.md):
// one closed and opened again, another branch on the commit, one branch into two bases, and several open ones into main.
// The fake GitHub lists all of it (`gitHub`), as GitHub does: the choice is that of the programs.

import {
  block,
  byApproval,
  byReview,
  gateIs,
  merged,
  mergedBefore,
  mergedOnceAsked,
  refused,
} from './changes.js';
import {
  GATE_LIST,
  type Json,
  JOBS_OF_GATE,
  MERGED,
  OTHER_MERGED,
  PUSH_RUNS,
  REVIEW_PREDICATE,
  type Scenario,
  askedAgain,
  decision,
  filedReviews,
  gateReceipt,
  gateRun,
  headOn,
  notice,
  page,
  proofOf,
  pullRequest,
  reviewReceipt,
  reviewRun,
  surfaceOf,
  withGate,
} from './fixtures.js';

const RUNNING = { status: 'in_progress', conclusion: null };
const FAILED = { conclusion: 'failure' };
/** Another commit of main, the merge of another pull request. */

/** The run of the push entry of the gate that a run before this one asked for on the commit MERGED. */
const TESTED_ON_MAIN: Json = {
  workflow_runs: [
    {
      event: 'workflow_dispatch',
      display_title: `gate of ${MERGED}`,
      head_sha: MERGED,
      path: '.github/workflows/gate-push.yml',
      head_branch: 'main',
      status: 'queued',
      conclusion: null,
    },
  ],
};

/** The pull request #8, of the branch `other` on the same commit, with its gate run 60. */
const second = (more: Json = {}): Json => ({
  ...pullRequest(),
  number: 8,
  head: headOn({ ref: 'other' }),
  ...more,
});
const gateOfSecond = (s: Scenario, run: Json = {}): void =>
  withGate(s, { id: 60, head_branch: 'other', ...run }, { pull_request: 8 });
const PUT_8 = 'PUT /repos/o/r/pulls/8/merge';
const both = (s: Scenario, first: Json = {}, other: Json = {}): void => {
  s.pulls = [{ ...pullRequest(), ...first }, second(other)];
  gateOfSecond(s);
  s.answers[PUT_8] = { merged: true, sha: OTHER_MERGED };
  // What the job merge has of the two, from the resolver.
  s.environment['PR_NUMBERS'] = '7 8';
  s.environment['GATE'] = '60';
};
/** The first merged by a run before this one, the second open, with its gate or not. */
const besideOpen = (s: Scenario): void => {
  mergedBefore(s);
  s.pulls = [merged(), second()];
  s.answers[PUT_8] = { merged: true, sha: OTHER_MERGED };
};
/** Both open, the first one held or not, and the second one merged once it is asked for. */
const bothToMerge = (s: Scenario, first: Json = {}, other: Json = {}): void => {
  both(s, first, other);
  mergedOnceAsked(s, second(other));
  s.answers[PUT_8] = { merged: true, sha: MERGED };
};
const PUT_7 = 'PUT /repos/o/r/pulls/7/merge';
const APPROVALS_OF_8 = page('/pulls/8/reviews');

/** The event of the completion of a gate run. */
const wokenBy = (s: Scenario, run: Json): void => {
  s.event = { repository: { full_name: 'o/r' }, workflow_run: gateRun(run) };
};

/** A branch whose name has what an address gives a meaning to, and what it has for the two names in it. */
const NAMED = 'fix/a&b#c+d%e?';

/** Each case: the base scenario with one change. */
export const SHARED_COMMIT_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  // The same pull request, closed and opened again: gate.yml runs again on the same head.
  'opened again, its newer gate failed': (s) => withGate(s, { id: 51, ...FAILED }, {}),
  'opened again, its newer gate cancelled': (s) => withGate(s, { id: 51, conclusion: 'cancelled' }),
  'opened again, its newer gate running': (s) => withGate(s, { id: 51, ...RUNNING }),
  'opened again, its newer gate green': (s) => withGate(s, { id: 51 }, {}),
  'opened again, its newer gate green without a receipt': (s) => withGate(s, { id: 51 }),
  'opened again, its newer gate green after one that failed': (s) => {
    gateIs(s, FAILED);
    withGate(s, { id: 51 }, {});
  },
  'opened again, woken by its newer gate that failed': (s) => {
    withGate(s, { id: 51, ...FAILED }, {});
    wokenBy(s, { id: 51, ...FAILED });
  },

  // Another branch on the commit.
  'a newer gate of another branch on the commit, that failed': (s) =>
    withGate(s, { id: 60, head_branch: 'other', ...FAILED }, { pull_request: 8 }),
  'a newer gate of another branch on the commit, that runs': (s) =>
    withGate(s, { id: 60, head_branch: 'other', ...RUNNING }),
  'no gate but that of another branch on the commit': (s) => {
    s.gates = [];
    gateOfSecond(s);
    wokenBy(s, { id: 60, head_branch: 'other' });
  },
  'no gate but those of another file, another event, a fork and another commit': (s) => {
    const elsewhere = [
      { id: 61, path: '.github/workflows/other.yml' },
      { id: 62, event: 'push' },
      { id: 63, head_repository: { full_name: 'fork/r' } },
      { id: 64, head_sha: '2'.repeat(40) },
    ];
    s.answers[GATE_LIST] = { workflow_runs: elsewhere.map((run) => gateRun(run)) };
    s.event = { repository: { full_name: 'o/r' }, workflow_run: { id: 12, event: 'workflow_run' } };
  },
  'a hundred newer gates of another branch on the commit': (s) => {
    for (let id = 101; id <= 200; id += 1) withGate(s, { id, head_branch: 'other' });
  },

  'a pull request whose number has three digits': (s) => {
    s.pulls = [{ ...pullRequest(), number: 390 }];
    s.gates = [];
    withGate(s, { id: 50 }, { pull_request: 390 });
  },

  // The same branch into another base: its receipt says which pull request it judged.
  'a newer gate of the same branch into step/x, green': (s) =>
    withGate(s, { id: 61 }, { pull_request: 9, base_ref: 'step/x' }),
  'a newer gate of the same branch into step/x, that failed': (s) =>
    withGate(s, { id: 61, ...FAILED }, { pull_request: 9, base_ref: 'step/x' }),
  'a newer gate of the same branch into step/x, that runs': (s) => withGate(s, { id: 61, ...RUNNING }),
  'the end of the gate of the same branch into step/x, that failed': (s) => {
    withGate(s, { id: 61, ...FAILED }, { pull_request: 9, base_ref: 'step/x' });
    wokenBy(s, { id: 61, ...FAILED });
  },
  'no gate but that of the same branch into step/x': (s) => {
    s.gates = [];
    withGate(s, { id: 61 }, { pull_request: 9, base_ref: 'step/x' });
    wokenBy(s, { id: 61 });
  },

  // Two open pull requests into main on the commit.
  'two open pull requests': (s) => both(s),
  'two open pull requests, woken by the gate of the second': (s) => {
    both(s);
    wokenBy(s, { id: 60, head_branch: 'other' });
  },
  'two open pull requests, the review names the branch of the second': (s) => {
    both(s);
    Object.assign(
      s.answers,
      filedReviews(reviewRun(12, { display_title: `PR Review other ${'1'.repeat(40)}` })),
    );
    s.receipts[REVIEW_PREDICATE] = [reviewReceipt({ pull_request: 8 })];
  },
  'two open pull requests, woken by the review of the second': (s) => {
    both(s);
    byReview(s);
    Object.assign(
      s.answers,
      filedReviews(reviewRun(12, { display_title: `PR Review other ${'1'.repeat(40)}` })),
    );
  },
  'two open pull requests, woken by the approval of the second': (s) => {
    both(s);
    byApproval(s);
    s.answers['GET /repos/o/r/actions/runs/70'] = notice({ head_branch: 'other' });
  },
  'two open pull requests, the review names a branch that is neither': (s) => {
    both(s);
    Object.assign(
      s.answers,
      filedReviews(reviewRun(12, { display_title: `PR Review gone ${'1'.repeat(40)}` })),
    );
  },
  'two open pull requests on a blocked commit': (s) => {
    both(s);
    block(s);
  },
  'two open pull requests, the gate of the first failed': (s) => {
    gateIs(s, FAILED);
    both(s);
  },
  'two open pull requests, the first a draft': (s) => both(s, { draft: true }),
  'two open pull requests, the first held by a person': (s) => both(s, { labels: [{ name: 'hold' }] }),
  'two open pull requests, the reviews of the first not answered': (s) => {
    both(s);
    s.answers[page('/pulls/7/reviews')] = { '(http status)': 502 };
  },
  'two open pull requests, the gate of the first not answered': (s) => {
    both(s);
    s.answers[JOBS_OF_GATE(50)] = { '(http status)': 502 };
  },
  'two open pull requests, neither approved': (s) => {
    both(s);
    s.answers[page('/pulls/7/reviews')] = [];
    s.answers[APPROVALS_OF_8] = [decision({ state: 'CHANGES_REQUESTED' })];
  },
  'two open pull requests, neither with its gate': (s) => {
    gateIs(s, FAILED);
    both(s);
    s.gates = [gateRun(FAILED), gateRun({ id: 60, head_branch: 'other', ...RUNNING })];
  },
  'two open pull requests, one without a receipt and one whose gate runs': (s) => {
    both(s);
    s.receipts = {};
    s.gates = [gateRun(), gateRun({ id: 60, head_branch: 'other', ...RUNNING })];
  },
  'two open pull requests, one whose gate runs and one not answered': (s) => {
    gateIs(s, RUNNING);
    both(s);
    s.answers[JOBS_OF_GATE(60)] = { '(http status)': 502 };
  },
  'two open pull requests under a newer review': (s) => {
    both(s);
    Object.assign(s.answers, filedReviews(reviewRun(12), reviewRun(13, RUNNING)));
    s.answers[page('/actions/runs/13/jobs')] = { jobs: [] };
  },

  // What a run before this one merged, whichever pull request of the commit it was.
  'a merge of a run before this one, of another branch than the one that woke it': (s) => {
    s.event = askedAgain('50');
    s.pulls = [second({ ...merged(second()) })];
  },
  'two merges of runs before this one, one already tested': (s) => {
    s.event = askedAgain('50');
    s.pulls = [merged(), { ...merged(second()), merge_commit_sha: OTHER_MERGED }];
    s.answers[PUSH_RUNS] = TESTED_ON_MAIN;
    s.answers[page(`/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${OTHER_MERGED}`)] = {
      workflow_runs: [],
    };
  },
  'two merges of runs before this one, neither tested': (s) => {
    s.event = askedAgain('50');
    s.pulls = [merged(), { ...merged(second()), merge_commit_sha: OTHER_MERGED }];
    for (const sha of [MERGED, OTHER_MERGED])
      s.answers[page(`/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${sha}`)] = {
        workflow_runs: [],
      };
  },
  'a merge of a run before this one, beside an open pull request': (s) => {
    besideOpen(s);
    gateOfSecond(s);
  },
  'a merge of a run before this one, already tested on main, beside an open pull request': (s) => {
    besideOpen(s);
    gateOfSecond(s);
    s.answers[PUSH_RUNS] = TESTED_ON_MAIN;
  },
  'a merge of a run before this one, beside an open pull request whose gate runs': (s) => {
    besideOpen(s);
    s.gates.push(gateRun({ id: 60, head_branch: 'other', ...RUNNING }));
  },
  'a merge of a run before this one, beside an open pull request not answered': (s) => {
    besideOpen(s);
    gateOfSecond(s);
    s.answers[JOBS_OF_GATE(60)] = { '(http status)': 502 };
  },

  'a branch whose name means something in an address': (s) => {
    s.pulls = [{ ...pullRequest(), head: headOn({ ref: NAMED }) }];
    gateIs(s, { head_branch: NAMED });
  },

  // The job merge, on the two that the resolver handed it.
  'the first of two is merged': (s) => {
    both(s);
    mergedOnceAsked(s);
  },
  'the first of two is a draft': (s) => bothToMerge(s, { draft: true }),
  'the first of two is held by a person': (s) => bothToMerge(s, { labels: [{ name: 'hold' }] }),
  'the first of two moved on': (s) => bothToMerge(s, { head: headOn({ sha: '2'.repeat(40) }) }),
  'the first of two has a newer gate that runs': (s) => {
    bothToMerge(s);
    s.gates.push(gateRun({ id: 65, ...RUNNING }));
  },
  'GitHub refuses the first of two': (s) => {
    bothToMerge(s);
    s.answers[PUT_7] = { '(http status)': 405 };
  },
  'GitHub does not answer for the first of two': (s) => {
    bothToMerge(s);
    s.answers[PUT_7] = { '(http status)': 502 };
  },
  'GitHub refuses the first of two for now': (s) => {
    bothToMerge(s);
    s.answers[PUT_7] = { '(http status)': 405, '(for now)': true };
  },
  'the first of two is not read': (s) => {
    bothToMerge(s);
    s.answers['GET /repos/o/r/pulls/7'] = { '(http status)': 502 };
  },
  'the first of two is not read, and somebody merges the second meanwhile': (s) => {
    both(s, {}, merged(second()));
    s.answers['GET /repos/o/r/pulls/7'] = { '(http status)': 502 };
  },
  'the first of three is not read, the second waits, and somebody merges the third': (s) => {
    both(s, {}, { draft: true });
    s.answers['GET /repos/o/r/pulls/7'] = { '(http status)': 502 };
    s.pulls.push({ ...merged(second()), number: 9 });
    s.environment['PR_NUMBERS'] = '7 8 9';
  },
  // What comes before the job merge of a run that had the two.
  'an answer about #7 that is lost': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = { '(http status)': 502 };
  },
  'an answer about #7 that is lost, and #8 that somebody merged': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = { '(http status)': 502 };
    s.answers['GET /repos/o/r/pulls/8'] = { ...merged(second()), merge_commit_sha: OTHER_MERGED };
  },
  'the first of two is merged meanwhile': (s) => bothToMerge(s, merged()),
  'the second of two is merged meanwhile': (s) => both(s, { draft: true }, merged(second())),
  'both of two are held': (s) => both(s, { draft: true }, { labels: [{ name: 'hold' }] }),
  'both of two wait': (s) => {
    both(s, { draft: true });
    s.answers[APPROVALS_OF_8] = [];
  },
  'GitHub refuses the first of two, and the second waits': (s) => {
    both(s, {}, { draft: true });
    s.answers[PUT_7] = { '(http status)': 405 };
  },
  'the first of two was proved with other decisions than main has': (s) => {
    bothToMerge(s);
    s.receipts = Object.fromEntries(
      Object.entries(s.receipts).map(([key, value]) => [
        key,
        key.includes('"run_id":50') ? [gateReceipt({ proof: proofOf(surfaceOf('9'.repeat(40))) })] : value,
      ]),
    );
    s.environment['MAIN_SURFACE'] = JSON.stringify(surfaceOf('6'.repeat(40)));
    s.environment['RUN_SURFACE'] = s.environment['MAIN_SURFACE'];
  },
  'the reviews of the first of two are refused': (s) => {
    bothToMerge(s);
    s.answers[page('/pulls/7/reviews')] = refused;
  },
};
