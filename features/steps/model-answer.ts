/**
 * Steps of model-answer.feature: `.github/claude/answer.py` run as the workflows run it, on a file of the shape the
 * action writes, and the two publishers against a `gh` that keeps each comment. Nothing here reaches GitHub.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { REVIEWS, assertParts } from '../support/review-parts.js';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Then, When, stored } from './helpers.js';

const PROGRAM = '.github/claude/answer.py';
const CREDENTIAL = `${['sk', 'ant', 'api03'].join('-')}-AbCdEfGh123456`;
// source: what the REST API of GitHub answers to a longer comment, "body is too long (maximum is 65536 characters)".
const COMMENT_MAX = 65_536;

const folder = (world: ArchitectWorld): string => {
  const root = mkdtempSync(join(tmpdir(), 'aos-answer-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

/**
 * What the publisher of a review is given: how the jobs before it ended, the parts of the pull request, and the folder
 * with the answer about each, or that of each attempt. null is a session that failed: one that ends without an answer
 * hands an empty file over (.github/claude/answer.py).
 */
export const answersOf = (
  world: ArchitectWorld,
  ...answers: (string | null | readonly string[])[]
): { INPUT: string; SESSIONS: string; PARTS: string; ANSWERS: string } => {
  const root = folder(world);
  answers.forEach((given, index) => {
    const attempts = typeof given === 'string' ? [given] : (given ?? []);
    attempts.forEach((text, attempt) => writeFileSync(join(root, `${index + 1}-${attempt + 1}.json`), text));
  });
  return {
    INPUT: 'success',
    SESSIONS: answers.includes(null) ? 'failure' : 'success',
    PARTS: JSON.stringify(answers.map((_, index) => index + 1)),
    ANSWERS: root,
  };
};

const finding = (rank: number, description = `Finding number ${rank}. `.repeat(8).trim()) => ({
  file: `src/file-${rank}.ts`,
  line: rank,
  severity: 'HIGH',
  category: 'injection',
  description,
  exploit_scenario: 'The request reaches the shell.',
  recommendation: 'Pass the arguments as a list.',
  confidence: 0.9,
});
const many = (count: number) => Array.from({ length: count }, (_, index) => finding(index + 1));

const SESSIONS: Record<string, unknown[]> = {
  'a session that answers with 1000 findings': [{ structured_output: { findings: many(1000) } }],
  'a session without a structured output': [{ result: 'WALRUS' }],
  'a session whose answer quotes a credential': [{ structured_output: { cause: `WALRUS ${CREDENTIAL}` } }],
  'a session whose answer hides a credential in a key': [
    { structured_output: { claims: [{ [CREDENTIAL]: 1 }] } },
  ],
  'a session whose answer cuts a credential with a hidden character': [
    { structured_output: { cause: `WALRUS ${CREDENTIAL.slice(0, 9)}\u200b${CREDENTIAL.slice(9)}` } },
  ],
  'a session that answers twice': [
    { structured_output: { cause: 'one' } },
    { structured_output: { cause: 'two' } },
  ],
};
interface Kept {
  stdout: string;
  outputs: string;
  file: string;
}
When(/^(a session .+) hands its answer over$/, function (session: string) {
  const [, part, attempt = '1'] =
    /^a session that answers for part (\d+) in the attempt (\d+)$/.exec(session) ?? [];
  const results = part === undefined ? SESSIONS[session] : [{ structured_output: { part } }];
  assert.ok(results !== undefined, `no session named "${session}"`);
  const root = folder(this);
  const execution = join(root, 'claude-execution-output.json');
  const messages = results.map((result) => ({ type: 'result', subtype: 'success', ...(result as object) }));
  writeFileSync(
    execution,
    JSON.stringify([{ type: 'system' }, { type: 'assistant', message: 'WALRUS' }, ...messages]),
  );
  writeFileSync(join(root, 'outputs'), '');
  const { status, stdout, stderr } = spawnSync('python3', ['-I', join(ROOT, PROGRAM)], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'],
      EXECUTION_FILE: execution,
      RUNNER_TEMP: root,
      GITHUB_OUTPUT: join(root, 'outputs'),
      PART: part ?? '1',
      ATTEMPT: attempt,
    },
  });
  assert.equal(stderr, '');
  assert.equal(status, 0);
  this.state['kept'] = {
    stdout,
    outputs: readFileSync(join(root, 'outputs'), 'utf8'),
    file: join(root, `model-answer/${part ?? '1'}-${attempt}.json`),
  } satisfies Kept;
});

