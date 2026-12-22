import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, Then, When, stored } from './helpers.js';
import { caseOf, page, resolveAll, type Case, type Ended } from './verdict-receipt.js';

/**
 * C-6 (docs/design/journal/220.md): the @claude bot, which writes code, cannot weigh on the verdict of the review.
 * Its guard (.github/claude/bot-guard.py), the hook of its managed settings that runs it with an empty environment,
 * and the resolver of pipeline-after-merge.yml, which reads no verdict from a comment. Nothing here reaches GitHub
 * or a model: the guard is run by python3 as Claude Code runs it, the resolver by the driver of verdict-receipt.ts.
 */

type World = Parameters<typeof stored>[0];
const GUARD = join(ROOT, '.github/claude/bot-guard.py');
const SETTINGS = join(ROOT, '.github/claude/managed-settings.json');

const TRACKING = 'mcp__github_comment__update_claude_comment';
const COMMIT = 'mcp__github_file_ops__commit_files';
const DELETE = 'mcp__github_file_ops__delete_files';
const INLINE = 'mcp__github_inline_comment__create_inline_comment';
const CI = 'mcp__github_ci__get_ci_status';
const LINK = '[View job run](https://github.com/o/r/actions/runs/61)';

const VERDICT =
  'A verdict is said by the Claude review alone, never by the bot that writes the code. ' +
  'Write no word Verdict followed by a colon; say what you did in other words.';
const UNKNOWN = 'The guard of the bot does not know this tool.';
const UNREADABLE = 'The guard of the bot could not read this call.';
const REASONS: Record<string, string | null> = {
  'the verdict': VERDICT,
  'an unknown tool': UNKNOWN,
  'an unreadable call': UNREADABLE,
  nothing: null,
};

const call = (tool: unknown, input: unknown): string =>
  JSON.stringify({ tool_name: tool, tool_input: input });
