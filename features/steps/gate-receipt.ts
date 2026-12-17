import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { ROOT, Then, When, stored } from './helpers.js';
import { resolverSource, verifiedAttestation } from './review-workflows.js';
import { RECEIPT_PREDICATE, attestationIsolated, isolatedAttestation, workflow } from './workflows.js';

/**
 * The receipt of the gate (features/descriptive/gate-receipt.feature; docs/infrastructure.md, "The receipt of the
 * gate"): what the job `sign` of gate-run.yml writes, and what the resolver of pipeline-after-merge.yml accepts as
 * the receipt of the run it merges on. Nothing here reaches GitHub or Sigstore: the script of the job runs as its step
 * would, and the resolver runs with `gh attestation verify` replaced by an answer, or by a program named gh.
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
  tested: string | undefined;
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
  baseSha = '2'.repeat(40),
  workflowSha = '3'.repeat(40),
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
        PULL_REQUEST_BASE_SHA: baseSha,
        GATE_WORKFLOW_SHA: workflowSha,
        LINUX_RESULT: linux,
        MACOS_RESULT: macos,
      },
    });
    const file = join(dir, 'gate-receipt.json');
    const tested = join(dir, 'gate-tested-receipt.json');
    return {
      status: run.status,
      receipt: existsSync(file) ? readFileSync(file, 'utf8') : undefined,
      tested: existsSync(tested) ? readFileSync(tested, 'utf8') : undefined,
    };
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
  const { event, written: result } = written(this);
  assert.equal(result.status, 0);
  assert.equal(result.receipt, receipt);
  assert.ok(result.tested !== undefined);
  assert.deepEqual(JSON.parse(result.tested), {
    ...JSON.parse(receipt),
    base_sha: event === 'pull_request' ? '2'.repeat(40) : '',
    tested_sha: MERGE,
    gate_workflow_sha: '3'.repeat(40),
  });
});

Then('its job sign fails and writes no receipt', function () {
  const { status, receipt, tested } = written(this).written;
  assert.notEqual(status, 0);
  assert.equal(receipt, undefined);
  assert.equal(tested, undefined);
});

Then('an incomplete revision identity writes neither receipt', function () {
  const write = (base: string, workflow: string, tested: string) =>
    writeReceipt(text(this), 'pull_request', tested, HEAD, 'main', 'success', 'success', base, workflow);
  for (const result of [
    write('', '3'.repeat(40), MERGE),
    write('2'.repeat(40), '', MERGE),
    write('2'.repeat(40), '3'.repeat(40), ''),
  ]) {
    assert.notEqual(result.status, 0);
    assert.equal(result.receipt, undefined);
    assert.equal(result.tested, undefined);
  }
});

/** Runs a driver on the resolver exactly as the workflow embeds it; no call leaves the host. */
function drive(
  resolver: string,
  driver: string,
  env: Record<string, string>,
): { code: number | null; out: string; err: string; calls: unknown[] } {
  const dir = mkdtempSync(join(tmpdir(), 'gate-receipt-resolver-'));
  try {
    const source = join(dir, 'resolver.py');
    const calls = join(dir, 'calls');
    const event = join(dir, 'event.json');
    const output = join(dir, 'output');
    writeFileSync(source, resolverSource(resolver));
    writeFileSync(calls, '');
    writeFileSync(output, '');
    writeFileSync(event, env['EVENT'] ?? '{}');
    const run = spawnSync('python3', ['-c', driver, source], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        GITHUB_EVENT_NAME: 'workflow_run',
        GITHUB_EVENT_PATH: event,
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_OUTPUT: output,
        GH_TOKEN: 't',
        CALLS: calls,
        SCENARIO_DIR: dir,
        ...env,
      },
    });
    return {
      code: run.status,
      out: run.stdout,
      err: run.stderr,
      calls: readFileSync(calls, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as unknown),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const LOAD = [
  'import json, os, sys',
  'ns = {"__name__": "resolver_scenario"}',
  'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
];

Then('the resolver of pipeline-after-merge.yml rebuilds the same bytes for that run', function () {
  const { event, written: result } = written(this);
  assert.equal(result.status, 0);
  const resolver = readFileSync(join(ROOT, '.github/workflows/pipeline-after-merge.yml'), 'utf8');
  const run = { event, head_sha: event === 'pull_request' ? HEAD : MERGE, id: RUN_ID, run_attempt: ATTEMPT };
  const rebuilt = drive(
    resolver,
    [...LOAD, 'sys.stdout.write(ns["receipt_subject"]("o/r", json.loads(os.environ["RUN"])))'].join('\n'),
    { RUN: JSON.stringify(run) },
  );
  assert.deepEqual({ code: rebuilt.code, out: rebuilt.out }, { code: 0, out: result.receipt });
});

/** The source run the resolver is woken by, and that run and its jobs as GitHub gives them. */
const RUN = {
  id: RUN_ID,
  run_attempt: ATTEMPT,
  head_sha: HEAD,
  head_branch: 'feat/x',
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  path: '.github/workflows/gate.yml',
  name: 'gate',
  head_repository: { full_name: 'o/r' },
};
const JOBS = ['gate-linux', 'gate-macos'].map((name, index) => ({
  id: 700 + index,
  name,
  run_id: RUN_ID,
  run_attempt: ATTEMPT,
  head_sha: HEAD,
  status: 'completed',
  conclusion: 'success',
}));
const READ_RUN = `GET /repos/o/r/actions/runs/${RUN_ID}`;
const READ_JOBS = `GET /repos/o/r/actions/runs/${RUN_ID}/jobs?filter=all&per_page=100&page=1`;
const ANSWERS = { [READ_RUN]: RUN, [READ_JOBS]: { jobs: JOBS } };
const EVENT = JSON.stringify({ repository: { full_name: 'o/r' }, workflow_run: RUN });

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

type Verdict = { results: unknown } | { refuse: string } | { crash: string };

/** What the verification answers, by the name the scenarios give the receipt. */
const RECEIPTS: Record<string, Verdict> = {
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

/**
 * Runs the real `_source_run` of the resolver on the source run, with a client of GitHub that answers the read of the
 * run and of its jobs and records each call, and a verification that records the bytes and the identity it is asked
 * for, then answers as the scenario says. The resolver keeps the word RECEIPT_ENFORCED it is committed with, which
 * requires the receipt since the third time; `OBSERVED` sets it back to the value of the first two times, so that both
 * values are played on the committed resolver.
 */
const SOURCE_RUN_DRIVER = [
  ...LOAD,
  'answers = json.loads(os.environ["ANSWERS"])',
  'def record(call):',
  '    with open(os.environ["CALLS"], "a") as calls:',
  '        calls.write(json.dumps(call) + "\\n")',
  'class Scripted:',
  '    records = ns["GitHub"].records',
  '    def __init__(self, _token=None):',
  '        pass',
  '    def request(self, method, path, body=None):',
  '        record(["github", method, path])',
  '        key = method + " " + path',
  '        if key not in answers:',
  '            raise ns["PostMergeError"]("the scenario answers no " + key)',
  '        return answers[key]',
  'verdict = json.loads(os.environ["VERDICT"])',
  'def verify(path, identity):',
  '    record(["verify", open(path, encoding="utf-8").read(), identity])',
  '    if "refuse" in verdict:',
  '        raise ns["PostMergeError"](verdict["refuse"])',
  '    if "crash" in verdict:',
  '        raise RuntimeError(verdict["crash"])',
  '    return verdict["results"]',
  'ns["gh_attestation_verify"] = verify',
  'ns["GitHub"] = Scripted',
  'if os.environ["OBSERVED"] == "yes":',
  '    ns["RECEIPT_ENFORCED"] = False',
  'if os.environ["WHOLE"] == "yes":',
  '    sys.exit(ns["main"]())',
  'try:',
  '    ns["_source_run"](json.loads(os.environ["EVENT"]), "o/r", Scripted())',
  '    print("accepted")',
  'except ns["PostMergeError"] as exc:',
  '    print("refused: " + str(exc))',
].join('\n');

const MODES: Record<string, string> = { 'as committed': 'no', 'observing only': 'yes' };

function readSourceRun(resolver: string, mode: string, receipt: string, whole = false) {
  const observed = MODES[mode];
  assert.ok(observed !== undefined, `no mode named "${mode}"`);
  const verdict = RECEIPTS[receipt];
  assert.ok(verdict !== undefined, `no receipt named "${receipt}"`);
  return drive(resolver, SOURCE_RUN_DRIVER, {
    ANSWERS: JSON.stringify(ANSWERS),
    EVENT,
    VERDICT: JSON.stringify(verdict),
    OBSERVED: observed,
    WHOLE: whole ? 'yes' : 'no',
  });
}

/** What the resolver must have done with a source run, whatever the receipt: the two reads, then one verification. */
const ASKED = [
  ['github', 'GET', '/repos/o/r/actions/runs/51'],
  ['github', 'GET', '/repos/o/r/actions/runs/51/jobs?filter=all&per_page=100&page=1'],
  ['verify', SUBJECT_BYTES, SIGNER],
];

/** What the resolver prints of a source run: the notice of the receipt, then whether the run is accepted. */
function expected(mode: string, outcome: string, word: string): string {
  if (outcome === 'refused') return `refused: ${word}\n`;
  assert.equal(outcome, 'accepted');
  return `::notice title=Gate receipt::${word}\naccepted\n`;
}

When(
  'its resolver, {string}, reads a gate run whose receipt is {string}',
  function (mode: string, receipt: string) {
    this.state['sourceRun'] = { mode, read: readSourceRun(text(this), mode, receipt) };
  },
);

type Read = ReturnType<typeof drive>;
const sourceRun = (world: Parameters<typeof stored>[0]): { mode: string; read: Read } =>
  stored<{ mode: string; read: Read }>(world, 'sourceRun');

Then(
  'it asked for the receipt of two successes of that run, signed by gate-run.yml of the default branch',
  function () {
    assert.deepEqual(sourceRun(this).read.calls, ASKED);
  },
);

Then('the source run is {string} with the word {string}', function (outcome: string, word: string) {
  const { mode, read } = sourceRun(this);
  assert.deepEqual(
    { code: read.code, out: read.out, err: read.err },
    { code: 0, out: expected(mode, outcome, word), err: '' },
  );
});

const NO_RECEIPT =
  'the gate run 51 attempt 2 has no receipt signed by .github/workflows/gate-run.yml of the default branch: ' +
  'gh attestation verify refused the receipt';

Then(
  'its resolver, as committed, ends in failure on a gate run without a receipt, having read the run and its jobs and nothing else',
  function () {
    const read = readSourceRun(text(this), 'as committed', 'absent', true);
    assert.deepEqual(read, { code: 1, out: '', err: `post-merge: ${NO_RECEIPT}\n`, calls: ASKED });
  },
);

Then(
  'its resolver, observing only, goes on to read the pull request of a gate run without a receipt',
  function () {
    const read = readSourceRun(text(this), 'observing only', 'absent', true);
    // The scenario answers nothing after the source run: the first call it refuses is the read of the pull request.
    const next = `/repos/o/r/commits/${HEAD}/pulls?per_page=100&page=1`;
    assert.deepEqual(read, {
      code: 1,
      out: '::notice title=Gate receipt::refused (gh attestation verify refused the receipt); observed, not required\n',
      err: `post-merge: the scenario answers no GET ${next}\n`,
      calls: [...ASKED, ['github', 'GET', next]],
    });
  },
);

/**
 * The rule of the receipt, as the table of the feature states it; a copy of the resolver that breaks it throws. The
 * resolver as committed requires the receipt: every receipt but that of the file of main is a refusal. Observing only,
 * the value of the first two times, the same receipts are said and the run is accepted.
 */
const NOT_BOUND = NO_RECEIPT.replace(/: [^:]+$/, ': receipt does not bind this run, attempt and subject');
const RULE: [string, string, string, string][] = [
  ['as committed', 'signed by the file of main', 'accepted', 'receipt of run 51 attempt 2 verified'],
  [
    'observing only',
    'signed by the file of main',
    'accepted',
    'receipt of run 51 attempt 2 verified; observed, not required',
  ],
  ['as committed', 'absent', 'refused', NO_RECEIPT],
  [
    'observing only',
    'absent',
    'accepted',
    'refused (gh attestation verify refused the receipt); observed, not required',
  ],
  [
    'observing only',
    'signed by the copy of the pull request',
    'accepted',
    'refused (receipt does not bind this run, attempt and subject); observed, not required',
  ],
  ...[
    'signed by the copy of the pull request',
    'signed by gate.yml of main',
    'signed by the file of a tag named main',
    'that of another run',
    'that of an earlier attempt',
    'of another predicate type',
    'one that says gate-macos failed',
    'one that names no gate-macos',
    'that of another head',
    'that of a run judged against another base',
    'a list of words',
  ].map((receipt): [string, string, string, string] => ['as committed', receipt, 'refused', NOT_BOUND]),
  ['as committed', 'an empty list', 'refused', NO_RECEIPT.replace(/: [^:]+$/, ': no verified receipt')],
];

function assertReceiptRule(resolver: string): void {
  for (const [mode, receipt, outcome, word] of RULE) {
    const read = readSourceRun(resolver, mode, receipt);
    assert.deepEqual(
      { code: read.code, out: read.out, err: read.err, calls: read.calls },
      { code: 0, out: expected(mode, outcome, word), err: '', calls: ASKED },
      `${mode}, ${receipt}`,
    );
  }
}

const swap =
  (from: string, to: string) =>
  (yaml: string): string => {
    assert.equal(yaml.split(from).length, 2, `expected one occurrence of ${JSON.stringify(from)}`);
    return yaml.replace(from, () => to);
  };

const RESOLVER_BREAKS: Record<string, (yaml: string) => string> = {
  'that never asks for the receipt': swap('              _gate_receipt(repository, run)\n', ''),
  "that asks for the receipt of the pull request's reference": swap(
    'RECEIPT_REF = "refs/heads/main"',
    'RECEIPT_REF = "refs/pull/7/merge"',
  ),
  'that asks for a receipt signed by the entry of the gate': swap(
    'RECEIPT_SIGNER = ".github/workflows/gate-run.yml"',
    'RECEIPT_SIGNER = ".github/workflows/gate.yml"',
  ),
  'that does not compare who signed': swap(
    '                      and certificate.get("subjectAlternativeName") == identity\n',
    '',
  ),
  'that does not compare the run and the attempt': swap(
    '                      and certificate.get("runInvocationURI") == invocation\n',
    '',
  ),
  'that does not compare what the receipt says': swap(
    '                      and statement.get("predicate") == json.loads(subject)\n',
    '',
  ),
  'that does not compare the type of the receipt': swap(
    '                      statement.get("predicateType") == RECEIPT_PREDICATE\n                      and ',
    '                      ',
  ),
  'that searches the receipt of one verdict job only': swap(
    'RECEIPT_JOBS = ("gate-linux", "gate-macos")',
    'RECEIPT_JOBS = ("gate-linux",)',
  ),
  'that takes an empty answer for a receipt': (yaml) =>
    swap(
      '              raise PostMergeError("receipt does not bind this run, attempt and subject")\n',
      '              return "no receipt refused"\n',
    )(
      swap('              require(isinstance(results, list) and results, "no verified receipt")\n', '')(yaml),
    ),
  'that reports a refused receipt when it is required': swap(
    '                  if RECEIPT_ENFORCED:\n                      raise PostMergeError(',
    '                  if False:\n                      raise PostMergeError(',
  ),
  'that only observes the receipt': swap('RECEIPT_ENFORCED = True', 'RECEIPT_ENFORCED = False'),
  'that asks for the receipt of a run judged against another base': swap(
    'RECEIPT_BASE = "main"',
    'RECEIPT_BASE = "trial/x"',
  ),
  'that does not bind the base': swap(
    '                  "base_ref": RECEIPT_BASE if run["event"] == "pull_request" else "",\n',
    '',
  ),
};

Then('a copy of the resolver {} does not keep the rule of the receipt', function (kind: string) {
  const breakIt = RESOLVER_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken resolver named "${kind}"`);
  assertReceiptRule(text(this));
  const broken = breakIt(text(this));
  // The copy is still the workflow, and its resolver still loads: it is refused by the rule, not by its syntax.
  parse(broken);
  assert.throws(() => assertReceiptRule(broken), assert.AssertionError);
});

/** The one word of the resolver the third time changed, as its script writes it. */
const ENFORCED = /^ {10}RECEIPT_ENFORCED = (True|False)$/gm;

/**
 * The times, held together: gate-run.yml keeps a failed attestation from the verdict of the gate if and only if the
 * resolver of the same tree does not require the receipt. Isolated and required, a run that signed nothing would be
 * green and never merged, with nothing red to rerun; not isolated and observed, the verdict of the gate would depend
 * on a service whose answer decides nothing. The tree holds the third time: required, and not isolated.
 */
function assertTimes(gateRun: string, resolver: string): void {
  const words = [...resolver.matchAll(ENFORCED)].map((match) => match[1]);
  assert.equal(words.length, 1, 'the resolver does not say once whether it requires the receipt');
  assert.equal(
    attestationIsolated(gateRun),
    words[0] === 'False',
    'a failed attestation must be kept from the verdict of the gate exactly while the receipt is not required',
  );
}

const TIMES_JOBS: Record<string, (yaml: string) => string> = {
  'as committed': (yaml) => yaml,
  // isolatedAttestation reads its copy back as the isolated form before it returns it: a pair is refused for the
  // times it mixes, never for a copy the rule of the job sign refuses on its own.
  'whose attestation is isolated': isolatedAttestation,
};
const TIMES_RESOLVERS: Record<string, (yaml: string) => string> = {
  'as committed': (yaml) => yaml,
  'that only observes the receipt': (yaml) => RESOLVER_BREAKS['that only observes the receipt']!(yaml),
  'that names no time': swap('RECEIPT_ENFORCED = True', 'RECEIPT_ENFORCED = None'),
};

Then(
  'its attestation {string} with the resolver {string} is {string}',
  function (jobs: string, resolver: string, held: string) {
    const editJobs = TIMES_JOBS[jobs];
    const editResolver = TIMES_RESOLVERS[resolver];
    assert.ok(editJobs !== undefined && editResolver !== undefined, `no pair named "${jobs}", "${resolver}"`);
    const committed = readFileSync(join(ROOT, '.github/workflows/pipeline-after-merge.yml'), 'utf8');
    const gateRun = editJobs(text(this));
    const read = editResolver(committed);
    // Each copy is still a workflow: a pair is refused for the times it mixes, not for its syntax.
    parse(gateRun);
    parse(read);
    if (held === 'accepted') return assertTimes(gateRun, read);
    const [, reason] = held.match(/^refused: (.+)$/) ?? [];
    assert.ok(reason !== undefined, `no outcome named "${held}"`);
    assert.throws(
      () => assertTimes(gateRun, read),
      (error: Error) => error instanceof assert.AssertionError && error.message.startsWith(reason),
    );
  },
);

/** Calls the real `gh_attestation_verify` of the resolver, with a program of the scenario named gh first on PATH. */
const VERIFY_DRIVER = [
  ...LOAD,
  'ns["RECEIPT_TIMEOUT_S"] = float(os.environ["CAP"])',
  'try:',
  '    print(json.dumps(ns["gh_attestation_verify"](os.environ["RECEIPT"], os.environ["IDENTITY"])))',
  'except ns["PostMergeError"] as exc:',
  '    print("refused: " + str(exc))',
].join('\n');

/** A gh that records its arguments, then ends as the scenario says. Its output never reaches the resolver's log. */
function verifyWith(resolver: string, ending: string): { out: string; argv: string[] | undefined } {
  const dir = mkdtempSync(join(tmpdir(), 'gate-receipt-gh-'));
  try {
    const argv = join(dir, 'argv');
    const receipt = join(dir, 'gate-receipt.json');
    writeFileSync(receipt, SUBJECT_BYTES);
    const endings: Record<string, string> = {
      'answers one attestation': 'printf \'[{"verified":true}]\'',
      'exits 1': 'echo "a secret word" >&2; exit 1',
      'prints what is not JSON': 'echo "a secret word"',
      'is killed by a signal': 'kill -KILL $$',
      // By its absolute path: the PATH the resolver is given holds no system directory.
      'does not end before the cap': 'exec /bin/sleep 30',
    };
    const installed = ending !== 'is not installed';
    if (installed) {
      const end = endings[ending];
      assert.ok(end !== undefined, `no ending named "${ending}"`);
      writeFileSync(
        join(dir, 'gh'),
        ['#!/bin/sh', `for word in gh "$@"; do printf '%s\\n' "$word"; done > "${argv}"`, end, ''].join('\n'),
        { mode: 0o700 },
      );
    }
    const source = join(dir, 'resolver.py');
    writeFileSync(source, resolverSource(resolver));
    // python3 is found on the PATH of the suite and started by its path; the resolver then looks for gh on the
    // PATH it is given below.
    const python = spawnSync('/bin/sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
    const run = spawnSync(python, ['-c', VERIFY_DRIVER, source], {
      encoding: 'utf8',
      env: {
        // The directory of the scenario alone, so that "is not installed" means the same on every host: a
        // hosted Ubuntu runner holds a gh in /usr/bin (and /bin is a link to it), which ran there, exited non-zero
        // (this environment gives it no token), and was read as a refusal of the receipt. The program of the scenario is a /bin/sh
        // script of builtins, and names by its absolute path the one tool it starts.
        PATH: dir,
        GITHUB_REPOSITORY: 'o/r',
        RECEIPT: receipt,
        IDENTITY: SIGNER,
        CAP: ending === 'does not end before the cap' ? '1' : '30',
      },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(!run.stdout.includes('a secret word'), 'the resolver printed what gh wrote');
    const recorded = existsSync(argv) ? readFileSync(argv, 'utf8').trimEnd().split('\n') : undefined;
    return {
      out: run.stdout,
      argv: recorded?.map((word) => (word === receipt ? '<receipt>' : word)),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

Then('its verification of a receipt runs exactly:', function (table: DataTable) {
  const { out, argv } = verifyWith(text(this), 'answers one attestation');
  assert.equal(out, '[{"verified": true}]\n');
  assert.deepEqual(argv, table.raw().flat());
});

Then(
  'its verification of a receipt, when gh {string}, is refused: {string}',
  function (ending: string, refusal: string) {
    assert.equal(verifyWith(text(this), ending).out, `refused: ${refusal}\n`);
  },
);

Then('its job resolve holds exactly the permissions:', function (table: DataTable) {
  const doc = parse(text(this)) as { jobs: Record<string, { permissions?: unknown }> };
  assert.deepEqual(doc.jobs['resolve']?.permissions, Object.fromEntries(table.raw()));
});