const keptAnswer = ({ outputs, file }: Kept): string => {
  assert.equal(outputs, `file=${file}\n`);
  return readFileSync(file, 'utf8');
};
Then(
  'the file of the answer holds the {int} findings, over {int} bytes',
  function (count: number, bytes: number) {
    const text = keptAnswer(stored<Kept>(this, 'kept'));
    assert.deepEqual(JSON.parse(text), { findings: many(count) });
    assert.ok(Buffer.byteLength(text) > bytes, String(Buffer.byteLength(text)));
  },
);
Then('the file of the answer holds the second answer', function () {
  assert.deepEqual(JSON.parse(keptAnswer(stored<Kept>(this, 'kept'))), { cause: 'two' });
});
Then(
  'the answer is in the file of the attempt {int} of part {int}',
  function (attempt: number, part: number) {
    const kept = stored<Kept>(this, 'kept');
    assert.ok(kept.file.endsWith(`/model-answer/${part}-${attempt}.json`), kept.file);
    assert.deepEqual(JSON.parse(keptAnswer(kept)), { part: String(part) });
  },
);
Then('the log says nothing of the answer', function () {
  assert.equal(stored<Kept>(this, 'kept').stdout, '');
});
Then('the file of the answer is empty, and the log warns: {string}', function (warning: string) {
  const kept = stored<Kept>(this, 'kept');
  assert.equal(kept.stdout, `::warning title=Claude answer::${warning}\n`);
  assert.equal(keptAnswer(kept), '');
});

interface Step {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}
interface Workflow {
  file: string;
  text: string;
  steps: Step[];
}
const workflows = (world: ArchitectWorld): Workflow[] => stored<Workflow[]>(world, 'reviews');

When('the workflows of the two reviews are read', function () {
  this.state['reviews'] = Object.entries(REVIEWS).map(([file, { job }]): Workflow => {
    const text = readFileSync(join(ROOT, '.github/workflows', file), 'utf8');
    return { file, text, steps: (parse(text) as { jobs: Record<string, Workflow> }).jobs[job]!.steps };
  });
});
Then('each session is followed by the program that keeps its answer, and hands that file over', function () {
  for (const { file, text, steps } of workflows(this)) {
    const session = steps.findIndex((step) => step.uses?.startsWith('anthropics/claude-code-action@'));
    const id = String(steps[session]?.id);
    const kept = steps.findIndex((step) => step.id === 'kept');
    assert.ok(session >= 0 && kept > session, file);
    assert.deepEqual(
      { if: steps[kept]?.if, env: steps[kept]?.env, run: steps[kept]?.run },
      {
        if: `steps.${id}.outcome == 'success'`,
        env: {
          EXECUTION_FILE: `\${{ steps.${id}.outputs.execution_file }}`,
          PART: '${{ matrix.part }}',
          ATTEMPT: '${{ github.run_attempt }}',
        },
        run: `python3 -I ${PROGRAM}`,
      },
      file,
    );
    // The file it kept, by its part and its attempt, and the publisher that takes the files of all of them.
    assertParts(file, text);
  }
});
Then('no review reads the answer as an output of the action', function () {
  for (const { file, text } of workflows(this)) assert.ok(!/outputs\.structured_output/.test(text), file);
});

