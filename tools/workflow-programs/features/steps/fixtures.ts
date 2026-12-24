// What GitHub and the verifier answer in the scenarios of the programs: one pull request (#7 of o/r, head HEAD), one
// review run (12) that approves it, one gate run (50) of that head with its two jobs and its receipt, and the approval of
// that head by the owner, `o`. The lists are what GitHub filters of what it holds (`gitHub`), each at its exact address.
// Each case of a feature is the base scenario with one change, named in its Examples (cases.ts). The
// words are written here as GitHub writes them, never imported from the tool: a scenario that read them from src would
// judge a mutant with its own words. The decisions alone are read from the committed tables, which rattle/prove.sh holds
// against their proved programs.

import { readFileSync } from 'node:fs';
import { decisionsOf } from '../../src/infrastructure/decision-table.js';
import type { Decide } from '../../src/domain/ports.js';

const TABLES = ['gate_admission', 'github_wait', 'merge_again'].map(
  (name) => new URL(`../../../../rattle/tables/${name}.tsv`, import.meta.url),
);
export const decide: Decide = decisionsOf(() => TABLES.map((table) => readFileSync(table, 'utf8')).join(''));

export type Json = Record<string, unknown>;

export const HEAD = '1'.repeat(40);
export const MERGED = '3'.repeat(40);
/** The commit of the merge of the other pull request on the same head. */
export const OTHER_MERGED = 'e'.repeat(40);
/** The merge commit of the pull request that gate run 50 judged, and proved. */
const TESTED = '4'.repeat(40);
/** What decides at a commit whose folder rattle/ is this one: the paths of rattle/surface.json, as git names them. */
export const surfaceOf = (tree: string): Json => ({
  'gate.yml': `100644 ${'8'.repeat(40)}`,
  rattle: `040000 ${tree}`,
});
/** Those of main, which the base pull request leaves as they are. */
export const SURFACE = surfaceOf('5'.repeat(40));
/** The commit of main that git merged the head into. */
export const MAIN = 'c'.repeat(40);
/** When the pull request was opened, when the runs that wake the resolver were created, and when it was merged. */
const CREATED = '2026-12-01T09:00:00Z';
export const WOKEN = '2026-12-01T10:00:00Z';
export const MERGED_AT = '2026-12-01T11:00:00Z';
export const GATE_PREDICATE = 'https://github.com/cdeust/architect-os/gate-receipt/v3';
export const OLD_PREDICATE = 'https://github.com/cdeust/architect-os/gate-receipt/v2';
export const REVIEW_PREDICATE = 'https://github.com/cdeust/architect-os/review-verdict/v1';

/** The key of the first page of a list, as the programs read it. */
export const page = (path: string, number = 1): string =>
  `GET /repos/o/r${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${number}`;

/** The artifacts of the name under which each review of this head files itself. */
export const REVIEW_LIST = `/actions/artifacts?name=claude-review-of-${HEAD}`;
export const REVIEWS = page(REVIEW_LIST);
export const RUN_OF = (id: number): string => `GET /repos/o/r/actions/runs/${id}`;
export const JOBS_OF = (id: number): string => page(`/actions/runs/${id}/jobs`);
export const GATE_LIST = page(`/actions/workflows/gate.yml/runs?head_sha=${HEAD}&event=pull_request`);
export const JOBS_OF_GATE = (id: number): string => page(`/actions/runs/${id}/jobs?filter=all`);
export const GATE_JOBS = JOBS_OF_GATE(50);
/** The reviews people gave the pull request, the owner's approval among them. */
export const APPROVALS = page('/pulls/7/reviews');
export const MAIN_REF = 'GET /repos/o/r/git/ref/heads/main';
export const PUSH_RUNS = page(`/actions/workflows/gate-push.yml/runs?branch=main&head_sha=${MERGED}`);

/** A head of this repository, on the commit HEAD of the branch of the pull request unless told otherwise. */
export const headOn = (more: Json = {}): Json => ({
  sha: HEAD,
  ref: 'feature',
  repo: { full_name: 'o/r' },
  ...more,
});

