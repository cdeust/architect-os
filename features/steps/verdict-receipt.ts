import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import { resolverSource, verifiedAttestation } from './review-workflows.js';
import { RECEIPT_PREDICATE } from './workflows.js';

/**
 * The receipt of the review (features/descriptive/verdict-receipt.feature; docs/infrastructure.md, "The receipt of
 * the review"; docs/design/journal/219.md): what .github/claude-review/receipt.py writes of an answer, what the job
 * `attest` of claude-review.yml signs, and what the resolver of pipeline-after-merge.yml accepts. Nothing here
 * reaches GitHub, Sigstore or a model: gh is a program of the scenario, the verification an answer of the scenario.
 */

type World = Parameters<typeof stored>[0];
const text = (world: World): string => stored<{ text: string }>(world, 'workflow').text;
const committed = (file: string): string => readFileSync(join(ROOT, '.github/workflows', file), 'utf8');

const HEAD = '1'.repeat(40);
const OLDER = '2'.repeat(40);
const MERGED = '3'.repeat(40);
const VERDICT_PREDICATE = 'https://github.com/cdeust/architect-os/review-verdict/v1';
const SIGNER = 'https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/main';
const ATTEST = 'actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6';
const READER = join(ROOT, '.github/claude-review/receipt.py');
const PUBLISHER = join(ROOT, '.github/claude-review/publish.py');

const newDir = (world: World, prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
/** The `\n` a cell of a table writes, as a new line. */
const lines = (cell: string): string => cell.replaceAll('\\n', '\n');

// ---------------------------------------------------------------------------------------------------------------
// The reader of the fields of the receipt, .github/claude-review/receipt.py.

const BLOCKER = {
  file: 'a.ts',
  line: 3,
  title: 'A token reaches the log',
  description: 'The call prints it.',
};
const answer = (changed: Record<string, unknown> = {}): string =>
  JSON.stringify({ verdict: 'approve', summary: 'Reviewed the diff.', blockers: [], notes: [], ...changed });
const ANSWERS: Record<string, string> = {
  'that approves': answer(),
  'that approves with two notes': answer({ notes: ['one', 'two'] }),
  'that blocks with two blockers': answer({ verdict: 'block', blockers: [BLOCKER, BLOCKER] }),
  'that approves and holds a blocker': answer({ blockers: [BLOCKER] }),
  'that is not JSON': '{',
  'with a key the shape does not hold': answer({ comment: 'x' }),
};
/** What the writer of the input says of it (scripts/ci_review_input.py), as the publisher reads it. */
const INPUTS: Record<string, Record<string, string>> = {
  'said to be whole': { INPUT_COMPLETE: 'true', INPUT_CUT: '' },
  'whose diff was cut': { INPUT_COMPLETE: 'false', INPUT_CUT: 'pr.diff cut at 1048576 of 2000000 bytes' },
};

const CODEX = { login: 'chatgpt-codex-connector[bot]', type: 'Bot', id: 199175422 };
const review = (user: unknown, commit = HEAD) => ({ id: 9, user, commit_id: commit, state: 'COMMENTED' });
/** What `gh api --paginate --slurp` answers, and how it ends; `null` is no gh at all. */
const GITHUB: Record<string, { out: string; code: number } | null> = {
  none: { out: '[[]]', code: 0 },
  'one review of Codex on the head': { out: JSON.stringify([[review(CODEX)]]), code: 0 },
  'two reviews of Codex on the head, on two pages': {
    out: JSON.stringify([[review(CODEX)], [review(CODEX)]]),
    code: 0,
  },
  'one review of Codex on an older commit': { out: JSON.stringify([[review(CODEX, OLDER)]]), code: 0 },
  'one review on the head by another account': {
    out: JSON.stringify([[review({ login: 'someone', type: 'User', id: 5 })]]),
    code: 0,
  },
  'one review on the head by the login of Codex as a user': {
    out: JSON.stringify([[review({ ...CODEX, type: 'User' })]]),
    code: 0,
  },
  'one review on the head by the login of Codex with another id': {
    out: JSON.stringify([[review({ ...CODEX, id: 1 })]]),
    code: 0,
  },
  'one review on the head by the login of Codex with its id as text': {
    out: JSON.stringify([[review({ ...CODEX, id: String(CODEX.id) })]]),
    code: 0,
  },
  // JSON written by hand: Python reads 199175422.0 as a float equal to the id, of another type.
  'one review on the head by the login of Codex with its id as a decimal number': {
    out: JSON.stringify([[review(CODEX)]]).replace(`"id":${CODEX.id}`, `"id":${CODEX.id}.0`),
    code: 0,
  },
  'a review without its account': { out: JSON.stringify([[{ commit_id: HEAD }]]), code: 0 },
  'what is not JSON': { out: 'a secret word', code: 0 },
  'pages that are not lists': { out: JSON.stringify([{}]), code: 0 },
  'with gh ending in failure': { out: '[[]]', code: 1 },
  'with no gh installed': null,
};

interface Read {
  code: number | null;
  outputs: string;
  err: string;
  args: string[] | undefined;
  env: string | undefined;
}

/** Runs receipt.py as the step `Read the fields of the receipt` runs it, with a gh of the scenario first on PATH. */
function readFields(
  world: World,
  argv: string[],
  env: Record<string, string>,
  github: { out: string; code: number } | null = GITHUB['none']!,
): Read {
  const dir = newDir(world, 'aos-receipt-');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  if (github !== null) {
    writeFileSync(join(dir, 'answer'), github.out);
    writeFileSync(
      join(bin, 'gh'),
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" > "${dir}/args"`,
        `/usr/bin/env > "${dir}/env"`,
        `/bin/cat "${dir}/answer"`,
        `exit ${github.code}`,
        '',
      ].join('\n'),
    );
    chmodSync(join(bin, 'gh'), 0o755);
  }
  writeFileSync(join(dir, 'output'), '');
  const python = spawnSync('/bin/sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
  const ran = spawnSync(python, ['-I', READER, ...argv], {
    encoding: 'utf8',
    env: {
      // The directory of the scenario alone: a gh of the host is never found.
      PATH: bin,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_OUTPUT: join(dir, 'output'),
      PR: '7',
      HEAD_SHA: HEAD,
      GH_TOKEN: 'token-of-the-job',
      REVIEW: ANSWERS['that approves']!,
      VERDICT: 'approve',
      ...INPUTS['said to be whole'],
      ...env,
    },
  });
  const file = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : undefined;
  return {
    code: ran.status,
    outputs: readFileSync(join(dir, 'output'), 'utf8'),
    err: ran.stderr,
    args: file('args')?.trimEnd().split('\n'),
    env: file('env'),
  };
}

Given('the reader of the fields of the receipt', function () {
  assert.ok(existsSync(READER), 'no .github/claude-review/receipt.py');
});

When(
  'it reads an answer {string} for an input {string}, the publisher having written the verdict {string}',
  function (name: string, input: string, verdict: string) {
    const given = ANSWERS[name];
    const said = INPUTS[input];
    assert.ok(given !== undefined && said !== undefined, `no answer "${name}" or input "${input}"`);
    this.state['fields'] = readFields(this, ['fields'], { REVIEW: given, VERDICT: verdict, ...said });
  },
);

Then('it exits {int} and writes {string}', function (code: number, outputs: string) {
  const read = stored<Read>(this, 'fields');
  assert.deepEqual({ code: read.code, outputs: read.outputs }, { code, outputs: lines(outputs) });
  if (code !== 0) assert.match(read.err, /^refused: /);
});

Then('called with another word than fields, it exits 2 and writes nothing', function () {
  for (const argv of [[], ['render'], ['post'], ['fields', 'fields']]) {
    const read = readFields(this, argv, {});
    assert.deepEqual(
      { code: read.code, outputs: read.outputs, args: read.args },
      {
        code: 2,
        outputs: '',
        args: undefined,
      },
    );
  }
});

/** The verdict publish.py writes for an answer and an input, as the job `Claude review verdict` runs it. */
function published(world: World, review: string, input: Record<string, string>): string {
  const dir = newDir(world, 'aos-receipt-publish-');
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(dir, 'output'), '');
  writeFileSync(join(dir, 'summary'), '');
  const ran = spawnSync('python3', ['-I', PUBLISHER, 'post'], {
    encoding: 'utf8',
    env: {
      PATH: `${join(dir, 'bin')}:${process.env['PATH'] ?? ''}`,
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_RUN_ID: '42',
      ROUND: '1',
      CAP: '3',
      HEAD_SHA: HEAD,
      REVIEW: review,
      PR: '7',
      GH_TOKEN: 'token-of-the-job',
      GITHUB_OUTPUT: join(dir, 'output'),
      GITHUB_STEP_SUMMARY: join(dir, 'summary'),
      ...input,
    },
  });
  assert.equal(ran.status, 0, ran.stderr);
  return readFileSync(join(dir, 'output'), 'utf8')
    .replace(/^verdict=/, '')
    .trimEnd();
}

