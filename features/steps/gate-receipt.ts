import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { Then, When, stored } from './helpers.js';
import {
  type Scenario,
  baseScenario,
  gateJob,
  gateRun,
  page,
  reviewReceipt,
} from '../../tools/workflow-programs/features/steps/fixtures.js';
import {
  RECEIPT_POLICY,
  type ReceiptPolicy,
  receiptSubject,
} from '../../tools/workflow-programs/src/domain/receipt.js';
import { type Ran, type Verification, answered, runNamed } from '../support/merge-chain.js';
import { verifiedAttestation } from './review-workflows.js';
import { RECEIPT_PREDICATE, attestationIsolated, isolatedAttestation, workflow } from './workflows.js';

/**
 * The receipt of the gate (features/descriptive/gate-receipt.feature; docs/infrastructure.md, "The receipt of the
 * gate"): what the job `sign` of gate-run.yml writes, and what the resolver of the merge chain accepts as the receipt
 * of the run it merges on. Nothing here reaches GitHub or Sigstore: the script of the job runs as its step would, and
 * the resolver, tools/workflow-programs, runs in process over a GitHub in memory, its verification answered here.
 */
interface Loaded {
  path: string;
  text: string;
}

const text = (world: Parameters<typeof stored>[0]): string => stored<Loaded>(world, 'workflow').text;

const HEAD = '1'.repeat(40);
const MERGE = '9'.repeat(40);
const COMMITS: Record<string, string> = { head: HEAD, merge: MERGE, short: '9999999', main: 'main', '': '' };
const RUN_ID = 51;
const ATTEMPT = 2;

interface Written {
  status: number | null;
  receipt: string | undefined;
}

/** Runs the step that writes the receipt as GitHub runs a step (bash -e), with the variables of a runner. */
function writeReceipt(
  gateRun: string,
  event: string,
  commit: string,
  pullRequestHead: string,
  pullRequestBase: string,
  linux: string,
  macos: string,
): Written {
  const step = workflow(gateRun).jobs['sign']?.steps.find(({ name }) => name === 'Write the receipt');
  assert.ok(step?.run !== undefined, 'no step that writes the receipt');
  const dir = mkdtempSync(join(tmpdir(), 'gate-receipt-'));
  try {
    const run = spawnSync('bash', ['-e', '-c', step.run], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        RUNNER_TEMP: dir,
        GITHUB_EVENT_NAME: event,
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_SHA: commit,
        GITHUB_RUN_ID: String(RUN_ID),
        GITHUB_RUN_ATTEMPT: String(ATTEMPT),
        PULL_REQUEST_HEAD: pullRequestHead,
        PULL_REQUEST_BASE: pullRequestBase,
        LINUX_RESULT: linux,
        MACOS_RESULT: macos,
      },
    });
    const file = join(dir, 'gate-receipt.json');
    return { status: run.status, receipt: existsSync(file) ? readFileSync(file, 'utf8') : undefined };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

When(
  'its job sign writes the receipt of the {string} run 51, attempt 2, of the commit {string} for the pull request head {string} on the base {string} with the verdicts {string} and {string}',
  function (
    event: string,
    commit: string,
    pullRequestHead: string,
    pullRequestBase: string,
    linux: string,
    macos: string,
  ) {
    const named = (name: string): string => {
      const value = COMMITS[name];
      assert.ok(value !== undefined, `no commit named "${name}"`);
      return value;
    };
    this.state['receipt'] = {
      event,
      written: writeReceipt(
        text(this),
        event,
        named(commit),
        named(pullRequestHead),
        pullRequestBase,
        linux,
        macos,
      ),
    };
  },
);

const written = (world: Parameters<typeof stored>[0]): { event: string; written: Written } =>
  stored<{ event: string; written: Written }>(world, 'receipt');

Then('the receipt written is {string}', function (receipt: string) {
  assert.deepEqual(written(this).written, { status: 0, receipt });
});

Then('its job sign fails and writes no receipt', function () {
  const { status, receipt } = written(this).written;
  assert.notEqual(status, 0);
  assert.equal(receipt, undefined);
});

Then('the resolver of the merge chain rebuilds the same bytes for that run', function () {
  const { event, written: result } = written(this);
  assert.equal(result.status, 0);
  const run = { event, head_sha: HEAD, id: RUN_ID, run_attempt: ATTEMPT };
  assert.equal(receiptSubject('o/r', run), result.receipt);
});

/** What the job `sign` writes for the source run when both verdict jobs passed, and who must have signed it. */
const SUBJECT = {
  base_ref: 'main',
  event: 'pull_request',
  head_sha: HEAD,
  jobs: { 'gate-linux': 'success', 'gate-macos': 'success' },
  repository: 'o/r',
  run_attempt: ATTEMPT,
  run_id: RUN_ID,
};
const SUBJECT_BYTES =
  `{"base_ref":"main","event":"pull_request","head_sha":"${HEAD}","jobs":{"gate-linux":"success","gate-macos":"success"},` +
  `"repository":"o/r","run_attempt":${ATTEMPT},"run_id":${RUN_ID}}`;