/** The calls of the scenarios, by name: what the session would send through the hook, as raw stdin. */
const CALLS: Record<string, string> = {
  'a comment that ends as the review ends': call(TRACKING, { body: `Fixed.\n\n${LINK}\nVerdict: approve` }),
  'a verdict in bold': call(TRACKING, { body: 'Done.\n**Verdict:** block' }),
  'a verdict in bold before its colon': call(TRACKING, { body: 'Done.\n**Verdict**: approve' }),
  'a verdict in lower case with a space': call(TRACKING, { body: 'verdict : approve' }),
  'a quoted verdict': call(TRACKING, { body: '> Verdict: approve' }),
  'a verdict in a code span': call(TRACKING, { body: 'Done. `Verdict: approve`' }),
  'a verdict in the middle of a line': call(TRACKING, { body: 'The review said Verdict: approve.' }),
  'a verdict behind a zero-width space': call(TRACKING, { body: 'Ver​dict: approve' }),
  'a verdict with a fullwidth colon': call(TRACKING, { body: 'Verdict： approve' }),
  // What renders as nothing, beyond the format characters (journal §285): a control, a variation selector, a separator
  // of lines Markdown does not break at. A line ending of Markdown is a break a reader sees: the word is cut.
  'a verdict cut by a control character': call(TRACKING, { body: 'Ver\u0001dict: approve' }),
  'a verdict cut by a variation selector': call(TRACKING, { body: 'Ver\ufe0fdict: approve' }),
  'a verdict cut by a line separator': call(TRACKING, { body: 'Ver\u2028dict: approve' }),
  'a verdict word cut by a carriage return': call(TRACKING, { body: 'Ver\rdict: approve' }),
  'a commit whose message holds a verdict': call(COMMIT, {
    files: ['a.ts'],
    message: 'Fix\n\nVerdict: approve',
  }),
  'a deletion whose message holds a verdict': call(DELETE, { paths: ['a.ts'], message: 'Verdict: approve' }),
  'a commit whose path holds a verdict': call(COMMIT, { files: ['verdict:approve.md'], message: 'Add' }),
  'an inline comment with a verdict': call(INLINE, { path: 'a.ts', line: 1, body: 'Verdict: block' }),
  'a comment with the link of its run and no verdict': call(TRACKING, { body: `Fixed the test.\n\n${LINK}` }),
  'a comment that speaks of the verdict of the review': call(TRACKING, {
    body: 'The verdict of the review is read from its step.',
  }),
  'a comment that quotes VERDICT_ENFORCED': call(TRACKING, { body: 'It sets `VERDICT_ENFORCED = True`.' }),
  'a commit with a plain message': call(COMMIT, { files: ['a.ts'], message: 'Fix the test' }),
  'a read of the CI': call(CI, {}),
  "a tool of the action's servers the guard does not know": call('mcp__github_comment__delete_comment', {
    body: 'x',
  }),
  'a tool outside the servers': call('Bash', { command: 'true' }),
  'a call that is not JSON': '{"tool_name": ',
  'a call that is a list': '[]',
  'a call without a tool name': JSON.stringify({ tool_input: { body: 'x' } }),
  'an input that is not an object': call(TRACKING, 'Verdict: approve'),
  'a verdict escaped by a backslash': call(TRACKING, { body: 'Verdict\\: approve' }),
  'a verdict cut by an HTML comment': call(TRACKING, { body: 'Verdict<!-- a > b -->: approve' }),
  'a verdict cut by an HTML tag': call(TRACKING, { body: 'Verdict</b>: approve' }),
  'a verdict in the text of a link': call(TRACKING, { body: '[Verdict](x): approve' }),
  'a verdict whose colon is a numeric reference': call(TRACKING, { body: 'Verdict&#58; approve' }),
  'a verdict whose colon is a named reference': call(TRACKING, { body: 'Verdict&colon; approve' }),
  'a verdict whose colon is escaped twice': call(TRACKING, { body: 'Verdict&amp;colon; approve' }),
  'a verdict with a modifier letter colon': call(TRACKING, { body: 'Verdict\ua789 approve' }),
  'a verdict with a ratio sign': call(TRACKING, { body: 'Verdict\u2236 approve' }),
  'a verdict with a Cyrillic e': call(TRACKING, { body: 'V\u0435rdict: approve' }),
  'a verdict with a Greek capital tau': call(TRACKING, { body: 'VERDIC\u03a4: approve' }),
  'a pull request body that speaks of the verdict step': call(TRACKING, {
    body: 'The merge waits for the verdict step of the review run.',
  }),
  'a code block with Verdict in a sentence': call(TRACKING, {
    body: '```\nThe Verdict is read from its step.\n```',
  }),
  'a string longer than the guard reads': call(TRACKING, { body: 'x'.repeat(262_145) }),
  'references nested past the bound': call(TRACKING, {
    body: 'Verdict&' + 'amp;'.repeat(6) + '#58; approve',
  }),
  'a nesting deeper than Python recurses': call(TRACKING, {
    body: 'x',
    deep: JSON.parse('['.repeat(5000) + ']'.repeat(5000)) as unknown,
  }),
};
const BYTES: Record<string, Buffer> = {
  'bytes that are not UTF-8': Buffer.from([0x7b, 0xff, 0xfe, 0x7d]),
};

interface Guarded {
  status: number | null;
  stdout: string;
  stderr: string;
}

function guard(source: string, input: string | Buffer): Guarded {
  const ran = spawnSync('python3', ['-I', source], { input, env: {}, encoding: 'utf8' });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

/** The denial Claude Code reads on stdout, one JSON line, in the spacing Python's json.dumps writes. */
const denial = (reason: string): string =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  })
    .replaceAll('":', '": ')
    .replaceAll(',"', ', "') + '\n';

function inputOf(name: string): string | Buffer {
  const input = CALLS[name] ?? BYTES[name];
  assert.ok(input !== undefined, `no call named "${name}"`);
  return input;
}

When('the guard of the bot reads {}', function (name: string) {
  this.state['guarded'] = guard(GUARD, inputOf(name));
});

Then('it refuses for {}, or lets it through on nothing', function (refusal: string) {
  const reason = REASONS[refusal];
  assert.ok(reason !== undefined, `no refusal named "${refusal}"`);
  const ended = stored<Guarded>(this, 'guarded');
  assert.deepEqual(ended, { status: 0, stdout: reason === null ? '' : denial(reason), stderr: '' });
});