Then(
  'for each answer the publisher posts, the reader of the fields accepts the verdict the publisher wrote, and no other',
  function () {
    let seen = 0;
    for (const [name, review] of Object.entries(ANSWERS)) {
      for (const input of Object.values(INPUTS)) {
        const verdict = published(this, review, input);
        if (verdict === '') continue; // A refused answer: no verdict, no step of a verdict, no receipt.
        seen += 1;
        const other = verdict === 'approve' ? 'block' : 'approve';
        assert.equal(
          readFields(this, ['fields'], { REVIEW: review, VERDICT: verdict, ...input }).code,
          0,
          name,
        );
        assert.equal(
          readFields(this, ['fields'], { REVIEW: review, VERDICT: other, ...input }).code,
          2,
          name,
        );
      }
    }
    assert.ok(seen >= 6, 'too few answers gave a verdict');
  },
);

When('it counts the Codex reviews of the head where GitHub answers {}', function (reviews: string) {
  assert.ok(reviews in GITHUB, `no answer of GitHub named "${reviews}"`);
  this.state['fields'] = readFields(this, ['fields'], {}, GITHUB[reviews]);
});

Then('the count of Codex reviews written is {string}', function (codex: string) {
  const read = stored<Read>(this, 'fields');
  assert.deepEqual(
    { code: read.code, outputs: read.outputs, err: read.err },
    { code: 0, outputs: `blockers=0\nnotes=0\ncodex=${codex}\n`, err: '' },
  );
});

Then(
  'gh was called exactly {string}, with the token and no other variable of the job',
  function (args: string) {
    const read = stored<Read>(this, 'fields');
    assert.deepEqual(read.args, args.split(' '));
    const names = (read.env ?? '')
      .split('\n')
      .map((line) => line.split('=')[0] ?? '')
      .filter((name) => /^[A-Z_]+$/.test(name));
    assert.ok(
      (read.env ?? '').includes('GH_TOKEN=token-of-the-job\n'),
      'gh was not given the token of the job',
    );
    // What a shell adds to its own environment (PWD, SHLVL, _), and the four the reader gives.
    const given = new Set(['PATH', 'GH_TOKEN', 'GH_CONFIG_DIR', 'GH_PROMPT_DISABLED', 'PWD', 'SHLVL', '_']);
    assert.deepEqual(
      names.filter((name) => !given.has(name)),
      [],
      'gh was given a variable of the job',
    );
  },
);

const WRONG: Record<string, Record<string, string>> = {
  'the pull request is not a number': { PR: '7; rm' },
  'the head is not a commit': { HEAD_SHA: 'main' },
  'the repository is not an owner and a name': { GITHUB_REPOSITORY: 'o/r/../x' },
};

Then('the count is unread, and gh is never called, when {}', function (wrong: string) {
  const env = WRONG[wrong];
  assert.ok(env !== undefined, `no wrong value named "${wrong}"`);
  const read = readFields(this, ['fields'], env, GITHUB['one review of Codex on the head']!);
  assert.deepEqual(
    { code: read.code, outputs: read.outputs, args: read.args },
    { code: 0, outputs: 'blockers=0\nnotes=0\ncodex=unread\n', args: undefined },
  );
});

// ---------------------------------------------------------------------------------------------------------------
// The job `attest` of claude-review.yml.

interface Step {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  'continue-on-error'?: unknown;
  'timeout-minutes'?: unknown;
}
interface Job {
  name?: string;
  needs?: unknown;
  if?: string;
  'runs-on'?: unknown;
  'timeout-minutes'?: unknown;
  permissions?: unknown;
  outputs?: Record<string, string>;
  steps?: Step[];
  [key: string]: unknown;
}
const jobsOf = (yaml: string): Record<string, Job> => (parse(yaml) as { jobs: Record<string, Job> }).jobs;
const stepOf = (yaml: string, job: string, name: string): Step => {
  const step = (jobsOf(yaml)[job]?.steps ?? []).find((candidate) => candidate.name === name);
  assert.ok(step !== undefined, `no step "${name}" in the job ${job}`);
  return step;
};

interface Written {
  status: number | null;
  subject: string | undefined;
  predicate: string | undefined;
}

/** Runs the step that writes the receipt as GitHub runs a step (bash -e), with the variables of a runner. */
function writeReceipt(world: World, yaml: string, fields: Record<string, string>): Written {
  const run = stepOf(yaml, 'attest', 'Write the receipt').run;
  assert.ok(run !== undefined, 'the step that writes the receipt runs nothing');
  const dir = newDir(world, 'aos-review-receipt-');
  const ran = spawnSync('bash', ['-e', '-c', run], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '',
      RUNNER_TEMP: dir,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_RUN_ID: '81',
      GITHUB_RUN_ATTEMPT: '3',
      ...fields,
    },
  });
  const file = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : undefined;
  return { status: ran.status, subject: file('review-receipt.json'), predicate: file('review-verdict.json') };
}