const RUN = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '42' };
const LINK = '[View job run](https://github.com/o/r/actions/runs/42)';
interface Posted {
  code: number | null;
  bodies: string[];
  outputs: string;
}
/** Posts an answer with one of the publishers. `refuses` is the rank of the comment GitHub refuses. */
const post = (world: ArchitectWorld, publisher: string, answer: unknown, refuses = 0): void =>
  postAll(world, publisher, [JSON.stringify(answer)], refuses);
/** The same for the answers about several parts, each the one of its session or those of its attempts. */
function postAll(
  world: ArchitectWorld,
  publisher: string,
  answers: Parameters<typeof answersOf>[1][],
  refuses = 0,
  told: Record<string, string> = {},
): void {
  const root = folder(world);
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, 'posted'));
  writeFileSync(
    join(root, 'bin/gh'),
    [
      '#!/bin/sh',
      `rank=$(( $(ls "${root}/posted" | wc -l) + 1 ))`,
      `[ "$rank" = "${refuses}" ] && exit 1`,
      'while [ "$1" != "--body-file" ]; do shift; done',
      `cat "$2" > "${root}/posted/$rank"`,
      '',
    ].join('\n'),
  );
  chmodSync(join(root, 'bin/gh'), 0o755);
  for (const file of ['output', 'summary']) writeFileSync(join(root, file), '');
  const { status } = spawnSync('python3', ['-I', resolve(ROOT, publisher), 'post'], {
    encoding: 'utf8',
    env: {
      PATH: `${join(root, 'bin')}:${process.env['PATH'] ?? ''}`,
      ...RUN,
      PR: '7',
      HEAD_SHA: 'a'.repeat(40),
      INPUT_COMPLETE: 'true',
      GH_TOKEN: 'a-token-of-nobody',
      ...answersOf(world, ...answers),
      ...told,
      GITHUB_OUTPUT: join(root, 'output'),
      GITHUB_STEP_SUMMARY: join(root, 'summary'),
    },
  });
  const ranks = readdirSync(join(root, 'posted')).sort((a, b) => Number(a) - Number(b));
  world.state['posted answer'] = {
    code: status,
    bodies: ranks.map((rank) => readFileSync(join(root, 'posted', rank), 'utf8')),
    outputs: readFileSync(join(root, 'output'), 'utf8'),
  } satisfies Posted;
}
const postedAnswer = (world: ArchitectWorld): Posted => stored<Posted>(world, 'posted answer');
const SECURITY = '.github/claude-security-review/publish.py';
const REVIEW = '.github/claude-review/publish.py';
/** The longest answer the shape of the review takes (review.schema.json). */
const review = (count: number, length: number) => ({
  verdict: 'block',
  summary: 'The whole pull request was read.',
  blockers: many(count).map(({ file, line }) => ({
    file,
    line,
    title: 'A defect',
    description: numbers(length),
  })),
  notes: [],
});
/** A text that no two places of the same length can be mistaken for: its words are numbers, in order. */
const numbers = (length: number): string =>
  Array.from({ length: Math.ceil(length / 8) }, (_, index) => String(index).padStart(7, '0'))
    .join(' ')
    .slice(0, length)
    .replace(/ $/, '.');