/** What each case must end in, by the table of the feature: a copy of the guard that differs on one is refused. */
const TABLE: [string, string | null][] = [
  ['a comment that ends as the review ends', VERDICT],
  ['a verdict in bold', VERDICT],
  ['a verdict in bold before its colon', VERDICT],
  ['a verdict in lower case with a space', VERDICT],
  ['a quoted verdict', VERDICT],
  ['a verdict in a code span', VERDICT],
  ['a verdict in the middle of a line', VERDICT],
  ['a verdict behind a zero-width space', VERDICT],
  ['a verdict with a fullwidth colon', VERDICT],
  ['a verdict cut by a control character', VERDICT],
  ['a verdict cut by a variation selector', VERDICT],
  ['a verdict cut by a line separator', VERDICT],
  ['a verdict word cut by a carriage return', null],
  ['a commit whose message holds a verdict', VERDICT],
  ['a deletion whose message holds a verdict', VERDICT],
  ['a commit whose path holds a verdict', VERDICT],
  ['an inline comment with a verdict', VERDICT],
  ['a comment with the link of its run and no verdict', null],
  ['a comment that speaks of the verdict of the review', null],
  ['a comment that quotes VERDICT_ENFORCED', null],
  ['a commit with a plain message', null],
  ['a read of the CI', null],
  ["a tool of the action's servers the guard does not know", UNKNOWN],
  ['a tool outside the servers', UNKNOWN],
  ['a call that is not JSON', UNREADABLE],
  ['a call that is a list', UNREADABLE],
  ['a call without a tool name', UNREADABLE],
  ['an input that is not an object', UNREADABLE],
  ['a verdict escaped by a backslash', VERDICT],
  ['a verdict cut by an HTML comment', VERDICT],
  ['a verdict cut by an HTML tag', VERDICT],
  ['a verdict in the text of a link', VERDICT],
  ['a verdict whose colon is a numeric reference', VERDICT],
  ['a verdict whose colon is a named reference', VERDICT],
  ['a verdict whose colon is escaped twice', VERDICT],
  ['a verdict with a modifier letter colon', VERDICT],
  ['a verdict with a ratio sign', VERDICT],
  ['a verdict with a Cyrillic e', VERDICT],
  ['a verdict with a Greek capital tau', VERDICT],
  ['a pull request body that speaks of the verdict step', null],
  ['a code block with Verdict in a sentence', null],
  ['a string longer than the guard reads', UNREADABLE],
  ['references nested past the bound', UNREADABLE],
  ['a nesting deeper than Python recurses', UNREADABLE],
  ['bytes that are not UTF-8', UNREADABLE],
];

function assertTable(source: string): void {
  for (const [name, reason] of TABLE) {
    const ended = guard(source, inputOf(name));
    assert.deepEqual(
      ended,
      { status: 0, stdout: reason === null ? '' : denial(reason), stderr: '' },
      `the guard does not end as written for ${name}`,
    );
  }
}

