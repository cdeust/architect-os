// The cases on the environment of a step, the check posted and the merge made.

import { block, merged, withPr } from './changes.js';
import {
  HEAD,
  JOBS_OF,
  MERGED,
  REVIEWS,
  type Scenario,
  pullRequest,
  reviewRun,
  verdictJobs,
} from './fixtures.js';

/** Each case: the base scenario with one change. */
export const DECISION_CASES: Readonly<Record<string, (s: Scenario) => void>> = {
  'an event that is not JSON': (s) => {
    s.event = '(not JSON)';
  },
  'no token': (s) => {
    s.environment['GH_TOKEN'] = '';
  },
  'no token of the App': (s) => {
    s.environment['CHECKS_TOKEN'] = undefined;
  },
  'no output file': (s) => {
    s.environment['GITHUB_OUTPUT'] = undefined;
  },
  'no event file': (s) => {
    s.environment['GITHUB_EVENT_PATH'] = undefined;
  },
  'a failure to post': (s) => {
    s.environment['DECISION'] = 'block';
    block(s);
  },
  'a failure whose read is refused': (s) => {
    s.environment['DECISION'] = 'block';
    s.answers['GET /repos/o/r/pulls/7'] = { '(http status)': 500 };
  },
  'a failure whose review is not named': (s) => {
    s.environment['DECISION'] = 'block';
    s.environment['REVIEW'] = '12';
  },
  'a failure whose step sets no review': (s) => {
    s.environment['DECISION'] = 'block';
    s.environment['REVIEW'] = undefined;
  },
  'a failure of a head with no verdict left': (s) => {
    s.environment['DECISION'] = 'block';
    s.answers[JOBS_OF(12)] = { jobs: [] };
  },
  'a failure under a newer approval': (s) => {
    s.environment['DECISION'] = 'block';
    s.answers[REVIEWS] = { workflow_runs: [reviewRun(12), reviewRun(13)] };
    s.answers[JOBS_OF(13)] = verdictJobs('Verdict approve');
  },
  'a failure under the same review run again and approving': (s) => {
    s.environment['DECISION'] = 'block';
    s.answers[REVIEWS] = { workflow_runs: [reviewRun(12, { run_attempt: 2 })] };
  },
  'a failure judged on a later attempt': (s) => {
    s.environment['DECISION'] = 'block';
    s.environment['REVIEW'] = '12/2';
  },
  'a failure under a newer block': (s) => {
    s.environment['DECISION'] = 'block';
    block(s);
    s.answers[REVIEWS] = { workflow_runs: [reviewRun(12), reviewRun(13)] };
    s.answers[JOBS_OF(13)] = verdictJobs('Verdict block');
  },
  'a success judged on another review': (s) => {
    s.environment['REVIEW'] = '11/1';
  },
  'a success whose review is not named': (s) => {
    s.environment['REVIEW'] = '';
  },
  'a success whose read is refused': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = { '(http status)': 500 };
  },
  'a pull request that is not an object': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = [pullRequest()];
  },
  'a check run answered as a list': (s) => {
    s.answers['POST /repos/o/r/check-runs'] = [];
  },
  'a check run without its app': (s) => {
    s.answers['POST /repos/o/r/check-runs'] = { id: 901, conclusion: 'failure' };
  },
  'a re-run after a merge that was not confirmed': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.answers['GET /repos/o/r/pulls/7'] = merged();
  },
  'a re-run on a pull request still open': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
  },
  'a re-run of a block on a pull request still open': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.environment['DECISION'] = 'block';
  },
  'a re-run of a block after a merge': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.environment['DECISION'] = 'block';
    s.answers['GET /repos/o/r/pulls/7'] = merged();
  },
  'a re-run without a decision': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.environment['DECISION'] = undefined;
  },
  'a re-run after a merge into another branch': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.answers['GET /repos/o/r/pulls/7'] = {
      ...merged(),
      base: { ref: 'other', repo: { full_name: 'o/r' } },
    };
  },
  'a re-run after a merge on a moved head': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.answers['GET /repos/o/r/pulls/7'] = {
      ...merged(),
      head: { sha: '2'.repeat(40), repo: { full_name: 'o/r' } },
    };
  },
  'a re-run after a merge from another repository': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.answers['GET /repos/o/r/pulls/7'] = {
      ...merged(),
      head: { sha: HEAD, repo: { full_name: 'x/r' } },
    };
  },
  'a re-run after a merge into another main': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.answers['GET /repos/o/r/pulls/7'] = {
      ...merged(),
      base: { ref: 'main', repo: { full_name: 'x/r' } },
    };
  },
  'a re-run after a merge whose commit is short': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = '2';
    s.answers['GET /repos/o/r/pulls/7'] = { ...merged(), merge_commit_sha: 'abc' };
  },
  'no run attempt': (s) => {
    s.environment['GITHUB_RUN_ATTEMPT'] = undefined;
  },
  'no run id': (s) => {
    s.environment['GITHUB_RUN_ID'] = undefined;
  },
  'no head': (s) => {
    s.environment['HEAD_SHA'] = undefined;
  },
  'no server': (s) => {
    s.environment['GITHUB_SERVER_URL'] = undefined;
  },
  'a merge already made': (s) => {
    s.environment['DECISION'] = 'already-merged';
    s.environment['TESTED_SHA'] = MERGED;
    s.environment['RUN_TESTS'] = 'false';
  },
  'a merge already made, to test': (s) => {
    s.environment['DECISION'] = 'already-merged';
    s.environment['TESTED_SHA'] = MERGED;
    s.environment['RUN_TESTS'] = 'true';
  },
  'a merge already made, its test unnamed': (s) => {
    s.environment['DECISION'] = 'already-merged';
    s.environment['TESTED_SHA'] = MERGED;
    s.environment['RUN_TESTS'] = 'yes';
  },
  'a merge already made of a short commit': (s) => {
    s.environment['DECISION'] = 'already-merged';
    s.environment['TESTED_SHA'] = 'abc';
  },
  'a decision to block': (s) => {
    s.environment['DECISION'] = 'block';
  },
  'no decision': (s) => {
    s.environment['DECISION'] = undefined;
  },
  'a pull request number that is not one': (s) => {
    s.environment['PR_NUMBER'] = '07';
  },
  'a head that is not a commit': (s) => {
    s.environment['HEAD_SHA'] = 'abc';
  },
  'a merge made meanwhile': (s) => withPr(s, { merged: true }),
  'a merge GitHub did not make': (s) => {
    s.answers['PUT /repos/o/r/pulls/7/merge'] = { merged: false, sha: MERGED };
  },
  'a merge whose commit is short': (s) => {
    s.answers['PUT /repos/o/r/pulls/7/merge'] = { merged: true, sha: 'abc' };
  },
  'a merge the pull request does not confirm': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = {
      '(in turn)': [pullRequest(), { ...merged(), merge_commit_sha: '4'.repeat(40) }],
    };
  },
  'a merge the pull request confirms as not merged': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = {
      // GitHub names a test merge commit while the pull request is open.
      '(in turn)': [pullRequest(), { ...pullRequest(), merged: false, merge_commit_sha: MERGED }],
    };
  },
  'a merge read again as nothing': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = { '(in turn)': [pullRequest(), null] };
  },
  'a merge read again on a moved head': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = {
      '(in turn)': [
        pullRequest(),
        { ...merged(), head: { sha: '2'.repeat(40), repo: { full_name: 'o/r' } } },
      ],
    };
  },
  'a merge read again into another branch': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = {
      '(in turn)': [pullRequest(), { ...merged(), base: { ref: 'other', repo: { full_name: 'o/r' } } }],
    };
  },
  'a merge confirmed': (s) => {
    s.answers['GET /repos/o/r/pulls/7'] = { '(in turn)': [pullRequest(), merged()] };
  },
};
