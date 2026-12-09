import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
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
import { ROOT, Then } from './helpers.js';

/**
 * The line of a verdict (.github/claude-review/verdict.json, journals §192 and §201): one file for the guard of the
 * comments, which refuses that line wherever it may not stand, and for whoever writes or names it. The merge resolver
 * reads no line any more: its verdict is a step of the review run (features/descriptive/workflows.feature). The
 * scenarios run the guard as a workflow starts it.
 */
const GUARD_DIR = '.github/claude-review';
const GUARD_FILES = ['comment-guard.py', 'credential-shapes.json'];
const VERDICT_FILE = '.github/claude-review/verdict.json';
const UNREADABLE = 'The guard could not read this call.';
const ENV = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' };

const committed = (): string => readFileSync(join(ROOT, VERDICT_FILE), 'utf8');

/** Runs `work` in a scratch directory removed afterwards. */
function scratch<T>(work: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'aos-verdict-'));
  try {
    return work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A copy of the guard and of its shapes with this line of a verdict beside them (null: none); the guard's path. */
function guardWith(dir: string, verdictFile: string | null): string {
  for (const file of GUARD_FILES) copyFileSync(join(ROOT, GUARD_DIR, file), join(dir, file));
  if (verdictFile !== null) writeFileSync(join(dir, 'verdict.json'), verdictFile);
  return join(dir, 'comment-guard.py');
}

const json =
  (change: (words: Record<string, unknown>) => unknown) =>
  (text: string): string => {
    const words = JSON.parse(text) as Record<string, unknown>;
    const changed = change(words);
    return `${JSON.stringify(changed === undefined ? words : changed, null, 2)}\n`;
  };
const CHANGES: Record<string, ((text: string) => string) | null> = {
  'that is not JSON': (text) => text.replace('{', ''),
  'that is a list': json((words) => Object.values(words)),
  'with another key': json((words) => void (words['hold'] = 'hold')),
  'without its block': json((words) => void delete words['block']),
  'whose label holds a space': json((words) => void (words['label'] = 'Final verdict')),
  'whose label is a regular expression': json((words) => void (words['label'] = 'Verdict|.*')),
  'whose approval is not a string': json((words) => void (words['approve'] = ['approve'])),
  'whose approval is empty': json((words) => void (words['approve'] = '')),
  'whose block ends with a newline': json((words) => void (words['block'] = 'block\n')),
  'that approves and blocks with one word': json((words) => void (words['block'] = words['approve'])),
  'that is missing': null,
};

function changed(change: string): string | null {
  assert.ok(change in CHANGES, `no line of a verdict named "${change}"`);
  const make = CHANGES[change];
  if (make === null || make === undefined) return null;
  const copy = make(committed());
  assert.notEqual(copy, committed());
  return copy;
}

/** The reason a guard gives for a body (one with nothing to refuse when none is given): '' when it lets it through. */
function guardReason(
  guard: string,
  tool: string,
  body = 'A plain comment.',
  env: Record<string, string> = {},
): string {
  const result = spawnSync('python3', ['-I', guard], {
    input: JSON.stringify({ tool_name: tool, tool_input: { body } }),
    encoding: 'utf8',
    env: { ...ENV, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  if (result.stdout.trim() === '') return '';
  const parsed = JSON.parse(result.stdout) as { hookSpecificOutput: { permissionDecisionReason: string } };
  return parsed.hookSpecificOutput.permissionDecisionReason;
}
const GUARDED = [
  'claude_mention_answer',
  'mcp__github_inline_comment__create_inline_comment',
  'mcp__github_comment__update_claude_comment',
];

Then(
  'a copy of the line of a verdict {} makes the comment guard refuse every comment',
  function (change: string) {
    scratch((dir) => {
      // The committed file first, in the same copy: what refuses below is the change, not the copy.
      const guard = guardWith(dir, committed());
      for (const tool of GUARDED) assert.equal(guardReason(guard, tool), '', tool);
      guardWith(dir, changed(change));
      if (changed(change) === null) rmSync(join(dir, 'verdict.json'));
      for (const tool of GUARDED) assert.equal(guardReason(guard, tool), UNREADABLE, tool);
    });
  },
);

/**
 * One source, by behaviour: a second valid line of a verdict, with no word of the committed one, given to each reader
 * of the file with no other change. Each then reads the second line and no longer the committed one; with the
 * committed file, in the same harness, each does the opposite.
 */
const SECOND = `${JSON.stringify({ label: 'Decision', approve: 'accept', block: 'hold' }, null, 2)}\n`;
Then(
  'with a second line of a verdict the comment guard refuses its approval and its block in an answer and in an inline comment, accepts each at the end of a tracking comment and lets the committed line through',
  function () {
    const [answer, inline, tracking] = GUARDED as [string, string, string];
    const run = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '11' };
    const link = '[View job run](https://github.com/o/r/actions/runs/11)';
    // The two reasons name the label of the file beside the guard, never a word of the guard's own.
    const reasons = (label: string) => [
      `The answer holds the word ${label.toLowerCase()} before a colon: the @claude bot never gives a verdict.`,
      `A line ${label}: may only end the tracking comment, after the link of this run. Put the verdict there, once.`,
    ];
    const verdictOf = (label: string) => {
      const [refusedAnswer, misplaced] = reasons(label) as [string, string];
      return [refusedAnswer, misplaced, misplaced, ''];
    };
    /** What a guard beside this line of a verdict says of a line, by tool and place. */
    const read = (guard: string, line: string) => [
      guardReason(guard, answer, `Done.\n${line}`),
      guardReason(guard, inline, `Fine.\n${line}`),
      guardReason(guard, tracking, `${line}\nReview.`, run),
      guardReason(guard, tracking, `Review.\n${link}\n${line}`, run),
    ];
    const { label } = JSON.parse(committed()) as { label: string };
    const asVerdict = verdictOf(label);
    const asText = ['', '', '', ''];
    scratch((dir) => {
      const guard = guardWith(dir, SECOND);
      assert.deepEqual(read(guard, 'Decision: accept'), verdictOf('Decision'));
      assert.deepEqual(read(guard, 'Decision: hold'), verdictOf('Decision'));
      assert.deepEqual(read(guard, 'Verdict: approve'), asText);
      assert.deepEqual(read(guard, 'Verdict: block'), asText);
      guardWith(dir, committed());
      assert.deepEqual(read(guard, 'Decision: accept'), asText);
      assert.deepEqual(read(guard, 'Decision: hold'), asText);
      assert.deepEqual(read(guard, 'Verdict: approve'), asVerdict);
      assert.deepEqual(read(guard, 'Verdict: block'), asVerdict);
    });
  },
);

/**
 * The publisher of the review (.github/claude-review/publish.py), which writes the line: the two directories it loads
 * its files from, copied, beside a line of a verdict given here (null: none) and, when given, a publisher changed.
 */
const PUBLISHER = '.github/claude-review/publish.py';
function publisherBeside(dir: string, verdictFile: string | null, change?: (text: string) => string): string {
  for (const name of ['claude-review', 'claude-security-review']) {
    mkdirSync(join(dir, name), { recursive: true });
    for (const file of readdirSync(join(ROOT, '.github', name), { withFileTypes: true })) {
      if (file.isFile()) copyFileSync(join(ROOT, '.github', name, file.name), join(dir, name, file.name));
    }
  }
  const verdict = join(dir, 'claude-review/verdict.json');
  if (verdictFile === null) rmSync(verdict);
  else writeFileSync(verdict, verdictFile);
  const file = join(dir, 'claude-review/publish.py');
  if (change !== undefined) {
    const text = readFileSync(join(ROOT, PUBLISHER), 'utf8');
    const changed = change(text);
    assert.notEqual(changed, text, 'the committed publisher no longer has what the copy changes');
    writeFileSync(file, changed);
  }
  return file;
}

const RUN_OF_THE_REVIEW = {
  GITHUB_SERVER_URL: 'https://github.com',
  GITHUB_REPOSITORY: 'o/r',
  GITHUB_RUN_ID: '42',
  ROUND: '1',
  CAP: '3',
  HEAD_SHA: 'a'.repeat(40),
  // What the writer of the input says of a whole pull request (scripts/ci_review_input.py).
  INPUT_COMPLETE: 'true',
  INPUT_CUT: '',
};
const LINK_OF_THE_REVIEW = '[View job run](https://github.com/o/r/actions/runs/42)';
const reviewThat = (verdict: string): string =>
  JSON.stringify({ verdict, summary: 'Reviewed the diff.', blockers: [], notes: [] });

/** What a publisher prints for an answer of this verdict: its exit code and the comment. */
function rendered(publisher: string, verdict: string): { code: number | null; out: string } {
  const ran = spawnSync('python3', ['-I', publisher, 'render'], {
    encoding: 'utf8',
    input: reviewThat(verdict),
    env: { ...ENV, ...RUN_OF_THE_REVIEW },
  });
  return { code: ran.status, out: ran.stdout };
}

/** What a publisher posts for an answer of this verdict, `gh` replaced by a recorder: the body, and the verdict it wrote for the workflow. */
function posted(
  dir: string,
  publisher: string,
  verdict: string,
): { code: number | null; body: string; output: string } {
  const at = join(dir, `post-${verdict}`);
  mkdirSync(join(at, 'bin'), { recursive: true });
  writeFileSync(
    join(at, 'bin/gh'),
    [
      '#!/bin/sh',
      'while [ "$#" -gt 0 ]; do',
      `  if [ "$1" = "--body-file" ]; then cat "$2" > "${at}/body"; fi`,
      '  shift',
      'done',
      '',
    ].join('\n'),
  );
  chmodSync(join(at, 'bin/gh'), 0o755);
  writeFileSync(join(at, 'output'), '');
  writeFileSync(join(at, 'summary'), '');
  const ran = spawnSync('python3', ['-I', publisher, 'post'], {
    encoding: 'utf8',
    env: {
      ...RUN_OF_THE_REVIEW,
      PATH: `${join(at, 'bin')}:${ENV.PATH}`,
      REVIEW: reviewThat(verdict),
      PR: '7',
      GH_TOKEN: 'token-of-the-job',
      GITHUB_OUTPUT: join(at, 'output'),
      GITHUB_STEP_SUMMARY: join(at, 'summary'),
    },
  });
  return {
    code: ran.status,
    body: existsSync(join(at, 'body')) ? readFileSync(join(at, 'body'), 'utf8') : '',
    output: readFileSync(join(at, 'output'), 'utf8'),
  };
}

const endsWith = (line: string): string => `\n${LINK_OF_THE_REVIEW}\n${line}\n`;

Then(
  'the publisher of the review ends its comment with the committed line of a verdict, for an approval and for a block',
  function () {
    const words = JSON.parse(committed()) as { label: string; approve: string; block: string };
    assert.deepEqual(Object.keys(words), ['label', 'approve', 'block']);
    const publisher = join(ROOT, PUBLISHER);
    for (const [verdict, word] of [
      ['approve', words.approve],
      ['block', words.block],
    ] as const) {
      const { code, out } = rendered(publisher, verdict);
      assert.equal(code, 0);
      assert.ok(out.endsWith(endsWith(`${words.label}: ${word}`)), out);
    }
  },
);

Then(
  'a copy of the line of a verdict {} makes the publisher of the review post its fixed notice and write no verdict',
  function (change: string) {
    scratch((dir) => {
      // The committed file first, in the same copy: what refuses below is the change, not the copy.
      const publisher = publisherBeside(dir, committed());
      assert.equal(rendered(publisher, 'approve').code, 0);
      publisherBeside(dir, changed(change));
      for (const verdict of ['approve', 'block']) {
        assert.deepEqual(rendered(publisher, verdict), { code: 2, out: '' });
        const post = posted(dir, publisher, verdict);
        assert.equal(post.code, 0);
        assert.equal(post.output, '', 'a verdict was written for the workflow');
        assert.match(post.body, /^### Claude review\n\nThe review returned an output that failed validation/);
      }
    });
  },
);

Then(
  'with a second line of a verdict the publisher of the review ends its comment with its approval or its block, and writes the verdict of the workflow as before',
  function () {
    scratch((dir) => {
      const publisher = publisherBeside(dir, SECOND);
      for (const [verdict, line] of [
        ['approve', 'Decision: accept'],
        ['block', 'Decision: hold'],
      ] as const) {
        const { code, out } = rendered(publisher, verdict);
        assert.equal(code, 0);
        assert.ok(out.endsWith(endsWith(line)), out);
        assert.ok(!/^Verdict:/m.test(out), out);
        // The value the two steps of the verdict read is the workflow's, not a word of the file.
        const post = posted(dir, publisher, verdict);
        assert.deepEqual([post.code, post.output], [0, `verdict=${verdict}\n`]);
        assert.ok(post.body.endsWith(endsWith(line)), post.body);
      }
    });
  },
);

Then(
  'a publisher of the review that writes the line of a verdict itself does not follow a second line of a verdict',
  function () {
    scratch((dir) => {
      const own = publisherBeside(dir, SECOND, (text) =>
        text.replace('return words.ending(verdict == "approve")', 'return f"Verdict: {verdict}"'),
      );
      const { code, out } = rendered(own, 'approve');
      assert.equal(code, 0);
      assert.ok(out.endsWith(endsWith('Verdict: approve')), out);
    });
  },
);

Then(
  'each line the publisher of the review can write is refused by the comment guard in an answer of the bot and in an inline comment, and accepted at the end of the comment of a review alone',
  function () {
    const words = JSON.parse(committed()) as { label: string; approve: string; block: string };
    const [answer, inline, tracking] = GUARDED as [string, string, string];
    const guard = join(ROOT, GUARD_DIR, 'comment-guard.py');
    const run = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '42' };
    for (const verdict of ['approve', 'block']) {
      const { out } = rendered(join(ROOT, PUBLISHER), verdict);
      const line = out.trimEnd().split('\n').at(-1) ?? '';
      assert.equal(line, `${words.label}: ${verdict === 'approve' ? words.approve : words.block}`);
      assert.notEqual(guardReason(guard, answer, `Done.\n${line}`), '', line);
      assert.notEqual(guardReason(guard, inline, `Fine.\n${line}`), '', line);
      assert.notEqual(guardReason(guard, tracking, `${line}\nReview.`, run), '', line);
      assert.equal(guardReason(guard, tracking, out, run), '', out);
    }
  },
);