const HEADS: Record<string, string> = { head: HEAD, short: '1111111' };

When(
  'its job attest writes the receipt of run 81, attempt 3, of the pull request {string} at the head {string} for the fields {string}, {string}, {string} and {string}',
  function (pr: string, head: string, verdict: string, blockers: string, notes: string, codex: string) {
    const sha = HEADS[head];
    assert.ok(sha !== undefined, `no head named "${head}"`);
    this.state['written'] = writeReceipt(this, text(this), {
      VERDICT: verdict,
      BLOCKERS: blockers,
      NOTES: notes,
      CODEX: codex,
      PR: pr,
      HEAD_SHA: sha,
    });
  },
);

const written = (world: World): Written => stored<Written>(world, 'written');

Then('the subject written is {string}', function (subject: string) {
  assert.equal(written(this).status, 0);
  assert.equal(written(this).subject, subject);
});

Then('the predicate written is {string}', function (predicate: string) {
  assert.equal(written(this).predicate, predicate);
});

Then('its job attest writes no receipt, and its step fails', function () {
  assert.deepEqual(written(this), { status: 1, subject: undefined, predicate: undefined });
});

Then(
  'its job attest reports, for the outcomes {string} and {string}, {string}',
  function (writtenOutcome: string, attested: string, warning: string) {
    const step = stepOf(text(this), 'attest', 'Report a receipt that was not attested');
    assert.deepEqual(step.env, {
      WRITTEN: '${{ steps.write.outcome }}',
      ATTESTED: '${{ steps.attest.outcome }}',
    });
    const ran = spawnSync('bash', ['-e', '-c', step.run ?? 'false'], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', WRITTEN: writtenOutcome, ATTESTED: attested },
    });
    assert.deepEqual(
      { code: ran.status, out: ran.stdout },
      { code: 0, out: warning === '' ? '' : `${warning}\n` },
    );
  },
);

/** The job `attest` as the receipt requires it; the isolation of its steps is the rule of the two times, below. */
function assertAttestJob(yaml: string): void {
  const jobs = jobsOf(yaml);
  const job = jobs['attest'];
  assert.ok(job !== undefined, 'no job attest');
  const { steps = [], ...rest } = job;
  assert.deepEqual(rest, {
    name: 'Claude review receipt',
    needs: ['budget', 'publish'],
    if: "needs.publish.outputs.verdict != ''",
    'runs-on': 'ubuntu-24.04',
    'timeout-minutes': 10,
    permissions: { 'id-token': 'write', attestations: 'write' },
  });
  assert.deepEqual(
    steps.map((step) => step.name),
    ['Write the receipt', 'Attest the receipt', 'Report a receipt that was not attested'],
  );
  const [write, attest] = steps as [Step, Step, Step];
  const plain = (step: Step) =>
    Object.fromEntries(
      Object.entries(step).filter(([key]) => key !== 'continue-on-error' && key !== 'timeout-minutes'),
    );
  assert.deepEqual(Object.keys(plain(write)).sort(), ['env', 'id', 'name', 'run']);
  assert.equal(write.id, 'write');
  assert.deepEqual(write.env, {
    VERDICT: '${{ needs.publish.outputs.verdict }}',
    BLOCKERS: '${{ needs.publish.outputs.blockers }}',
    NOTES: '${{ needs.publish.outputs.notes }}',
    CODEX: '${{ needs.publish.outputs.codex }}',
    PR: '${{ needs.budget.outputs.pr }}',
    HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
  });
  assert.ok(!(write.run ?? '').includes('${{'), 'the receipt is written from an expression in the script');
  assert.deepEqual(plain(attest), {
    name: 'Attest the receipt',
    id: 'attest',
    if: "steps.write.outcome == 'success'",
    uses: ATTEST,
    with: {
      'subject-path': '${{ runner.temp }}/review-receipt.json',
      'predicate-type': VERDICT_PREDICATE,
      'predicate-path': '${{ runner.temp }}/review-verdict.json',
      'create-storage-record': false,
    },
  });
  const block = yaml.slice(yaml.indexOf('\n  attest:\n'));
  assert.ok(!/\bsecrets\./.test(block), 'the job attest names a secret');
  assert.ok(!/actions\/checkout/.test(block), 'the job attest checks out the repository');
  assert.ok(!/needs\.review\./.test(block), 'the job attest reads the answer of the reviewer');
}

