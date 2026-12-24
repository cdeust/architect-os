import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unseenCharacters } from '@architect-os/contracts';
import { findCredential, visible } from '../../packages/sandbox/src/credential-shapes.js';
import { ROOT, Then } from './helpers.js';
import { withInput } from '@architect-os/sandbox/child-input';

/** The three Python readers, each read by Python as CI runs it: isolated, no environment but the path. */
const COMMENT_GUARD = join(ROOT, '.github/claude-review/comment-guard.py');
const BOT_GUARD = join(ROOT, '.github/claude/bot-guard.py');
const PUBLISHER = join(ROOT, '.github/claude-security-review/publish.py');
/** The two that write out what renders as nothing; the publisher reads with the first. */
const GUARDS = { 'comment-guard.py': COMMENT_GUARD, 'bot-guard.py': BOT_GUARD };
const READERS = { ...GUARDS, 'publish.py': PUBLISHER };
const FIXTURES = join(ROOT, 'packages/contracts/features/fixtures');

function python(args: readonly string[], input: string): string {
  const run = withInput(input, (stdin) =>
    spawnSync('python3', ['-I', ...args], {
      stdio: [stdin],
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    }),
  );
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

/** Runs `code` with the names of a reader loaded (its `__main__` part left out), the JSON of stdin as `data`. */
const withReader = (path: string, code: string, input: unknown): unknown =>
  JSON.parse(
    python(
      [
        '-c',
        `import json, runpy, sys\nreader = runpy.run_path(sys.argv[1], run_name="reader")\ndata = json.load(sys.stdin)\n${code}`,
        path,
      ],
      JSON.stringify(input),
    ),
  );

/** The code points `\p{Default_Ignorable_Code_Point}` and U+2800 give that the general categories of the class do not. */
function rangesOutsideCategories(): [number, number][] {
  const extra = /[\p{Default_Ignorable_Code_Point}⠀]/u;
  const categories = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;
  const ranges: [number, number][] = [];
  for (let code = 0; code <= 0x10ffff; code++) {
    const character = String.fromCodePoint(code);
    if (!extra.test(character) || categories.test(character)) continue;
    const last = ranges.at(-1);
    if (last !== undefined && last[1] === code - 1) last[1] = code;
    else ranges.push([code, code]);
  }
  return ranges;
}

Then(
  'the ranges of each guard are the default-ignorable code points and the blank Braille pattern outside the categories of the class',
  function () {
    const expected = rangesOutsideCategories();
    for (const [name, path] of Object.entries(GUARDS)) {
      const read = withReader(
        path,
        'print(json.dumps({"ranges": reader["UNSEEN_RANGES"], "categories": sorted(reader["UNSEEN_CATEGORIES"])}))',
        null,
      );
      assert.deepEqual(
        read,
        { ranges: expected, categories: ['Cc', 'Cf', 'Cn', 'Co', 'Cs', 'Zl', 'Zp'] },
        name,
      );
    }
  },
);

Then(
  'each reader reads every text of the fixture {string} as the TypeScript reader does',
  function (file: string) {
    const { cases } = JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as { cases: { text: string }[] };
    assert.equal(cases.length, 65);
    const texts = cases.map(({ text }) => text);
    const expected = texts.map(visible);
    // No character of the class is left but the line feed, in any reading.
    for (const read of expected)
      assert.deepEqual(
        [...read.matchAll(unseenCharacters())].map(([c]) => c).filter((c) => c !== '\n'),
        [],
      );
    for (const [name, path] of Object.entries(READERS)) {
      assert.deepEqual(
        withReader(path, 'print(json.dumps([reader["visible"](text) for text in data]))', texts),
        expected,
        name,
      );
    }
  },
);

/** A fictitious key of the Console, cut in its body by `character`; no file holds it whole. */
const keyCutBy = (character: string): string => `${['sk', 'ant', 'ab'].join('-')}${character}cdefgh`;
const codePoint = (written: string): string => String.fromCodePoint(Number.parseInt(written.slice(2), 16));

function commentGuard(tool: string, body: string): string {
  const out = python(
    [COMMENT_GUARD],
    JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: tool,
      tool_input: { path: 'a.ts', line: 1, body },
    }),
  ).trim();
  return out === ''
    ? ''
    : (JSON.parse(out) as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput
        .permissionDecisionReason;
}
const INLINE = 'mcp__github_inline_comment__create_inline_comment';