const SIGNER = 'https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/main';
const INVOCATION = `https://github.com/o/r/actions/runs/${RUN_ID}/attempts/${ATTEMPT}`;

/** One verified attestation as `gh attestation verify --format json` gives it, as far as the resolver reads it. */
const attestation = (
  change: {
    signer?: string;
    invocation?: string;
    type?: string;
    predicate?: unknown;
  } = {},
): unknown =>
  verifiedAttestation(
    change.type ?? RECEIPT_PREDICATE,
    'predicate' in change ? change.predicate : SUBJECT,
    change.signer ?? SIGNER,
    change.invocation ?? INVOCATION,
  );

/** What the verification answers, by the name the scenarios give the receipt. */
const RECEIPTS: Record<string, Verification> = {
  'signed by the file of main': { results: [attestation()] },
  'signed by the file of main, after another one': {
    results: [
      attestation({ invocation: 'https://github.com/o/r/actions/runs/50/attempts/1' }),
      attestation(),
    ],
  },
  absent: { refuse: 'gh attestation verify refused the receipt' },
  'signed by the copy of the pull request': {
    results: [
      attestation({ signer: 'https://github.com/o/r/.github/workflows/gate-run.yml@refs/pull/7/merge' }),
    ],
  },
  'signed by gate.yml of main': {
    results: [attestation({ signer: 'https://github.com/o/r/.github/workflows/gate.yml@refs/heads/main' })],
  },
  'signed by the file of a trial branch': {
    results: [
      attestation({
        signer: 'https://github.com/o/r/.github/workflows/gate-run.yml@refs/heads/sentinel/gate-1a-x',
      }),
    ],
  },
  'signed by the file of a tag named main': {
    results: [
      attestation({ signer: 'https://github.com/o/r/.github/workflows/gate-run.yml@refs/tags/main' }),
    ],
  },
  'signed by the file of main in another repository': {
    results: [
      attestation({ signer: 'https://github.com/o/fork/.github/workflows/gate-run.yml@refs/heads/main' }),
    ],
  },
  'that of another run': {
    results: [attestation({ invocation: 'https://github.com/o/r/actions/runs/52/attempts/2' })],
  },
  'that of an earlier attempt': {
    results: [attestation({ invocation: 'https://github.com/o/r/actions/runs/51/attempts/1' })],
  },
  'of another predicate type': { results: [attestation({ type: 'https://slsa.dev/provenance/v1' })] },
  'one that says gate-macos failed': {
    results: [
      attestation({ predicate: { ...SUBJECT, jobs: { 'gate-linux': 'success', 'gate-macos': 'failure' } } }),
    ],
  },
  'one that says gate-macos was skipped': {
    results: [
      attestation({ predicate: { ...SUBJECT, jobs: { 'gate-linux': 'success', 'gate-macos': 'skipped' } } }),
    ],
  },
  'one that names no gate-macos': {
    results: [attestation({ predicate: { ...SUBJECT, jobs: { 'gate-linux': 'success' } } })],
  },
  'that of another head': { results: [attestation({ predicate: { ...SUBJECT, head_sha: MERGE } })] },
  'that of a push run': { results: [attestation({ predicate: { ...SUBJECT, event: 'push' } })] },
  'that of a run judged against another base': {
    results: [attestation({ predicate: { ...SUBJECT, base_ref: 'trial/x' } })],
  },
  'one that names no base': {
    results: [
      attestation({
        predicate: Object.fromEntries(Object.entries(SUBJECT).filter(([key]) => key !== 'base_ref')),
      }),
    ],
  },
  'one with a field more': { results: [attestation({ predicate: { ...SUBJECT, approved: true } })] },
  'an empty list': { results: [] },
  'not a list': { results: attestation() },
  'a list of words': { results: ['verified'] },
  'a verification that breaks': { crash: 'the verification broke' },
};

/** The resolver of this tree requires the receipt (the third time); the first two times observed it. */
const MODES: Record<string, ReceiptPolicy> = {
  'as committed': RECEIPT_POLICY,
  'observing only': { ...RECEIPT_POLICY, gateRequired: false },
};

/** The pull request 7, approved, whose gate run 51 succeeded at its second attempt, as its completion wakes the resolver. */
function gateWoken(): Scenario {
  const scenario = baseScenario();
  const run = gateRun({ id: RUN_ID, run_attempt: ATTEMPT });
  scenario.event = { repository: { full_name: 'o/r' }, workflow_run: run };
  scenario.answers[`GET /repos/o/r/actions/runs/${RUN_ID}`] = run;
  scenario.answers[page(`/actions/runs/${RUN_ID}/jobs?filter=all`)] = {
    jobs: ['gate-linux', 'gate-macos'].map((name, index) =>
      gateJob(700 + index, name, { run_id: RUN_ID, run_attempt: ATTEMPT }),
    ),
  };
  return scenario;
}