/** The step of the job `publish` that reads the fields of the receipt, last, after the two steps of the verdict. */
function assertFieldsStep(yaml: string): void {
  const publish = jobsOf(yaml)['publish'];
  assert.ok(publish !== undefined, 'no job publish');
  assert.deepEqual(publish.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.deepEqual(publish.outputs, {
    verdict: '${{ steps.publish.outputs.verdict }}',
    blockers: '${{ steps.fields.outputs.blockers }}',
    notes: '${{ steps.fields.outputs.notes }}',
    codex: '${{ steps.fields.outputs.codex }}',
  });
  const steps = publish.steps ?? [];
  assert.deepEqual(
    steps.slice(-3).map((step) => step.name),
    ['Verdict approve', 'Verdict block', 'Read the fields of the receipt'],
  );
  const { 'continue-on-error': _isolated, ...fields } = steps.at(-1)!;
  assert.deepEqual(fields, {
    name: 'Read the fields of the receipt',
    id: 'fields',
    if: "steps.publish.outputs.verdict != ''",
    'timeout-minutes': 2,
    env: {
      REVIEW: '${{ needs.review.outputs.review }}',
      VERDICT: '${{ steps.publish.outputs.verdict }}',
      INPUT_COMPLETE: '${{ needs.review.outputs.input_complete }}',
      INPUT_CUT: '${{ needs.review.outputs.input_cut }}',
      GH_TOKEN: '${{ github.token }}',
      PR: '${{ needs.budget.outputs.pr }}',
      HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
    },
    run: 'python3 -I review-config/.github/claude-review/receipt.py fields',
  });
}

Then('its job attest is as the receipt requires', function () {
  assertAttestJob(text(this));
  assertFieldsStep(text(this));
});

const swap =
  (from: string, to: string) =>
  (yaml: string): string => {
    assert.equal(yaml.split(from).length, 2, `expected one occurrence of ${JSON.stringify(from)}`);
    return yaml.replace(from, () => to);
  };
const ATTEST_HEAD = '    name: Claude review receipt\n';
const ATTEST_RIGHTS = '      id-token: write\n      attestations: write\n';

const ATTEST_BREAKS: Record<string, (yaml: string) => string> = {
  'may also read the contents': swap(ATTEST_RIGHTS, `${ATTEST_RIGHTS}      contents: read\n`),
  'may also read the pull requests': swap(ATTEST_RIGHTS, `${ATTEST_RIGHTS}      pull-requests: read\n`),
  'checks out the repository': swap(
    '      - name: Write the receipt\n',
    '      - name: Checkout\n        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n' +
      '      - name: Write the receipt\n',
  ),
  'attests with an action named by a tag': swap(`uses: ${ATTEST} # v4.2.2`, 'uses: actions/attest@v4'),
  'attests another type of receipt': swap(
    `predicate-type: ${VERDICT_PREDICATE}`,
    `predicate-type: ${RECEIPT_PREDICATE}`,
  ),
  'attests another file as the subject': swap(
    'subject-path: ${{ runner.temp }}/review-receipt.json',
    'subject-path: ${{ runner.temp }}/review-verdict.json',
  ),
  'names a secret': swap(
    '          HEAD_SHA: ${{ github.event.workflow_run.head_sha }}\n        run: |\n          python3 -I - "$RUNNER_TEMP"',
    '          HEAD_SHA: ${{ github.event.workflow_run.head_sha }}\n          KEY: ${{ secrets.CLAUDE_REVIEW_WORKSPACE_ID }}\n        run: |\n          python3 -I - "$RUNNER_TEMP"',
  ),
  'writes the receipt from an expression in its script': swap(
    'verdict = said("VERDICT", r"approve|block")',
    'verdict = "${{ needs.publish.outputs.verdict }}"',
  ),
  'reads the answer of the reviewer': swap(
    '          CODEX: ${{ needs.publish.outputs.codex }}\n',
    '          CODEX: ${{ needs.publish.outputs.codex }}\n          REVIEW: ${{ needs.review.outputs.review }}\n',
  ),
  'runs when the publisher wrote no verdict': swap(
    `${ATTEST_HEAD}    needs: [budget, publish]\n    if: needs.publish.outputs.verdict != ''\n`,
    `${ATTEST_HEAD}    needs: [budget, publish]\n    if: always()\n`,
  ),
  'does not wait for the publisher': swap(
    `${ATTEST_HEAD}    needs: [budget, publish]\n`,
    `${ATTEST_HEAD}    needs: [budget]\n`,
  ),
  'attests a receipt that was not written': swap("        if: steps.write.outcome == 'success'\n", ''),
  'has a step more': swap(
    '      - name: Report a receipt that was not attested\n',
    "      - name: Say it\n        run: 'true'\n      - name: Report a receipt that was not attested\n",
  ),
  'runs without a time limit': swap(
    '    timeout-minutes: 10 # source: operational cap; the three steps are bounded below.\n',
    '',
  ),
  'names an environment': swap(ATTEST_HEAD, `${ATTEST_HEAD}    environment: review\n`),
};

Then('a copy of it whose job attest {} is not as the receipt requires', function (kind: string) {
  const breakIt = ATTEST_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken job attest named "${kind}"`);
  assertAttestJob(text(this));
  const broken = breakIt(text(this));
  parse(broken);
  assert.throws(() => assertAttestJob(broken), assert.AssertionError);
});

const FIELDS_STEP = '      - name: Read the fields of the receipt\n';
const FIELDS_BREAKS: Record<string, (yaml: string) => string> = {
  'runs before the steps of the verdict': (yaml) => {
    const start = yaml.indexOf('      # The tally by severity of the answer');
    const end = yaml.indexOf('\n  # The receipt of the verdict, signed');
    const step = yaml.slice(start, end + 1);
    return swap(
      '      - name: Verdict approve\n',
      `${step}      - name: Verdict approve\n`,
    )(yaml.slice(0, start) + yaml.slice(end + 1));
  },
  'is not told the verdict the publisher wrote': swap(
    '          VERDICT: ${{ steps.publish.outputs.verdict }}\n',
    '          VERDICT: approve\n',
  ),
  'runs another script': swap(
    'run: python3 -I review-config/.github/claude-review/receipt.py fields',
    'run: python3 -I review-config/.github/claude-review/publish.py fields',
  ),
  'runs when the publisher wrote no verdict': swap(
    `${FIELDS_STEP}        id: fields\n        if: steps.publish.outputs.verdict != ''\n`,
    `${FIELDS_STEP}        id: fields\n        if: always()\n`,
  ),
  'runs without a time limit': swap(
    '        continue-on-error: true\n        timeout-minutes: 2\n        env:\n          REVIEW:',
    '        continue-on-error: true\n        env:\n          REVIEW:',
  ),
};

Then('a copy of it whose reader of the fields {} is not as the receipt requires', function (kind: string) {
  const breakIt = FIELDS_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken reader of the fields named "${kind}"`);
  assertFieldsStep(text(this));
  const broken = breakIt(text(this));
  parse(broken);
  assert.throws(() => assertFieldsStep(broken), assert.AssertionError);
});

// ---------------------------------------------------------------------------------------------------------------
// The two times: the three isolated steps against VERDICT_ENFORCED.

const ISOLATED: [string, string][] = [
  ['publish', 'Read the fields of the receipt'],
  ['attest', 'Write the receipt'],
  ['attest', 'Attest the receipt'],
];
const ENFORCED = /^ {10}VERDICT_ENFORCED = (True|False)$/gm;

/**
 * claude-review.yml isolates the three steps of the receipt, each bounded in time, if and only if the resolver of
 * the same tree does not require the receipt; no other key `continue-on-error` is in the file.
 */
function assertTimes(review: string, resolver: string): void {
  const words = [...resolver.matchAll(ENFORCED)].map((match) => match[1]);
  assert.equal(
    words.length,
    1,
    'the resolver does not say once whether it requires the receipt of the review',
  );
  const observed = words[0] === 'False';
  const isolations = ISOLATED.map(([job, name]) => stepOf(review, job, name)['continue-on-error']);
  assert.deepEqual(
    isolations,
    ISOLATED.map(() => (observed ? true : undefined)),
    'the steps of the receipt must be isolated exactly while the receipt of the review is not required',
  );
  assert.equal(
    review.match(/^ *continue-on-error:/gm)?.length ?? 0,
    observed ? ISOLATED.length : 0,
    'claude-review.yml lets a job or a step fail unseen',
  );
  for (const [job, name] of ISOLATED) {
    assert.equal(typeof stepOf(review, job, name)['timeout-minutes'], 'number', `${name} has no time limit`);
  }
}

const ISOLATION = '        continue-on-error: true\n';
const withoutIsolation =
  (count: number, skip = 0) =>
  (yaml: string): string => {
    let seen = 0;
    return yaml.replace(/        continue-on-error: true\n/g, (found) => {
      seen += 1;
      return seen > skip && seen <= skip + count ? '' : found;
    });
  };