export const pullRequest = (): Json => ({
  number: 7,
  state: 'open',
  draft: false,
  title: 'a change',
  labels: [],
  user: { login: 'aos-livraison-cdeust[bot]', type: 'Bot' },
  created_at: CREATED,
  merged_at: null,
  merged: false,
  head: headOn(),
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
  created_at: WOKEN,
  ...more,
});

/** What GitHub answers of the reviews of this head: the artifact each left under it, then each run. */
export const filedReviews = (...runs: Json[]): Json => ({
  [REVIEWS]: { artifacts: runs.map(({ id }) => ({ workflow_run: { id } })) },
  ...Object.fromEntries(runs.map((run) => [RUN_OF(run['id'] as number), run])),
});

export const verdictJobs = (step: string, conclusion = 'success'): Json => ({
  jobs: [{ name: 'Claude review verdict', steps: [{ name: step, conclusion }] }],
});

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
  head_branch: 'feature',
  head_sha: HEAD,
  head_repository: { full_name: 'o/r' },
  created_at: WOKEN,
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
  created_at: WOKEN,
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

/** What the receipt says of the proof of a surface. */
export const proofOf = (surface: Json): Json => ({
  commit: TESTED,
  judge: 'a'.repeat(40),
  record: 'b'.repeat(64),
  run_attempt: 1,
  run_id: 50,
  surface,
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
        pull_request: 7,
        tested_sha: TESTED,
        proof: proofOf(SURFACE),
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

/** One run of a program: what wakes it, what GitHub holds and the verifier answers, and what its step sets. */
export interface Scenario {
  event: unknown;
  /** The pull requests of the repository that have HEAD among their commits. */
  pulls: Json[];
  /** The runs of gate.yml, each with what it is read as. */
  gates: Json[];
  /** What GitHub answers at an exact address, whatever else it holds. */
  answers: Record<string, unknown>;
  receipts: Record<string, unknown>;
  environment: Record<string, string | undefined>;
  /** Whether the policy requires the receipt of the review; the policy of the tool unless told. */
  reviewRequired: boolean | undefined;
}

export const gateWoken = (): unknown => ({ repository: { full_name: 'o/r' }, workflow_run: gateRun() });
/** A new run of the file, for the run that woke an earlier one: what GitHub gives a dispatch, its input a text. */
export const askedAgain = (run: unknown): unknown => ({
  repository: { full_name: 'o/r' },
  ref: 'refs/heads/main',
  inputs: { run },
});
export const reviewWoken = (): unknown => ({
  repository: { full_name: 'o/r' },
  workflow_run: { id: 12, event: 'workflow_run' },
});

/** The rows of a list by its pages of a hundred, the last one short. */
const paged = (path: string, rows: unknown[], key?: string): [string, unknown][] =>
  Array.from({ length: Math.floor(rows.length / 100) + 1 }, (_, index) => {
    const some = rows.slice(index * 100, (index + 1) * 100);
    return [page(path, index + 1), key === undefined ? some : { [key]: some }];
  });
const field = (value: Json, ...path: string[]): unknown =>
  path.reduce<unknown>((held, key) => (held as Json | null | undefined)?.[key], value);

/**
 * What GitHub answers from what it holds, each list filtered by the question of its address: nothing else is answered, and
 * a call at another address fails. A pull request that was closed and not merged is in no list.
 * source: docs.github.com, "List pull requests" (`state`, `head`, `base`), "List pull requests associated with a commit"
 * ("merged and open pull requests"), "List workflow runs for a workflow" (`event`, `head_sha`; the newest first).
 */
export function gitHub({ pulls, gates }: Pick<Scenario, 'pulls' | 'gates'>): Json {
  const branches = new Set([
    'feature',
    ...pulls.map((pr) => field(pr, 'head', 'ref')),
    ...gates.map((run) => run['head_branch']),
  ]);
  const ofBranch = (branch: unknown): Json[] =>
    pulls.filter(
      (pr) =>
        pr['state'] === 'open' &&
        field(pr, 'base', 'ref') === 'main' &&
        field(pr, 'head', 'ref') === branch &&
        field(pr, 'head', 'repo', 'full_name') === 'o/r',
    );
  const listed = gates
    .filter((run) => run['event'] === 'pull_request' && run['head_sha'] === HEAD)
    .sort((one, other) => Number(other['id']) - Number(one['id']));
  return Object.fromEntries([
    ...[...branches].flatMap((branch) =>
      paged(`/pulls?state=open&base=main&head=o:${encodeURIComponent(String(branch))}`, ofBranch(branch)),
    ),
    ...paged(
      `/commits/${HEAD}/pulls`,
      pulls.filter((pr) => pr['state'] === 'open' || pr['merged_at'] !== null),
    ),
    ...paged(`/actions/workflows/gate.yml/runs?head_sha=${HEAD}&event=pull_request`, listed, 'workflow_runs'),
    ...pulls.flatMap((pr): [string, unknown][] => [
      [`GET /repos/o/r/pulls/${String(pr['number'])}`, pr],
      [page(`/pulls/${String(pr['number'])}/reviews`), [decision()]],
    ]),
    ...gates.flatMap((run): [string, unknown][] => [
      [RUN_OF(Number(run['id'])), run],
      [
        JOBS_OF_GATE(Number(run['id'])),
        {
          jobs: ['gate-linux', 'gate-macos'].map((name, index) =>
            gateJob(Number(run['id']) * 10 + index, name, {
              run_id: run['id'],
              conclusion: run['conclusion'],
            }),
          ),
        },
      ],
    ]),
  ]);
}

/** The receipt of a gate run is found by what GitHub says of the run: the bytes it is about. */
export const RECEIPT_OF_GATE = (id: number, attempt = 1): string =>
  `${GATE_PREDICATE} {"event":"pull_request","head_sha":"${HEAD}","repository":"o/r","run_attempt":${attempt},"run_id":${id}}`;
export const GATE_RECEIPT = RECEIPT_OF_GATE(50);

/** A gate run beside run 50, newer or older, with the receipt that says which pull request it judged, or without one. */
export function withGate(s: Scenario, run: Json & { id: number }, receipt?: Json): void {
  s.gates.push(gateRun(run));
  if (receipt === undefined) return;
  s.receipts[RECEIPT_OF_GATE(run.id)] = [
    gateReceipt(
      { run_id: run.id, ...receipt },
      { runInvocationURI: `https://github.com/o/r/actions/runs/${run.id}/attempts/1` },
    ),
  ];
}

export function baseScenario(): Scenario {
  return {
    event: gateWoken(),
    pulls: [pullRequest()],
    gates: [gateRun()],
    answers: {
      ...filedReviews(reviewRun(12)),
      [JOBS_OF(12)]: verdictJobs('Verdict approve'),
      'GET /repos/o/r/actions/runs/70': notice(),
      [MAIN_REF]: { ref: 'refs/heads/main', object: { type: 'commit', sha: MAIN } },
      [PUSH_RUNS]: { workflow_runs: [] },
      'POST /repos/o/r/check-runs': { id: 900, app: { id: 6125816 }, conclusion: 'success' },
      'POST /repos/o/r/actions/workflows/pipeline-after-merge.yml/dispatches': null,
      'PUT /repos/o/r/pulls/7/merge': { merged: true, sha: MERGED },
    },
    receipts: {
      [GATE_RECEIPT]: [gateReceipt()],
      [REVIEW_PREDICATE]: [reviewReceipt()],
    },
    environment: {
      GITHUB_EVENT_PATH: '/runner/event.json',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_OUTPUT: '/runner/output',
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_RUN_ID: '77',
      GITHUB_RUN_ATTEMPT: '1',
      GH_TOKEN: 'job-token',
      CHECKS_TOKEN: 'app-token',
      PR_NUMBERS: '7',
      HEAD_SHA: HEAD,
      DECISION: 'approve',
      REVIEW: '12/1',
      GATE: '50',
      RUN_SURFACE: JSON.stringify(SURFACE),
      MAIN_SHA: MAIN,
      MAIN_SURFACE: JSON.stringify(SURFACE),
      MERGED_SURFACE: JSON.stringify(SURFACE),
    },
    reviewRequired: undefined,
  };
}