function resolveOn(mode: string, receipt: string): Promise<Ran> {
  const policy = MODES[mode];
  const verification = RECEIPTS[receipt];
  assert.ok(policy !== undefined && verification !== undefined, `no mode "${mode}" or receipt "${receipt}"`);
  const scenario = gateWoken();
  return runNamed('resolve', scenario, scenario.environment, {
    policy,
    verify: (_subject, _identity, type) =>
      type === RECEIPT_PREDICATE ? answered(verification) : Promise.resolve([reviewReceipt()]),
  });
}

When(
  'its resolver, {string}, reads a gate run whose receipt is {string}',
  async function (mode: string, receipt: string) {
    this.state['resolved'] = await resolveOn(mode, receipt);
  },
);

const resolved = (world: Parameters<typeof stored>[0]): Ran => stored<Ran>(world, 'resolved');

Then(
  'it asked for the receipt of two successes of that run, signed by gate-run.yml of the default branch',
  function () {
    const { calls, verified } = resolved(this);
    assert.deepEqual(
      verified.filter(([, , type]) => type === RECEIPT_PREDICATE),
      [[SUBJECT_BYTES, SIGNER, RECEIPT_PREDICATE]],
    );
    const run = `job-token GET /repos/o/r/actions/runs/${RUN_ID}`;
    assert.deepEqual(
      calls.filter((call) => call.startsWith(run)),
      [run, `${run}/jobs?filter=all&per_page=100&page=1`],
    );
  },
);

/** The outputs of an approval of the pull request 7 by the review run 12, whose merge waits for nothing. */
const APPROVED = `pr_number=7\nhead_sha=${HEAD}\ndecision=approve\nreview=12/1\nmerge=true\n`;

Then('the source run is {string} with the word {string}', function (outcome: string, word: string) {
  const { code, stdout, stderr, outputs } = resolved(this);
  const said = stdout.filter((line) => line.startsWith('::notice title=Gate receipt::'));
  if (outcome === 'refused') {
    assert.deepEqual(
      { code, said, stderr, outputs },
      {
        code: 1,
        said: [],
        stderr: [`post-merge: ${word}`],
        outputs: '',
      },
    );
    return;
  }
  assert.equal(outcome, 'accepted');
  assert.deepEqual([code, said, stderr], [0, [`::notice title=Gate receipt::${word}`], []]);
  assert.ok(outputs.startsWith(APPROVED), outputs);
});

/**
 * The times, held together: gate-run.yml keeps a failed attestation from the verdict of the gate if and only if the
 * resolver of the same tree does not require the receipt. Isolated and required, a run that signed nothing would be
 * green and never merged, with nothing red to rerun; not isolated and observed, the verdict of the gate would depend
 * on a service whose answer decides nothing. The tree holds the third time: required, and not isolated.
 */
function assertTimes(gateRunFile: string, policy: ReceiptPolicy): void {
  assert.equal(
    attestationIsolated(gateRunFile),
    !policy.gateRequired,
    'a failed attestation must be kept from the verdict of the gate exactly while the receipt is not required',
  );
}

const TIMES_JOBS: Record<string, (yaml: string) => string> = {
  'as committed': (yaml) => yaml,
  // isolatedAttestation reads its copy back as the isolated form before it returns it: a pair is refused for the
  // times it mixes, never for a copy the rule of the job sign refuses on its own.
  'whose attestation is isolated': isolatedAttestation,
};
const TIMES_RESOLVERS: Record<string, ReceiptPolicy> = {
  'as committed': RECEIPT_POLICY,
  'that only observes the receipt': { ...RECEIPT_POLICY, gateRequired: false },
};

Then(
  'its attestation {string} with the resolver {string} is {string}',
  function (jobs: string, resolver: string, held: string) {
    const editJobs = TIMES_JOBS[jobs];
    const policy = TIMES_RESOLVERS[resolver];
    assert.ok(editJobs !== undefined && policy !== undefined, `no pair named "${jobs}", "${resolver}"`);
    const gateRunFile = editJobs(text(this));
    // The copy is still a workflow: a pair is refused for the times it mixes, not for its syntax.
    parse(gateRunFile);
    if (held === 'accepted') return assertTimes(gateRunFile, policy);
    const [, reason] = held.match(/^refused: (.+)$/) ?? [];
    assert.ok(reason !== undefined, `no outcome named "${held}"`);
    assert.throws(
      () => assertTimes(gateRunFile, policy),
      (error: Error) => error instanceof assert.AssertionError && error.message.startsWith(reason),
    );
  },
);

Then('its job resolve holds exactly the permissions:', function (table: DataTable) {
  const doc = parse(text(this)) as { jobs: Record<string, { permissions?: unknown }> };
  assert.deepEqual(doc.jobs['resolve']?.permissions, Object.fromEntries(table.raw()));
});
