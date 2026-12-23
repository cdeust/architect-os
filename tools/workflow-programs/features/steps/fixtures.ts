// What GitHub and the verifier answer in the scenarios of the programs: one pull request (#7 of o/r, head HEAD), one
// review run (12) that approves it, one gate run (50) of that head with its two jobs and its receipt, and the approval of
// that head by the owner, `o`. Each case of a feature is the base answer with one change, named in its Examples (cases.ts). The
// words are written here as GitHub writes them, never imported from the tool: a scenario that read them from src would
// judge a mutant with its own words. The decisions alone are read from the committed table, which rattle/prove.sh holds
// against its proved program.

import { readFileSync } from 'node:fs';
import { decisionsOf } from '../../src/infrastructure/decision-table.js';
import type { Decide } from '../../src/domain/ports.js';

const TABLE = new URL('../../../../rattle/tables/gate_admission.tsv', import.meta.url);
export const decide: Decide = decisionsOf(() => readFileSync(TABLE, 'utf8'));

export const HEAD = '1'.repeat(40);
export const MERGED = '3'.repeat(40);
/** The merge commit of the pull request that gate run 50 judged, and proved. */
const TESTED = '4'.repeat(40);
/** The folder rattle/ of main, as git names it, which the base pull request leaves as it is; and another. */
export const TREE = '5'.repeat(40);
export const OTHER_TREE = '6'.repeat(40);
const CREATED = '2026-12-01T09:00:00Z';
export const GATE_PREDICATE = 'https://github.com/cdeust/architect-os/gate-receipt/v2';
export const REVIEW_PREDICATE = 'https://github.com/cdeust/architect-os/review-verdict/v1';

/** The key of the first page of a list, as the programs read it. */
export const page = (path: string, number = 1): string =>
  `GET /repos/o/r${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${number}`;

const REVIEW_SEARCH = '/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=';
export const REVIEW_LIST = `${REVIEW_SEARCH}%3E%3D${CREATED}`;
/** The review runs from the creation of the pull request to `until`, as a second search asks for them. */
export const reviewsUntil = (until: string): string => `${REVIEW_SEARCH}${CREATED}..${until}`;
export const REVIEWS = page(REVIEW_LIST);
export const JOBS_OF = (id: number): string => page(`/actions/runs/${id}/jobs`);
export const GATE_LIST = page(
  `/actions/workflows/gate.yml/runs?head_sha=${HEAD}&event=pull_request&status=success`,
);
export const GATE_JOBS = page('/actions/runs/50/jobs?filter=all');
/** The reviews people gave the pull request, the owner's approval among them. */
export const APPROVALS = page('/pulls/7/reviews');
export const PULLS_OF_HEAD = page(`/commits/${HEAD}/pulls`);
export const PUSH_RUNS = page(`/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${MERGED}`);

export type Json = Record<string, unknown>;

export const pullRequest = (): Json => ({
  number: 7,
  state: 'open',
  draft: false,
  title: 'a change',
  labels: [],
  user: { login: 'aos-livraison-cdeust[bot]', type: 'Bot' },
  created_at: CREATED,
  head: { sha: HEAD, repo: { full_name: 'o/r' } },
  base: { ref: 'main', repo: { full_name: 'o/r' } },
});

export const reviewRun = (id: number, more: Json = {}): Json => ({
  id,
  run_attempt: 1,
  path: '.github/workflows/claude-review.yml',
  event: 'workflow_run',
  head_branch: 'main',
  display_title: `PR Review feature ${HEAD}`,
  status: 'completed',
  conclusion: 'success',
  head_repository: { full_name: 'o/r' },
  ...more,
});

export const verdictJobs = (step: string, conclusion = 'success'): Json => ({
  jobs: [{ name: 'Claude review verdict', steps: [{ name: step, conclusion }] }],
});

/** A pull request GitHub binds a run to. */
export const bound = (number: number, ref = 'main'): Json => ({ number, base: { ref } });

/** A review a person gave the pull request, the owner's approval of the head unless told otherwise. */
export const decision = (more: Json = {}): Json => ({
  user: { login: 'o', type: 'User' },
  state: 'APPROVED',
  commit_id: HEAD,
  ...more,
});

/** The run of owner-approval.yml an approval of the head started. */
export const notice = (more: Json = {}): Json => ({
  id: 70,
  run_attempt: 1,
  path: '.github/workflows/owner-approval.yml',
  event: 'pull_request_review',
  status: 'completed',
  conclusion: 'success',
  head_sha: HEAD,
  head_repository: { full_name: 'o/r' },
  ...more,
});

export const gateRun = (more: Json = {}): Json => ({
  id: 50,
  run_attempt: 1,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  head_repository: { full_name: 'o/r' },
  path: '.github/workflows/gate.yml',
  name: 'gate',
  head_branch: 'feature',
  head_sha: HEAD,
  pull_requests: [bound(7)],
  ...more,
});