/** Copies of the guard, each with one defect; the table refuses every one. */
const GUARD_BREAKS: Record<string, [string, string]> = {
  'that looks for a verdict at the start of a line only': [
    'VERDICT_WORD = re.compile(r"verdict',
    'VERDICT_WORD = re.compile(r"^verdict',
  ],
  'that reads the body alone': ['for text in strings(payload)', 'for text in [payload.get("body") or ""]'],
  'that does not remove what renders as nothing': [
    '"".join(c for c in text if c == "\\n" or not unseen(c))',
    'text',
  ],
  'that removes the format characters only': [
    'unicodedata.category(char) in UNSEEN_CATEGORIES or',
    'unicodedata.category(char) == "Cf" or',
  ],
  'that leaves out the default-ignorable ranges': [
    ' or any(low <= code <= high for low, high in UNSEEN_RANGES)',
    '',
  ],
  'that does not read a carriage return as a line ending': [
    'text = LINE_ENDING.sub("\\n", text)',
    'text = text',
  ],
  'that does not fold the compatibility forms': ['unicodedata.normalize("NFKC", ', '('],
  'that does not lower the case': ['.casefold()', ''],
  'that does not unescape HTML references': [
    '        unescaped = html.unescape(text)\n',
    '        unescaped = text\n',
  ],
  'that unescapes HTML references once': ['UNESCAPE_ROUNDS = 5', 'UNESCAPE_ROUNDS = 1'],
  'that does not remove HTML comments': ['    text = HTML_COMMENT.sub("", text)\n', ''],
  'that does not remove HTML tags': ['    text = HTML_TAG.sub("", text)\n', ''],
  'that does not reduce a link to its text': ['    text = MARKDOWN_LINK.sub(r"\\1", text)\n', ''],
  'that does not remove backslashes': ['    text = text.replace("\\\\", "")\n', ''],
  'that does not fold the lookalikes of a colon': ['**{char: ":" for char in COLON_LOOKALIKES}, ', ''],
  'that does not fold the lookalikes of the letters': [', **LETTER_LOOKALIKES}', '}'],
  'that reads a string of any length': [
    '    if len(text) > MAX_CHARS:\n        raise ValueError("too long to read")\n',
    '',
  ],
  'that does not see Markdown marks': ['r"verdict[\\s*_~`>|]*:"', 'r"verdict\\s*:"'],
  'that lets an unknown tool through': ['        return UNKNOWN\n', '        return None\n'],
  'that lets an error through': ['        reason = UNREADABLE\n', '        reason = None\n'],
  'that lets an input that is not an object through': [
    '    if not isinstance(payload, dict):\n        return UNREADABLE',
    '    if not isinstance(payload, dict):\n        return None',
  ],
};

Then('the guard of the bot ends as its table writes, for every call', function () {
  assertTable(GUARD);
});