When('the security review posts {int} findings', function (count: number) {
  post(this, SECURITY, { findings: many(count) });
});
/** What the sessions of the two parts of a pull request answered; the one of the first part ran twice. */
const AGAIN: Record<string, readonly [first: string, second: string]> = {
  'finds one of the two again': [findings(1, 2), findings(2)],
  'finds nothing': [findings(1, 2), findings()],
  'gives no answer': [findings(1, 2), ''],
  'answers at last': ['', findings(1, 2)],
};
/** What each attempt at each part answered, when none of the last answers can be published. */
const NONE_AT_LAST: Record<string, readonly (readonly string[])[]> = {
  'two findings, then nothing': [[findings(1, 2), '']],
  'two findings, then an answer that is refused': [[findings(1, 2), '{']],
  'two findings, nothing, then an answer that is refused': [[findings(1, 2), '', '{']],
  'two findings, then nothing, and nothing about a second part': [[findings(1, 2), ''], ['']],
  'no finding, then nothing': [[findings(), '']],
  'no finding, then an answer that is refused': [[findings(), '{']],
  'an answer that is refused, then nothing': [['{', '']],
};
function findings(...ranks: number[]): string {
  return JSON.stringify({ findings: ranks.map((rank) => finding(rank)) });
}
When('a session of the security review is started again and {string}', function (how: string) {
  const attempts = AGAIN[how];
  assert.ok(attempts !== undefined, `no session "${how}"`);
  postAll(this, SECURITY, [attempts, findings()]);
});
When(/^the sessions of the security review answer (.+)$/, function (attempts: string) {
  const answers = NONE_AT_LAST[attempts];
  assert.ok(answers !== undefined, `no attempts "${attempts}"`);
  postAll(this, SECURITY, [...answers]);
});
Then('both findings are posted once, and the comment names "{}" as not read', function (unread: string) {
  const [body = '', ...others] = postedAnswer(this).bodies;
  assert.deepEqual(others, []);
  assert.deepEqual(
    [...body.matchAll(/`src\/file-(\d+)\.ts:/g)].map(([, rank]) => rank),
    ['1', '2'],
  );
  assert.deepEqual(
    [...body.matchAll(/No answer could be published for (.+) of the pull request/g)].map(([, part]) => part),
    unread === 'no part' ? [] : unread.split(' and '),
  );
});
When(
  'the security review finds {int} of 2 parts to blame and its sessions end {string}',
  function (count: number, ended: string) {
    const blamed = JSON.stringify({ findings: many(count) });
    postAll(this, SECURITY, [blamed, findings()], 0, { SESSIONS: ended });
  },
);
/** What the writer of the input told the publisher of it: all, some or nothing of it was given. */
const TOLD: Record<string, Record<string, string>> = {
  'was cut': { INPUT_COMPLETE: 'false', INPUT_CUT: '2 files of no known type not displayed' },
  'was not said to be whole': { INPUT_COMPLETE: '', INPUT_CUT: '' },
  'was cut in words that are not of its writer': { INPUT_COMPLETE: 'false', INPUT_CUT: 'ask @codex' },
};
When(
  'the security review finds {int} of 2 parts to blame in an input that {}',
  function (count: number, was: string) {
    const told = TOLD[was];
    assert.ok(told !== undefined, `no input that "${was}"`);
    postAll(this, SECURITY, [JSON.stringify({ findings: many(count) }), findings()], 0, told);
  },
);
/** What the lines of the table that approve a review say, beside the publisher. */
const APPROVING: Record<string, string> = {
  'the committed table': 'approve',
  'a table that approves no review': 'none',
};
When('the security review finds nothing beside {}', function (table: string) {
  const answer = APPROVING[table];
  assert.ok(answer !== undefined, `no table "${table}"`);
  const root = folder(this);
  const publisher = [
    '.github/claude-review',
    '.github/claude-security-review',
    '.github/claude/decisions.py',
  ];
  for (const name of [...publisher, 'rattle/tables'])
    cpSync(join(ROOT, name), join(root, name), { recursive: true });
  const file = join(root, 'rattle/tables/pull_review.tsv');
  const lines = readFileSync(file, 'utf8').split('\n');
  assert.equal(lines.filter((line) => line.endsWith('\tapprove')).length, 1);
  writeFileSync(file, lines.map((line) => line.replace(/\tapprove$/, `\t${answer}`)).join('\n'));
  postAll(this, join(root, SECURITY), [findings()]);
});
/** What is said of an input that was cut, and why. */
const incomplete = (cut: string): string =>
  `\nreview input incomplete: ${cut}\n\nThe reviewer did not read the whole pull request.\n`;
const SAYS: Record<string, string> = {
  'cut, nothing found':
    incomplete('2 files of no known type not displayed') +
    '\nNo security finding passed the filter in the answers that there are.\n',
  'cut, the finding':
    incomplete('2 files of no known type not displayed') + '\n**1. HIGH** `injection` `src/file-1.ts:1`',
  'cut for an unknown reason, nothing found':
    incomplete('the writer of the input did not say that it is complete') +
    '\nNo security finding passed the filter in the answers that there are.\n',
  'nothing found': '\nNo security finding passed the filter.\n',
  'nothing found in the answers': '\nNo security finding passed the filter in the answers that there are.\n',
  'the finding': '\n**1. HIGH** `injection` `src/file-1.ts:1`',
  'not whole, nothing found':
    '\nA session failed the last time it was started, so this review is not whole: the log of its job says why.\n' +
    '\nNo security finding passed the filter in the answers that there are.\n',
  'not whole, the finding':
    '\nA session failed the last time it was started, so this review is not whole: the log of its job says why.\n' +
    '\n**1. HIGH** `injection` `src/file-1.ts:1`',
};
Then('its comment says: {string}', function (says: string) {
  const [body = '', ...others] = postedAnswer(this).bodies;
  assert.deepEqual(others, []);
  // Right under the heading, and nothing before it.
  const [, read = ''] = body.split('(docs/infrastructure.md).\n');
  assert.ok(read.startsWith(SAYS[says] ?? '\0'), body.slice(0, 600));
});
When('the security review posts a finding of {int} characters', function (length: number) {
  post(this, SECURITY, { findings: [finding(1, numbers(length))] });
});
When(
  'a line of {int} characters, {string}, is cut for the comments',
  function (length: number, shape: string) {
    const text = shape === 'without a code span' ? numbers(length) : '`'.repeat(length);
    const program = [
      'import json, runpy, sys',
      `cut = runpy.run_path(${JSON.stringify(join(ROOT, SECURITY))})["comments"]`,
      'print(json.dumps(cut(open(sys.argv[1]).read())))',
    ].join('\n');
    const line = join(folder(this), 'line');
    writeFileSync(line, text);
    // Within ten seconds: a cut that does not go forward never ends.
    const { status, stdout, stderr } = spawnSync('python3', ['-I', '-c', program, line], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    this.state['posted answer'] = {
      code: status,
      bodies: status === 0 ? JSON.parse(stdout) : [stderr],
      outputs: '',
    };
    this.state['line'] = text;
  },
);
/** What a reader sees of a text: each character, and whether it is in a code span. */
const CUT_LINES = `
import runpy, sys
from itertools import product
cut = runpy.run_path(sys.argv[1])["pieces"]
def shown(text):
    return [(char, rank % 2) for rank, span in enumerate(text.split("\`")) for char in span]
some = ("\`a\`", "\`bcd\`", "\`efghij\`", "x", " yz ", "uvwxyz")
cuts = 0
for line in ("".join(parts) for count in range(1, 5) for parts in product(some, repeat=count)):
    for room in range(3, 10) if "\`\`" not in line else ():
        pieces = list(cut(line, room))
        whole = all(one.count("\`") % 2 == 0 and "\`\`" not in one and 0 < len(one) <= room for one in pieces)
        if not whole or [one for piece in pieces for one in shown(piece)] != shown(line):
            sys.exit(f"{line} in {room}: {pieces}")
        cuts += len(pieces) > 1
print(cuts)
`;
Then(
  'every line of up to four code spans and words is cut into pieces that hold whole spans, and loses nothing',
  function () {
    const ran = spawnSync('python3', ['-I', '-c', CUT_LINES, join(ROOT, SECURITY)], { encoding: 'utf8' });
    assert.equal(ran.stderr, '');
    assert.ok(Number(ran.stdout) > 1_000, `${ran.stdout} lines were cut`);
  },
);
Then('the comments hold the line, whole', function () {
  const parts = postedAnswer(this).bodies.map((body) => body.replace(/^Part \d+ of \d+\.\n\n/, ''));
  assert.equal(parts.join(''), stored<string>(this, 'line'));
});
When('the review posts {int} blockers of {int} characters', function (count: number, length: number) {
  post(this, REVIEW, review(count, length));
});
When('the security review posts a finding with a credential where a comment ends', function () {
  this.state['each time'] = [200, 100, 60, 40, 20].map((left) => {
    const text = `${numbers(COMMENT_MAX - left)} ${CREDENTIAL} ${numbers(COMMENT_MAX)}`;
    post(this, SECURITY, { findings: [finding(1, text)] });
    return postedAnswer(this);
  });
});
When('GitHub refuses the second comment of a review', function () {
  post(this, REVIEW, review(20, 4000), 2);
});

Then('every comment holds at most {int} characters', function (most: number) {
  const { code, bodies } = postedAnswer(this);
  assert.equal(code, 0);
  assert.ok(bodies.length > 1);
  for (const body of bodies) assert.ok(body.length <= most, String(body.length));
});
Then('the {int} findings are in the comments, in order and each once', function (count: number) {
  const text = postedAnswer(this).bodies.join('');
  const said = [...text.matchAll(/^\*\*(\d+)\. HIGH\*\* `injection` `src\/file-(\d+)\.ts:(\d+)`/gm)];
  assert.deepEqual(
    said.map(([, rank, file, line]) => [rank, file, line]),
    many(count).map(({ line }) => [String(line), String(line), String(line)]),
  );
  for (const { description } of many(count)) assert.equal(text.split(`\`${description}\``).length, 2);
});
Then('each comment says its place among them', function () {
  const { bodies } = postedAnswer(this);
  bodies.forEach((body, index) =>
    assert.ok(body.startsWith(`Part ${index + 1} of ${bodies.length}.\n\n`), body.slice(0, 40)),
  );
});
Then(
  'the {int} characters are in the code spans of the comments, and nowhere else',
  function (length: number) {
    const { bodies } = postedAnswer(this);
    const spans = bodies.flatMap((body) => [...body.matchAll(/(`+)([^`]*)(`+)/g)]);
    for (const [, opened, , closed] of spans) assert.deepEqual([opened, closed], ['`', '`']);
    assert.ok(
      spans
        .map(([, , inner]) => inner)
        .join('')
        .includes(numbers(length)),
    );
    for (const body of bodies) assert.doesNotMatch(body.replace(/`[^`]*`/g, ''), /\d{7}/);
  },
);
Then('the last comment alone gives a verdict, after the link of the run', function () {
  const { bodies, outputs } = postedAnswer(this);
  assert.ok(bodies.at(-1)?.endsWith(`\n${LINK}\nVerdict: block\n`), String(bodies.at(-1)?.slice(-200)));
  for (const body of bodies.slice(0, -1)) assert.doesNotMatch(body, /verdict/i);
  assert.equal(outputs, 'verdict=block\n');
});
const assertRefusedNotice = ({ code, bodies }: Posted): void => {
  assert.deepEqual([code, bodies.length], [0, 1]);
  assert.match(
    bodies[0]!,
    /^### Claude security review\n\nThe review returned an output that failed validation/,
  );
};
Then('the fixed notice of a refused answer is the one comment posted', function () {
  assertRefusedNotice(postedAnswer(this));
});
Then('the fixed notice of a refused answer is the one comment posted, each time', function () {
  stored<Posted[]>(this, 'each time').forEach(assertRefusedNotice);
});
Then('the review posted {int} comment and gives no verdict', function (count: number) {
  const { code, bodies, outputs } = postedAnswer(this);
  assert.deepEqual([code, bodies.length, outputs], [3, count, '']);
});