export const gateJob = (id: number, name: string, more: Json = {}): Json => ({
  id,
  name,
  run_attempt: 1,
  run_id: 50,
  head_sha: HEAD,
  status: 'completed',
  conclusion: 'success',
  ...more,
});

export const gateReceipt = (predicate: Json = {}, certificate: Json = {}, statement: Json = {}): Json => ({
  verificationResult: {
    statement: {
      predicateType: GATE_PREDICATE,
      predicate: {
        repository: 'o/r',
        event: 'pull_request',
        base_ref: 'main',
        head_sha: HEAD,
        run_id: 50,
        run_attempt: 1,
        jobs: { 'gate-linux': 'success', 'gate-macos': 'success' },
        tested_sha: TESTED,
        proof: { commit: TESTED, run_id: 50, tree: TREE, destination_tree: TREE },
        ...predicate,
      },
      ...statement,
    },
    signature: {
      certificate: {
        subjectAlternativeName: 'https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main',
        runInvocationURI: 'https://github.com/o/r/actions/runs/50/attempts/1',
        ...certificate,
      },
    },
  },
});

export const reviewReceipt = (predicate: Json = {}, certificate: Json = {}, statement: Json = {}): Json => ({
  verificationResult: {
    statement: {
      predicateType: REVIEW_PREDICATE,
      predicate: {
        codex: 2,
        head_sha: HEAD,
        pull_request: 7,
        repository: 'o/r',
        run_attempt: 1,
        run_id: 12,
        severity: { blocker: 0, note: 1 },
        verdict: 'approve',
        ...predicate,
      },
      ...statement,
    },
    signature: {
      certificate: {
        subjectAlternativeName: 'https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/main',
        runInvocationURI: 'https://github.com/o/r/actions/runs/12/attempts/1',
        ...certificate,
      },
    },
  },
});

/** The receipt of a gate run that proved this folder rattle/, on a main that had that one, or none. */
export const receiptOf = (tree: string, destination: string | null): Json =>
  gateReceipt({ proof: { commit: TESTED, run_id: 50, tree, destination_tree: destination } });

/** The root of main as GitHub lists it, with this folder rattle/, or without one. */
export const mainTree = (tree?: string): Json => ({
  sha: '7'.repeat(40),
  tree: [
    { path: 'README.md', mode: '100644', type: 'blob', sha: '8'.repeat(40) },
    ...(tree === undefined ? [] : [{ path: 'rattle', mode: '040000', type: 'tree', sha: tree }]),
  ],
  truncated: false,
});
export const MAIN_TREE = 'GET /repos/o/r/git/trees/main';

/** One run of a program: what wakes it, what GitHub and the verifier answer, and what its step sets. */
export interface Scenario {
  event: unknown;
  answers: Record<string, unknown>;
  receipts: Record<string, unknown>;
  environment: Record<string, string | undefined>;
  /** Whether the policy requires the receipt of the review; the policy of the tool unless told. */
  reviewRequired: boolean | undefined;
}

export const gateWoken = (): unknown => ({ repository: { full_name: 'o/r' }, workflow_run: gateRun() });
export const reviewWoken = (): unknown => ({
  repository: { full_name: 'o/r' },
  workflow_run: { id: 12, event: 'workflow_run' },
});

export function baseScenario(): Scenario {
  return {
    event: gateWoken(),
    answers: {
      'GET /repos/o/r/pulls/7': pullRequest(),
      [REVIEWS]: { workflow_runs: [reviewRun(12)] },
      [JOBS_OF(12)]: verdictJobs('Verdict approve'),
      'GET /repos/o/r/actions/runs/50': gateRun(),
      [GATE_JOBS]: { jobs: [gateJob(1, 'gate-linux'), gateJob(2, 'gate-macos')] },
      'GET /repos/o/r/actions/runs/12': reviewRun(12),
      'GET /repos/o/r/actions/runs/70': notice(),
      [APPROVALS]: [decision()],
      [PULLS_OF_HEAD]: [pullRequest()],
      [GATE_LIST]: { workflow_runs: [gateRun()] },
      [PUSH_RUNS]: { workflow_runs: [] },
      [MAIN_TREE]: mainTree(TREE),
      'POST /repos/o/r/check-runs': { id: 900, app: { id: 6125816 }, conclusion: 'success' },
      'PUT /repos/o/r/pulls/7/merge': { merged: true, sha: MERGED },
    },
    receipts: { [GATE_PREDICATE]: [gateReceipt()], [REVIEW_PREDICATE]: [reviewReceipt()] },
    environment: {
      GITHUB_EVENT_PATH: '/runner/event.json',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_OUTPUT: '/runner/output',
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_RUN_ID: '77',
      GITHUB_RUN_ATTEMPT: '1',
      GH_TOKEN: 'job-token',
      CHECKS_TOKEN: 'app-token',
      PR_NUMBER: '7',
      HEAD_SHA: HEAD,
      DECISION: 'approve',
      REVIEW: '12/1',
      PROVED_TREE: TREE,
      DESTINATION_TREE: TREE,
    },
    reviewRequired: undefined,
  };
}