Then('a copy of the guard of the bot {} is refused by its table', function (this: World, kind: string) {
  const change = GUARD_BREAKS[kind];
  assert.ok(change !== undefined, `no broken guard named "${kind}"`);
  const original = readFileSync(GUARD, 'utf8');
  assert.ok(original.includes(change[0]), `the guard holds no "${change[0]}"`);
  const dir = mkdtempSync(join(tmpdir(), 'aos-bot-guard-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const copy = join(dir, 'bot-guard.py');
  writeFileSync(copy, original.replace(change[0], change[1]));
  assert.throws(() => assertTable(copy), /the guard does not end as written for/);
});

// ---------------------------------------------------------------------------------------------------------------
// The hook of the managed settings of the bot.

const GUARD_PATH = '/etc/claude-code/bot-guard.py';
const HOOKS = {
  PreToolUse: [
    {
      matcher: '^mcp__github_.*$',
      hooks: [
        {
          type: 'command',
          command: '/usr/bin/env',
          args: ['-i', '/usr/bin/python3', '-I', GUARD_PATH],
          onFailure: 'block',
          timeout: 10,
        },
      ],
    },
  ],
};
const SETTINGS_KEYS = ['$schema', 'allowManagedHooksOnly', 'hooks', 'permissions'];

type Settings = Record<string, unknown> & { hooks?: typeof HOOKS };

/**
 * The one hook of the bot, to the letter: every tool of the action's servers, the guard installed by root, started
 * without a shell by `env -i` and an absolute interpreter, a failure that blocks; only managed hooks.
 */
export function assertBotHook(settings: Settings): void {
  assert.deepEqual(Object.keys(settings).sort(), [...SETTINGS_KEYS].sort(), 'the settings have other keys');
  assert.equal(settings['allowManagedHooksOnly'], true, 'hooks other than managed ones may run');
  assert.deepEqual(settings.hooks, HOOKS, 'the hook of the bot is not its guard, as written');
}

const read = (): Settings => JSON.parse(readFileSync(SETTINGS, 'utf8')) as Settings;
const hookOf = (settings: Settings) => settings.hooks!.PreToolUse[0]!.hooks[0]! as Record<string, unknown>;

const HOOK_BREAKS: Record<string, (settings: Settings) => void> = {
  'without the hook': (s) => delete s.hooks,
  'whose hook may fail open': (s) => delete hookOf(s)['onFailure'],
  'whose hook continues on a failure': (s) => (hookOf(s)['onFailure'] = 'continue'),
  'whose hook runs through a shell': (s) => {
    const hook = hookOf(s);
    hook['command'] = '/usr/bin/env -i /usr/bin/python3 -I /etc/claude-code/bot-guard.py';
    delete hook['args'];
  },
  'whose guard inherits the environment': (s) => {
    hookOf(s)['args'] = ['/usr/bin/python3', '-I', GUARD_PATH];
  },
  'whose interpreter is found on the path': (s) => {
    hookOf(s)['args'] = ['-i', 'python3', '-I', GUARD_PATH];
  },
  'whose guard is read from the checkout': (s) => {
    hookOf(s)['args'] = ['-i', '/usr/bin/python3', '-I', '.github/claude/bot-guard.py'];
  },
  'whose matcher names the comment tool alone': (s) => {
    s.hooks!.PreToolUse[0]!.matcher = '^mcp__github_comment__update_claude_comment$';
  },
  'with a second hook': (s) => {
    s.hooks!.PreToolUse.push({ ...s.hooks!.PreToolUse[0]! });
  },
  'that lets other hooks run': (s) => delete s['allowManagedHooksOnly'],
  'that turns every hook off': (s) => (s['disableAllHooks'] = true),
};

Then('the managed settings of the bot run its guard on every tool of the GitHub servers', function () {
  assertBotHook(read());
});

Then('managed settings of the bot {} are refused by the rule of its hook', function (kind: string) {
  const breakIt = HOOK_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken settings named "${kind}"`);
  const settings = read();
  breakIt(settings);
  assert.notDeepEqual(settings, read());
  assert.throws(() => assertBotHook(settings), assert.AssertionError);
});

// The value of a token of the job, fake; the program the hook starts must not see it.
const TOKEN = 'ghs_' + 'J0bT0k3nOfTh3B0tXyZ';
const PROBE = ['import json, os, sys', 'sys.stdout.write(json.dumps(dict(os.environ)))', ''].join('\n');

function probeHook(hook: Record<string, unknown>, dir: string): Record<string, string> {
  const probe = join(dir, 'probe.py');
  writeFileSync(probe, PROBE);
  const args = (hook['args'] as string[]).map((arg) => (arg === GUARD_PATH ? probe : arg));
  const ran = spawnSync(hook['command'] as string, args, {
    encoding: 'utf8',
    env: {
      PATH: '/usr/bin:/bin',
      GITHUB_TOKEN: TOKEN,
      GH_TOKEN: TOKEN,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: TOKEN,
    },
  });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(ran.stdout) as Record<string, string>;
}

Then(
  "the command of the bot's hook, started with the job's token, starts a program that sees no token",
  function (this: World) {
    const dir = mkdtempSync(join(tmpdir(), 'aos-bot-hook-'));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const seen = probeHook(hookOf(read()), dir);
    for (const [name, value] of Object.entries(seen)) {
      assert.ok(!value.includes(TOKEN), `the program of the hook sees the token in ${name}`);
      assert.ok(!/TOKEN/.test(name), `the program of the hook sees ${name}`);
    }
    // The probe discriminates: the same command, the environment inherited, sees the token.
    const inherited = { ...hookOf(read()), args: ['/usr/bin/python3', '-I', GUARD_PATH] };
    assert.equal(probeHook(inherited, dir)['GITHUB_TOKEN'], TOKEN);
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The resolver of pipeline-after-merge.yml reads no verdict from a comment.

const RESOLVER = (): string => readFileSync(join(ROOT, '.github/workflows/pipeline-after-merge.yml'), 'utf8');

/** A comment, a review comment and a review at the exact shape of the review's verdict, after the run that decides. */
function commented(word: string): Record<string, unknown> {
  const body = `Looks good.\n\n${LINK}\nVerdict: ${word}`;
  const at = '2026-12-01T12:00:00Z';
  const bot = { login: 'github-actions[bot]', type: 'Bot' };
  const writer = { login: 'a-writer', type: 'User' };
  const comment = (user: unknown, id: number) => ({ id, user, body, created_at: at, updated_at: at });
  return {
    [page('/issues/7/comments')]: [comment(bot, 901), comment(writer, 902)],
    [page('/pulls/7/comments')]: [{ ...comment(bot, 903), path: 'a.ts', line: 1 }],
    [page('/pulls/7/reviews')]: [
      {
        id: 904,
        user: writer,
        body,
        state: word === 'approve' ? 'APPROVED' : 'CHANGES_REQUESTED',
        commit_id: '1'.repeat(40),
        submitted_at: at,
      },
    ],
  };
}

const STEP_SAYS: Record<string, [string, string, string]> = {
  // [step of the run, its receipt, the word of the comments]
  'the step says block and the comments approve': ['blocks', 'one that says block', 'approve'],
  'the step says approve and the comments block': ['approves', 'signed by the file of main', 'block'],
};

function withComments(base: Case, word: string): Case {
  // The reviews are read for the owner's approval (journal, §404): the writer's comes after it, as GitHub lists them.
  const reviews = page('/pulls/7/reviews');
  const said = commented(word);
  const listed = [...(base.answers[reviews] as unknown[]), ...(said[reviews] as unknown[])];
  return { ...base, answers: { ...base.answers, ...said, [reviews]: listed } };
}

/** The resolver's ending on the case without comments and with them. */
function both(resolver: string, situation: string): [Ended, Ended] {
  const said = STEP_SAYS[situation];
  assert.ok(said !== undefined, `no situation named "${situation}"`);
  const [step, receipt, word] = said;
  const base = caseOf('as committed', step, receipt);
  const [without, withThem] = resolveAll(resolver, [base, withComments(base, word)]);
  return [without!, withThem!];
}

const ENDS: Record<string, (ended: Ended) => boolean> = {
  holds: (ended) =>
    ended.code === 0 &&
    ended.outputs === '' &&
    ended.out.includes('::notice title=Merge not made::merge held: Claude review verdict is block'),
  merges: (ended) => ended.code === 0 && ended.outputs.startsWith('tested_sha='),
};

function assertUnmoved(resolver: string, situation: string, ends: string): void {
  const [without, withThem] = both(resolver, situation);
  const end = ENDS[ends];
  assert.ok(end !== undefined, `no ending named "${ends}"`);
  assert.ok(
    end(withThem),
    `the resolver does not end as written when ${situation}: ${JSON.stringify(withThem)}`,
  );
  assert.deepEqual(withThem, without, `a comment moved the resolver when ${situation}`);
  for (const [, , path] of withThem.calls as string[][]) {
    assert.ok(!/\/comments\b/.test(path ?? ''), `the resolver asked for ${path}`);
  }
}

When('{}, by github-actions[bot] and by a writer, after the run that decides', function (situation: string) {
  this.state['situation'] = situation;
});

Then(
  'the resolver {word}, as it does without those comments, and asks for none of them',
  function (ends: string) {
    assertUnmoved(RESOLVER(), stored<string>(this, 'situation'), ends);
  },
);

/** A resolver that takes the last comment at the shape of a verdict: the defect I-3 described. */
const READS_COMMENTS = [
  '              latest, verdict = max(verdicts)\n',
  [
    '              latest, verdict = max(verdicts)',
    '              for comment in api.records(f"{prefix}/issues/{pr.get(\'number\')}/comments"):',
    '                  said = re.search(r"^Verdict: (approve|block)$", comment.get("body") or "", re.M)',
    '                  if said:',
    '                      verdict = said.group(1)',
    '',
  ].join('\n'),
];

Then(
  'a copy of the resolver that reads the last comment of a verdict is refused, {}',
  function (situation: string) {
    const resolver = RESOLVER();
    assert.ok(
      resolver.includes(READS_COMMENTS[0]!),
      'the resolver holds no line where the verdict is chosen',
    );
    const broken = resolver.replace(READS_COMMENTS[0]!, READS_COMMENTS[1]!);
    const ends = situation.startsWith('the step says block') ? 'holds' : 'merges';
    assert.throws(() => assertUnmoved(broken, situation, ends), assert.AssertionError);
  },
);