const TIMES_STEPS: Record<string, (yaml: string) => string> = {
  'as committed': (yaml) => yaml,
  'none isolated': withoutIsolation(3),
  'with the fields alone isolated': withoutIsolation(2, 1),
  'with the fields not isolated': withoutIsolation(1),
  'with the writing not isolated': withoutIsolation(1, 1),
  'with the attestation not isolated': withoutIsolation(1, 2),
  'with the attestation isolated by a condition': swap(
    `        if: steps.write.outcome == 'success'\n${ISOLATION}`,
    "        if: steps.write.outcome == 'success'\n        continue-on-error: ${{ github.run_attempt == 1 }}\n",
  ),
  'with the attestation unbounded in time': swap(`${ISOLATION}        timeout-minutes: 5\n`, ISOLATION),
  'with the job attest isolated as well': swap(ATTEST_HEAD, `${ATTEST_HEAD}    continue-on-error: true\n`),
  'with a step of the verdict isolated as well': swap(
    '      - name: Verdict approve\n',
    `      - name: Verdict approve\n${ISOLATION}`,
  ),
};
const TIMES_RESOLVERS: Record<string, (yaml: string) => string> = {
  'as committed': (yaml) => yaml,
  'that requires the receipt': swap('VERDICT_ENFORCED = False', 'VERDICT_ENFORCED = True'),
  'that names no time': swap('VERDICT_ENFORCED = False', 'VERDICT_ENFORCED = None'),
};

