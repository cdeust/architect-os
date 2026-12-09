import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
