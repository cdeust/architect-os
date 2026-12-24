/**
 * Steps of model-answer.feature: `.github/claude/answer.py` run as the workflows run it, on a file of the shape the
 * action writes, and the two publishers against a `gh` that keeps each comment. Nothing here reaches GitHub.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { REVIEWS, assertParts } from '../support/review-parts.js';
import type { ArchitectWorld } from '../support/world.js';
import { unmarked } from '../support/run-mark.js';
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
 * What the publisher of a review is given: the parts of the pull request, and the folder with the answer about each,
 * null for none, or the answer of each attempt.
 */
export const answersOf = (
  world: ArchitectWorld,
  ...answers: (string | null | readonly string[])[]
): { PARTS: string; ANSWERS: string } => {
  const root = folder(world);
  answers.forEach((given, index) => {
    const attempts = typeof given === 'string' ? [given] : (given ?? []);
    attempts.forEach((text, attempt) => writeFileSync(join(root, `${index + 1}-${attempt + 1}.json`), text));
  });
  return { PARTS: JSON.stringify(answers.map((_, index) => index + 1)), ANSWERS: root };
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
const HANDED = /^(a session .+?) hands its answer over(?:, about part (\d+) in the attempt (\d+))?$/;
When(HANDED, function (session: string, part: number | null, attempt: number | null) {
  const results = SESSIONS[session];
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
      ...(part === null ? {} : { PART: String(part), ATTEMPT: String(attempt) }),
    },
  });
  assert.equal(stderr, '');
  assert.equal(status, 0);
  this.state['kept'] = {
    stdout,
    outputs: readFileSync(join(root, 'outputs'), 'utf8'),
    file: join(root, `model-answer/${part === null ? 'answer' : `${part}-${attempt}`}.json`),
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
    assert.deepEqual(JSON.parse(keptAnswer(kept)), { cause: 'two' });
  },
);
Then('the log says nothing of the answer', function () {
  assert.equal(stored<Kept>(this, 'kept').stdout, '');
});
Then('no file is written, and the log warns: {string}', function (warning: string) {
  const { stdout, outputs, file } = stored<Kept>(this, 'kept');
  assert.equal(stdout, `::warning title=Claude answer::${warning}\n`);
  assert.equal(outputs, '');
  assert.ok(!existsSync(file));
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
  with?: Record<string, unknown>;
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
interface Job {
  outputs?: Record<string, string>;
  steps?: Step[];
}
interface Calling {
  file: string;
  text: string;
  jobs: Record<string, Job>;
}
const uses = (step: Step, action: string): boolean => step.uses?.startsWith(`${action}@`) === true;
const calls = (job: Job): boolean =>
  (job.steps ?? []).some((step) => uses(step, 'anthropics/claude-code-action'));

When('the workflows that call Claude are read', function () {
  const at = join(ROOT, '.github/workflows');
  const read = readdirSync(at).map((file): Calling => {
    const text = readFileSync(join(at, file), 'utf8');
    return { file, text, jobs: (parse(text) as { jobs: Record<string, Job> }).jobs };
  });
  this.state['calling'] = read.filter(({ jobs }) => Object.values(jobs).some(calls));
});
/**
 * The workflows whose answer another job publishes, one for each session. The scan sends its own in
 * parts (codebase-scan-workflow.feature), and the two reviews have one for each part of a pull request.
 */
const handing = (world: ArchitectWorld): Calling[] => {
  const found = stored<Calling[]>(world, 'calling').filter(
    ({ file }) => !file.startsWith('codebase-scan-') && !(file in REVIEWS),
  );
  assert.deepEqual(
    found.map(({ file }) => file),
    ['bands.yml', 'claude.yml', 'live.yml', 'oncall.yml'],
  );
  return found;
};
Then('each session is followed by the program that keeps its answer, then by its artifact', function () {
  for (const { file, jobs } of handing(this)) {
    const [job] = Object.values(jobs).filter(calls) as [Job];
    const steps = job.steps ?? [];
    const session = steps.findIndex((step) => uses(step, 'anthropics/claude-code-action'));
    const id = String(steps[session]?.id);
    const kept = steps.findIndex((step) => step.id === 'kept');
    assert.ok(kept > session, file);
    assert.deepEqual(
      { if: steps[kept]?.if, env: steps[kept]?.env, run: steps[kept]?.run },
      {
        if: `steps.${id}.outcome == 'success'`,
        env: { EXECUTION_FILE: `\${{ steps.${id}.outputs.execution_file }}` },
        run: `python3 -I ${PROGRAM}`,
      },
      file,
    );
    const upload = steps[kept + 1]!;
    assert.ok(uses(upload, 'actions/upload-artifact'), file);
    assert.deepEqual([upload.id, upload.if], ['answer', "steps.kept.outputs.file != ''"], file);
    const { name, ...given } = upload.with ?? {};
    assert.match(
      String(name),
      /^[a-z-]+-answer-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}$/,
      file,
    );
    assert.deepEqual(given, { path: '${{ steps.kept.outputs.file }}', 'if-no-files-found': 'error' }, file);
    assert.equal(job.outputs?.['answer'], '${{ steps.answer.outputs.artifact-id }}', file);
  }
});
Then(
  'each job that publishes the answer takes the artifact by its number, outside the checkout',
  function () {
    for (const { file, jobs } of handing(this)) {
      const [writer] = Object.entries(jobs).find(([, job]) => calls(job))!;
      const readers = Object.values(jobs).filter((job) =>
        (job.steps ?? []).some((step) => step.env?.['ANSWER']),
      );
      assert.equal(readers.length, file === 'bands.yml' ? 2 : 1, file);
      for (const { steps = [] } of readers) {
        const taken = steps.findIndex(
          (step) =>
            uses(step, 'actions/download-artifact') &&
            step.with?.['path'] === '${{ runner.temp }}/model-answer',
        );
        const first = steps.findIndex((step) => step.env?.['ANSWER'] !== undefined);
        assert.ok(taken >= 0 && taken < first, file);
        assert.deepEqual(
          steps[taken]?.with,
          {
            'artifact-ids': `\${{ needs.${writer}.outputs.answer }}`,
            path: '${{ runner.temp }}/model-answer',
            'digest-mismatch': 'error',
          },
          file,
        );
        for (const step of steps.filter(({ env }) => env?.['ANSWER'] !== undefined))
          assert.equal(step.env?.['ANSWER'], '${{ runner.temp }}/model-answer/answer.json', file);
      }
    }
  },
);
Then('no workflow reads the answer as an output of the action', function () {
  for (const { file, text } of stored<Calling[]>(this, 'calling'))
    assert.ok(!/outputs\.structured_output/.test(text), file);
});

const RUN = {
  GITHUB_SERVER_URL: 'https://github.com',
  GITHUB_REPOSITORY: 'o/r',
  GITHUB_RUN_ID: '42',
  GITHUB_RUN_ATTEMPT: '1',
};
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
  const { status } = spawnSync('python3', ['-I', join(ROOT, publisher), 'post'], {
    encoding: 'utf8',
    env: {
      PATH: `${join(root, 'bin')}:${process.env['PATH'] ?? ''}`,
      ...RUN,
      PR: '7',
      HEAD_SHA: 'a'.repeat(40),
      INPUT_COMPLETE: 'true',
      GH_TOKEN: 'a-token-of-nobody',
      ...answersOf(world, ...answers),
      GITHUB_OUTPUT: join(root, 'output'),
      GITHUB_STEP_SUMMARY: join(root, 'summary'),
    },
  });
  const ranks = readdirSync(join(root, 'posted')).sort((a, b) => Number(a) - Number(b));
  world.state['posted answer'] = {
    code: status,
    bodies: ranks.map((rank) => unmarked(readFileSync(join(root, 'posted', rank), 'utf8'))),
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
function findings(...ranks: number[]): string {
  return JSON.stringify({ findings: ranks.map((rank) => finding(rank)) });
}
When('a session of the security review is started again and {string}', function (how: string) {
  const attempts = AGAIN[how];
  assert.ok(attempts !== undefined, `no session "${how}"`);
  postAll(this, SECURITY, [attempts, findings()]);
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
    unread === 'no part' ? [] : [unread],
  );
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
Then('the fixed notice of a refused answer is the one comment posted, each time', function () {
  for (const { code, bodies } of stored<Posted[]>(this, 'each time')) {
    assert.deepEqual([code, bodies.length], [0, 1]);
    assert.match(
      bodies[0]!,
      /^### Claude security review\n\nThe review returned an output that failed validation/,
    );
  }
});
Then('the review posted {int} comment and gives no verdict', function (count: number) {
  const { code, bodies, outputs } = postedAnswer(this);
  assert.deepEqual([code, bodies.length, outputs], [3, count, '']);
});