Then(
  'its steps of the receipt {string} with the resolver {string} are {string}',
  function (steps: string, resolver: string, held: string) {
    const editSteps = TIMES_STEPS[steps];
    const editResolver = TIMES_RESOLVERS[resolver];
    assert.ok(editSteps !== undefined && editResolver !== undefined, `no pair "${steps}", "${resolver}"`);
    const review = editSteps(text(this));
    const read = editResolver(committed('pipeline-after-merge.yml'));
    parse(review);
    parse(read);
    if (held === 'accepted') return assertTimes(review, read);
    assert.equal(held, 'refused');
    assert.notEqual(review + read, text(this) + committed('pipeline-after-merge.yml'));
    assert.throws(() => assertTimes(review, read), assert.AssertionError);
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The resolver of pipeline-after-merge.yml.

const RUN_ID = 61;
const ATTEMPT = 2;
const SUBJECT = { head_sha: HEAD, pull_request: 7, repository: 'o/r', run_attempt: ATTEMPT, run_id: RUN_ID };
const SUBJECT_BYTES = JSON.stringify(SUBJECT);
const INVOCATION = `https://github.com/o/r/actions/runs/${RUN_ID}/attempts/${ATTEMPT}`;
const APPROVED = { ...SUBJECT, verdict: 'approve', severity: { blocker: 0, note: 1 }, codex: 1 };
const BLOCKED = { ...SUBJECT, verdict: 'block', severity: { blocker: 2, note: 0 }, codex: 1 };

const receipt = (
  change: { signer?: string; invocation?: string; type?: string; predicate?: unknown } = {},
): unknown =>
  verifiedAttestation(
    change.type ?? VERDICT_PREDICATE,
    'predicate' in change ? change.predicate : APPROVED,
    change.signer ?? SIGNER,
    change.invocation ?? INVOCATION,
  );
const said = (predicate: unknown) => [receipt({ predicate })];
const { codex: _codex, ...WITHOUT_CODEX } = APPROVED;

/** What the verification answers, by the name the scenarios give the receipt; a string is raw JSON. */
type Verdict = { results: unknown } | { raw: string } | { refuse: string } | { crash: string };
const RECEIPTS: Record<string, Verdict> = {
  'signed by the file of main': { results: [receipt()] },
  'signed by the file of main, after another one': {
    results: [receipt({ invocation: `https://github.com/o/r/actions/runs/${RUN_ID}/attempts/1` }), receipt()],
  },
  'one whose Codex count was unread': { results: said({ ...APPROVED, codex: null }) },
  'one that says block': { results: said(BLOCKED) },
  absent: { refuse: 'gh attestation verify refused the receipt' },
  'a verification that breaks': { crash: 'the verification broke' },
  'signed by the copy of the pull request': {
    results: [
      receipt({ signer: 'https://github.com/o/r/.github/workflows/claude-review.yml@refs/pull/7/merge' }),
    ],
  },
  'signed by the file of a branch': {
    results: [
      receipt({ signer: 'https://github.com/o/r/.github/workflows/claude-review.yml@refs/heads/feature' }),
    ],
  },
  'signed by claude.yml of main': {
    results: [receipt({ signer: 'https://github.com/o/r/.github/workflows/claude.yml@refs/heads/main' })],
  },
  'signed by the file of main in another repository': {
    results: [
      receipt({ signer: 'https://github.com/o/fork/.github/workflows/claude-review.yml@refs/heads/main' }),
    ],
  },
  'that of another run': {
    results: [receipt({ invocation: 'https://github.com/o/r/actions/runs/62/attempts/2' })],
  },
  'that of an earlier attempt': {
    results: [receipt({ invocation: `https://github.com/o/r/actions/runs/${RUN_ID}/attempts/1` })],
  },
  'of the type of the gate': { results: [receipt({ type: RECEIPT_PREDICATE })] },
  'that of another head': { results: said({ ...APPROVED, head_sha: OLDER }) },
  'that of another pull request': { results: said({ ...APPROVED, pull_request: 8 }) },
  'that of another repository': { results: said({ ...APPROVED, repository: 'o/fork' }) },
  // JSON written by hand: a script of JavaScript writes 61.0 as 61, and Python reads 61.0 as a float equal to 61.
  'whose run is written as a decimal number': {
    raw: JSON.stringify([receipt()]).replace(`"run_id":${RUN_ID}`, `"run_id":${RUN_ID}.0`),
  },
  'whose pull request is written as text': { results: said({ ...APPROVED, pull_request: '7' }) },
  'with a field more': { results: said({ ...APPROVED, approved: true }) },
  'without its Codex count': { results: said(WITHOUT_CODEX) },
  'that approves and counts a blocker': {
    results: said({ ...APPROVED, severity: { blocker: 1, note: 0 } }),
  },
  'whose verdict is another word': { results: said({ ...APPROVED, verdict: 'merge' }) },
  'whose severity holds a third level': {
    results: said({ ...APPROVED, severity: { blocker: 0, note: 1, nit: 0 } }),
  },
  'whose severity is not an object': { results: said({ ...APPROVED, severity: [0, 1] }) },
  'whose blockers are a truth value': {
    results: said({ ...BLOCKED, severity: { blocker: true, note: 0 } }),
  },
  'with more blockers than the shape holds': {
    results: said({ ...BLOCKED, severity: { blocker: 21, note: 0 } }),
  },
  'with a negative count of notes': { results: said({ ...APPROVED, severity: { blocker: 0, note: -1 } }) },
  'with more notes than the shape holds': {
    results: said({ ...APPROVED, severity: { blocker: 0, note: 4 } }),
  },
  'whose Codex count is a word': { results: said({ ...APPROVED, codex: 'unread' }) },
  'whose Codex count is negative': { results: said({ ...APPROVED, codex: -1 }) },
  'whose Codex count is above the bound': { results: said({ ...APPROVED, codex: 1000 }) },
  'whose predicate is a list': { results: said([APPROVED]) },
  'without its certificate': {
    results: [
      { verificationResult: { statement: { predicateType: VERDICT_PREDICATE, predicate: APPROVED } } },
    ],
  },
  'whose verification is not an object': { results: [{ verificationResult: 'verified' }] },
  'an empty list': { results: [] },
  'not a list': { results: receipt() },
  'a list of words': { results: ['verified'] },
};

const OPEN_PR = {
  number: 7,
  state: 'open',
  draft: false,
  title: 'a change',
  labels: [],
  created_at: '2026-12-01T09:00:00Z',
  user: { login: 'someone', type: 'User' },
  head: { sha: HEAD, repo: { full_name: 'o/r' } },
  base: { ref: 'main', repo: { full_name: 'o/r' } },
};
export const page = (path: string) =>
  `GET /repos/o/r${path}${path.includes('?') ? '&' : '?'}per_page=100&page=1`;
const reviewRun = (id: number, attempt: number | null) => ({
  id,
  path: '.github/workflows/claude-review.yml',
  event: 'workflow_run',
  head_branch: 'main',
  head_sha: '9'.repeat(40),
  display_title: `PR Review feature ${HEAD}`,
  conclusion: 'success',
  ...(attempt === null ? {} : { run_attempt: attempt }),
});
const verdictJobs = (step: string) => ({
  jobs: [
    {
      name: 'Claude review verdict',
      steps: ['Verdict approve', 'Verdict block'].map((name) => ({
        name,
        conclusion: name === step ? 'success' : 'skipped',
      })),
    },
  ],
});
const STEPS: Record<string, string> = { approves: 'Verdict approve', blocks: 'Verdict block' };

/**
 * The answers of GitHub for pull request 7 at its head: an earlier review run of the head that approved (60), then
 * the run that decides (61), listed in that order, and a merge GitHub confirms.
 */
function answersFor(step: string, attempt: number | null): Record<string, unknown> {
  const name = STEPS[step];
  assert.ok(name !== undefined, `no step named "${step}"`);
  return {
    [page(
      '/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z',
    )]: { workflow_runs: [reviewRun(60, 1), reviewRun(RUN_ID, attempt)] },
    [page('/actions/runs/60/jobs')]: verdictJobs('Verdict approve'),
    [page(`/actions/runs/${RUN_ID}/jobs`)]: verdictJobs(name),
    // The approval of the owner, which the merge needs beside the verdict (journal, §404).
    [page('/pulls/7/reviews')]: [
      { id: 70, user: { login: 'o', type: 'User' }, state: 'APPROVED', commit_id: HEAD },
    ],
    'PUT /repos/o/r/pulls/7/merge': { merged: true, sha: MERGED },
    'GET /repos/o/r/pulls/7': { ...OPEN_PR, merged: true, merge_commit_sha: MERGED },
  };
}

export interface Case {
  required: boolean;
  answers: Record<string, unknown>;
  verdict: Verdict;
}
export interface Ended {
  code: number;
  out: string;
  err: string;
  outputs: string;
  calls: unknown[];
}

/**
 * Runs main() of the resolver once per case, in one process: the source run and the pull request are given, the
 * client of GitHub answers from the case and records each call, and the verification records what it is asked for
 * and answers as the case says. `required` sets VERDICT_ENFORCED, the one word the second time changes.
 */
const DRIVER = [
  'import contextlib, io, json, os, sys, tempfile',
  'ns = {"__name__": "resolver_scenario"}',
  'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
  'pr = {"number": 7, "state": "open", "draft": False, "title": "a change", "labels": [],',
  '      "created_at": "2026-12-01T09:00:00Z", "user": {"login": "someone", "type": "User"},',
  '      "head": {"sha": "1" * 40, "repo": {"full_name": "o/r"}},',
  '      "base": {"ref": "main", "repo": {"full_name": "o/r"}}}',
  'ns["_source_run"] = lambda *_: {"head_sha": "1" * 40}',
  'ns["_pull_request"] = lambda *_: (7, pr)',
  'ended = []',
  'enforced = ns["VERDICT_ENFORCED"]',
  'for case in json.loads(sys.stdin.read()):',
  '    calls = []',
  '    class Scripted:',
  '        records = ns["GitHub"].records',
  '        def __init__(self, _token=None):',
  '            pass',
  '        def request(self, method, path, body=None):',
  '            calls.append(["github", method, path])',
  '            key = method + " " + path',
  '            if key not in case["answers"]:',
  '                raise ns["PostMergeError"]("the scenario answers no " + key)',
  '            return case["answers"][key]',
  '    def verify(path, identity, predicate_type="gate"):',
  '        calls.append(["verify", open(path, encoding="utf-8").read(), identity, predicate_type])',
  '        verdict = case["verdict"]',
  '        if "refuse" in verdict:',
  '            raise ns["PostMergeError"](verdict["refuse"])',
  '        if "crash" in verdict:',
  '            raise RuntimeError(verdict["crash"])',
  '        return json.loads(verdict["raw"]) if "raw" in verdict else verdict["results"]',
  '    ns["GitHub"] = Scripted',
  '    ns["gh_attestation_verify"] = verify',
  '    ns["VERDICT_ENFORCED"] = True if case["required"] else enforced',
  '    with tempfile.NamedTemporaryFile("r", suffix=".out") as output:',
  '        os.environ["GITHUB_OUTPUT"] = output.name',
  '        out, err = io.StringIO(), io.StringIO()',
  '        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):',
  '            code = ns["main"]()',
  '        ended.append({"code": code, "out": out.getvalue(), "err": err.getvalue(),',
  '                      "outputs": output.read(), "calls": calls})',
  'print(json.dumps(ended))',
].join('\n');

export function resolveAll(resolver: string, cases: Case[]): Ended[] {
  const dir = mkdtempSync(join(tmpdir(), 'aos-verdict-resolver-'));
  try {
    const source = join(dir, 'resolver.py');
    const event = join(dir, 'event.json');
    writeFileSync(source, resolverSource(resolver));
    writeFileSync(event, '{}');
    const ran = spawnSync('python3', ['-c', DRIVER, source], {
      encoding: 'utf8',
      input: JSON.stringify(cases),
      env: {
        PATH: process.env['PATH'] ?? '',
        GITHUB_EVENT_NAME: 'workflow_run',
        GITHUB_EVENT_PATH: event,
        GITHUB_REPOSITORY: 'o/r',
        GH_TOKEN: 't',
      },
    });
    assert.equal(ran.status, 0, ran.stderr);
    return JSON.parse(ran.stdout) as Ended[];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const MODES: Record<string, boolean> = { 'as committed': false, required: true };
export const caseOf = (mode: string, step: string, receiptName: string, attempt?: number | null): Case => {
  const required = MODES[mode];
  const verdict = RECEIPTS[receiptName];
  assert.ok(required !== undefined && verdict !== undefined, `no mode "${mode}" or receipt "${receiptName}"`);
  return { required, answers: answersFor(step, attempt === undefined ? ATTEMPT : attempt), verdict };
};

/** The calls of a resolution: the runs of the head, the verdict of each, then the receipt of the run that decides. */
const ASKED = [
  [
    'github',
    'GET',
    page(
      '/actions/workflows/claude-review.yml/runs?event=workflow_run&branch=main&created=%3E%3D2026-12-01T09:00:00Z',
    ).slice(4),
  ],
  ['github', 'GET', page('/actions/runs/60/jobs').slice(4)],
  ['github', 'GET', page(`/actions/runs/${RUN_ID}/jobs`).slice(4)],
  ['verify', SUBJECT_BYTES, SIGNER, VERDICT_PREDICATE],
];
const MERGE = [
  ['github', 'GET', page('/pulls/7/reviews').slice(4)],
  ['github', 'PUT', '/repos/o/r/pulls/7/merge'],
  ['github', 'GET', '/repos/o/r/pulls/7'],
];

/** How a resolution ends, by the words of the scenarios. */
function expected(
  ends: string,
  word: string,
  required: boolean,
): Omit<Ended, 'calls'> & { calls: unknown[] } {
  const notice = `::notice title=Review receipt::${word}\n`;
  if (ends === 'merges') {
    return {
      code: 0,
      out: `${notice}PR #7: Test the confirmed protected merge commit; SHA ${MERGED}\n`,
      err: '',
      outputs: `tested_sha=${MERGED}\nrun_tests=true\npr_number=7\nreason=Test the confirmed protected merge commit\n`,
      calls: [...ASKED, ...MERGE],
    };
  }
  if (ends === 'holds') {
    return {
      code: 0,
      out: `${notice}::notice title=Merge not made::merge held: Claude review verdict is block\n`,
      err: '',
      outputs: '',
      calls: ASKED,
    };
  }
  assert.equal(ends, 'fails');
  assert.ok(required, 'only a resolver that requires the receipt fails on it');
  return { code: 1, out: '', err: `post-merge: ${word}\n`, outputs: '', calls: ASKED };
}

When(
  'its resolver, {string}, reads a review run of the head that {string} whose receipt is {string}',
  function (mode: string, step: string, receiptName: string) {
    const [ended] = resolveAll(text(this), [caseOf(mode, step, receiptName)]);
    this.state['resolved'] = { ended, required: MODES[mode] };
  },
);

When(
  'its resolver, {string}, reads a review run of the head that {string} without its attempt',
  function (mode: string, step: string) {
    const [ended] = resolveAll(text(this), [caseOf(mode, step, 'signed by the file of main', null)]);
    this.state['resolved'] = { ended, required: MODES[mode], unasked: true };
  },
);

const resolved = (world: World) =>
  stored<{ ended: Ended; required: boolean; unasked?: boolean }>(world, 'resolved');

Then(
  'it asked for the receipt of that run, that pull request and that head, signed by claude-review.yml of the default branch',
  function () {
    assert.deepEqual(resolved(this).ended.calls.slice(0, ASKED.length), ASKED);
  },
);

Then('the resolver {string} with {string}', function (ends: string, word: string) {
  const { ended, required, unasked } = resolved(this);
  const wanted = expected(ends, word, required);
  // A run that names no attempt is refused before any verification is asked for.
  const calls = unasked ? wanted.calls.filter((call) => (call as string[])[0] !== 'verify') : wanted.calls;
  assert.deepEqual(ended, { ...wanted, calls });
});

/** The rule of the review receipt, as the tables of the feature state it; a copy of the resolver that breaks it throws. */
const NO_RECEIPT = `the review run ${RUN_ID} has no receipt signed by .github/workflows/claude-review.yml of the default branch: `;
const UNBOUND = 'no receipt of the review binds this run, attempt, pull request and head';
const AGREES = `receipt of review run ${RUN_ID} attempt ${ATTEMPT} verified: approve, 0 blockers, 1 notes, Codex reviews of the head 1; agrees with the step`;
const RULE: [string, string, string, string, string][] = [
  ['as committed', 'approves', 'signed by the file of main', 'merges', `${AGREES}; observed, not required`],
  ['required', 'approves', 'signed by the file of main', 'merges', AGREES],
  ['required', 'approves', 'signed by the file of main, after another one', 'merges', AGREES],
  [
    'required',
    'approves',
    'one that says block',
    'fails',
    `the review run ${RUN_ID} signed block, its step says approve`,
  ],
  [
    'as committed',
    'approves',
    'absent',
    'merges',
    'refused (gh attestation verify refused the receipt); observed, not required',
  ],
  ['required', 'approves', 'absent', 'fails', `${NO_RECEIPT}gh attestation verify refused the receipt`],
  ...[
    'signed by the copy of the pull request',
    'signed by claude.yml of main',
    'that of an earlier attempt',
    'of the type of the gate',
    'that of another head',
    'whose run is written as a decimal number',
    'with a field more',
    'that approves and counts a blocker',
    'whose verdict is another word',
    'with more blockers than the shape holds',
    'with more notes than the shape holds',
    'whose Codex count is above the bound',
  ].map((name): [string, string, string, string, string] => [
    'required',
    'approves',
    name,
    'fails',
    `${NO_RECEIPT}${UNBOUND}`,
  ]),
];

function assertReviewReceiptRule(resolver: string): void {
  const ended = resolveAll(
    resolver,
    RULE.map(([mode, step, name]) => caseOf(mode, step, name)),
  );
  RULE.forEach(([mode, , name, ends, word], index) => {
    assert.deepEqual(ended[index], expected(ends, word, MODES[mode]!), `${mode}, ${name}`);
  });
}

const RESOLVER_BREAKS: Record<string, (yaml: string) => string> = {
  'that never asks for the receipt of the review': swap(
    '              _review_receipt(\n                  repository, next(run for run in runs if run["id"] == latest), head, pr.get("number"), verdict\n              )\n',
    '',
  ),
  "that asks for the receipt of the pull request's reference": swap(
    '{REVIEW_PATH}@refs/heads/{REVIEW_BRANCH}',
    '{REVIEW_PATH}@refs/pull/7/merge',
  ),
  'that asks for a receipt signed by another file': swap(
    'signer = f"https://github.com/{repository}/{REVIEW_PATH}@',
    'signer = f"https://github.com/{repository}/.github/workflows/claude.yml@',
  ),
  'that asks for the receipt of the gate': swap(
    'answers = verify(str(path), signer, VERDICT_PREDICATE)',
    'answers = verify(str(path), signer)',
  ),
  'that does not compare who signed': swap(
    '                  or certificate.get("subjectAlternativeName") != signer\n',
    '',
  ),
  'that does not compare the run and the attempt': swap(
    '                  or certificate.get("runInvocationURI") != where\n',
    '',
  ),
  'that does not compare the type of the receipt': swap(
    '                  statement.get("predicateType") != VERDICT_PREDICATE\n                  or ',
    '                  ',
  ),
  'that does not compare the fields of the subject': swap(
    '              if any(type(said[key]) is not type(value) or said[key] != value for key, value in subject.items()):\n                  return None\n',
    '',
  ),
  'that compares the fields of the subject without their type': swap(
    'type(said[key]) is not type(value) or said[key] != value',
    'said[key] != value',
  ),
  'that does not close the fields of the predicate': swap(
    'sorted(said) != sorted(VERDICT_FIELDS)',
    'not set(VERDICT_FIELDS) <= set(said)',
  ),
  'that accepts an approval that counts a blocker': swap(
    '                  and (said["verdict"] == "block" or severity["blocker"] == 0)\n',
    '',
  ),
  'that does not bound the blockers': swap(
    '_count(severity["blocker"], 20)',
    '_count(severity["blocker"], 10**9)',
  ),
  'that does not bound the notes': swap('_count(severity["note"], 3)', '_count(severity["note"], 10**9)'),
  'that does not bound the Codex count': swap('_count(said["codex"], 999)', '_count(said["codex"], 10**9)'),
  'that takes a verdict of any word': swap(
    'said["verdict"] in ("approve", "block")',
    'isinstance(said["verdict"], str)',
  ),
  'that reports a refused receipt when it is required': swap(
    '                  if VERDICT_ENFORCED:\n                      raise PostMergeError(',
    '                  if False:\n                      raise PostMergeError(',
  ),
  'that merges on a receipt that disagrees when it is required': swap(
    "                  require(agrees, f\"the review run {run['id']} signed {said['verdict']}, its step says {verdict}\")\n",
    '',
  ),
  'that requires the receipt before the second time': swap(
    'VERDICT_ENFORCED = False',
    'VERDICT_ENFORCED = True',
  ),
  'that reads the receipt of the first verdict': swap(
    'next(run for run in runs if run["id"] == latest)',
    'runs[0]',
  ),
};

Then('a copy of the resolver {} does not keep the rule of the review receipt', function (kind: string) {
  const breakIt = RESOLVER_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken resolver named "${kind}"`);
  assertReviewReceiptRule(text(this));
  const broken = breakIt(text(this));
  parse(broken);
  assert.throws(() => assertReviewReceiptRule(broken), assert.AssertionError);
});

/** Calls the real `gh_attestation_verify` with the type of the review, with a gh of the scenario alone on PATH. */
Then('its verification of the review receipt runs exactly:', function (table: DataTable) {
  const dir = newDir(this, 'aos-verdict-gh-');
  const argv = join(dir, 'argv');
  const subject = join(dir, 'review-receipt.json');
  writeFileSync(subject, SUBJECT_BYTES);
  writeFileSync(
    join(dir, 'gh'),
    ['#!/bin/sh', `for word in gh "$@"; do printf '%s\\n' "$word"; done > "${argv}"`, "printf '[]'", ''].join(
      '\n',
    ),
    { mode: 0o700 },
  );
  const source = join(dir, 'resolver.py');
  writeFileSync(source, resolverSource(text(this)));
  const python = spawnSync('/bin/sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
  const ran = spawnSync(
    python,
    [
      '-c',
      [
        'import json, os, sys',
        'ns = {"__name__": "resolver_scenario"}',
        'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
        'print(json.dumps(ns["gh_attestation_verify"](sys.argv[2], sys.argv[3], ns["VERDICT_PREDICATE"])))',
      ].join('\n'),
      source,
      subject,
      SIGNER,
    ],
    { encoding: 'utf8', env: { PATH: dir, GITHUB_REPOSITORY: 'o/r' } },
  );
  assert.deepEqual({ code: ran.status, out: ran.stdout }, { code: 0, out: '[]\n' }, ran.stderr);
  const recorded = readFileSync(argv, 'utf8').trimEnd().split('\n');
  assert.deepEqual(
    recorded.map((word) => (word === subject ? '<receipt>' : word)),
    table.raw().flat(),
  );
});

Then(
  'the resolver of pipeline-after-merge.yml rebuilds that subject, and reads that predicate as {string}',
  function (detail: string) {
    const { status, subject, predicate } = written(this);
    assert.equal(status, 0);
    const resolver = committed('pipeline-after-merge.yml');
    const dir = newDir(this, 'aos-verdict-rebuild-');
    const source = join(dir, 'resolver.py');
    writeFileSync(source, resolverSource(resolver));
    const run = { id: 81, run_attempt: 3 };
    const answers = [
      verifiedAttestation(
        VERDICT_PREDICATE,
        JSON.parse(predicate ?? 'null'),
        SIGNER,
        'https://github.com/o/r/actions/runs/81/attempts/3',
      ),
    ];
    const ran = spawnSync(
      'python3',
      [
        '-c',
        [
          'import json, os, sys',
          'ns = {"__name__": "resolver_scenario"}',
          'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
          'run = json.loads(os.environ["RUN"])',
          'print(ns["review_subject"]("o/r", run, "1" * 40, 7))',
          'ns["gh_attestation_verify"] = lambda *_: json.loads(os.environ["ANSWERS"])',
          'verdict = json.loads(os.environ["PREDICATE"])["verdict"]',
          'ns["_review_receipt"]("o/r", run, "1" * 40, 7, verdict)',
        ].join('\n'),
        source,
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'] ?? '',
          RUN: JSON.stringify(run),
          ANSWERS: JSON.stringify(answers),
          PREDICATE: predicate ?? 'null',
        },
      },
    );
    assert.deepEqual(
      { code: ran.status, out: ran.stdout, err: ran.stderr },
      {
        code: 0,
        out: `${subject}\n::notice title=Review receipt::${detail}; agrees with the step; observed, not required\n`,
        err: '',
      },
    );
  },
);