/** What `publisher` says of a finding that quotes `text`: 0 with the comment, 2 when it refuses to write it. */
function published(publisher: string, text: string) {
  const finding = {
    file: 'a.ts',
    line: 1,
    severity: 'HIGH',
    category: 'credential_exposure',
    description: text,
    exploit_scenario: 'A reader takes it.',
    recommendation: 'Mask it.',
    confidence: 0.9,
  };
  return withInput(JSON.stringify({ findings: [finding] }), (stdin) =>
    spawnSync('python3', ['-I', publisher, 'render'], {
      stdio: [stdin],
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    }),
  );
}

Then(
  'a key cut by {word} is {string} by the four readers of a credential',
  function (written: string, verdict: string) {
    assert.ok(verdict === 'found' || verdict === 'not found', verdict);
    const found = verdict === 'found';
    const text = `leak ${keyCutBy(codePoint(written))} here`;
    assert.equal(findCredential(text) !== undefined, found, 'credential-shapes.ts');
    assert.equal(/credential/i.test(commentGuard(INLINE, text)), found, 'comment-guard.py');
    const run = published(PUBLISHER, text);
    assert.equal(run.status, found ? 2 : 0, `publish.py: ${run.stderr}`);
  },
);

Then(
  'a verdict cut by {word} is {string} by the two guards of a verdict',
  function (written: string, verdict: string) {
    assert.ok(verdict === 'refused' || verdict === 'let through', verdict);
    const refused = verdict === 'refused';
    const body = `Ver${codePoint(written)}dict: approve`;
    assert.equal(/verdict/i.test(commentGuard(INLINE, body)), refused, 'comment-guard.py');
    const out = python(
      [BOT_GUARD],
      JSON.stringify({ tool_name: 'mcp__github_comment__update_claude_comment', tool_input: { body } }),
    );
    assert.equal(/deny/.test(out), refused, `bot-guard.py: ${out}`);
  },
);

interface Shapes {
  shapes: { name: string; pattern: string }[];
}
/** A key of nobody, which only a shape added to the file names. */
const LATER_KEY = 'leak later-0123456789 here';
const SHAPES_FILES: Record<string, { change: (file: Shapes) => unknown; status: number; says: RegExp }> = {
  'as committed': { change: (file) => file, status: 0, says: /^$/ },
  'with one more shape': {
    change: (file) => ({ ...file, shapes: [...file.shapes, { name: 'later', pattern: 'later-[0-9]{10}' }] }),
    status: 2,
    says: /the shape of a credential/,
  },
  'without any shape': { change: (file) => ({ ...file, shapes: [] }), status: 1, says: /credential shapes/ },
};

Then(
  'the publisher of the security review reads the shapes {string}: a key only the added shape names is {word}',
  function (kind: string, outcome: string) {
    const { change, status, says } = SHAPES_FILES[kind]!;
    const root = mkdtempSync(join(tmpdir(), 'aos-shapes-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    for (const name of ['claude-security-review', 'claude-review', 'claude/decisions.py'])
      cpSync(join(ROOT, '.github', name), join(root, name), { recursive: true });
    const file = join(root, 'claude-review/credential-shapes.json');
    writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf8')) as Shapes)));
    const run = published(join(root, 'claude-security-review/publish.py'), LATER_KEY);
    assert.equal(run.status, status, run.stderr);
    assert.match(run.stderr, says);
    assert.equal(run.stdout.includes('later-0123456789') ? 'written' : 'refused', outcome);
  },
);
