import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';
import { VERDICT_FILE, meet, resolverSource, resolverWorkspace } from './review-workflows.js';

/**
 * The line of a verdict (.github/claude-review/verdict.json, journal §192): one file for the merge resolver of
 * pipeline-after-merge.yml, which reads a verdict, and for the guard of the comments of claude[bot], which refuses
 * one. The scenarios run the resolver as the workflow embeds it and the guard as a workflow starts it.
 */
const GUARD_DIR = '.github/claude-review';
const GUARD_FILES = ['comment-guard.py', 'credential-shapes.json'];
const RESOLVER = '.github/workflows/pipeline-after-merge.yml';
const REVIEW = '.github/workflows/claude-review.yml';
const UNREADABLE = 'The guard could not read this call.';
const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const ENV = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' };

const committed = (): string => readFileSync(join(ROOT, VERDICT_FILE), 'utf8');
const resolver = (): string => readFileSync(join(ROOT, RESOLVER), 'utf8');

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

function python(driver: string, args: string[], env: Record<string, string> = {}): string {
  const result = spawnSync('python3', ['-I', '-c', driver, ...args], {
    encoding: 'utf8',
    env: { ...ENV, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const LOAD = [
  'import importlib.util, json, re, sys',
  'ns = {"__name__": "resolver_scenario"}',
  'exec(compile(open(sys.argv[1]).read(), "resolver", "exec"), ns)',
  'spec = importlib.util.spec_from_file_location("guard", sys.argv[2])',
  'guard = importlib.util.module_from_spec(spec)',
  'spec.loader.exec_module(guard)',
];

/** The resolver of a workflow and a guard, loaded in one process, each reading its own copy of the file. */
function both<T>(workflow: string, guard: string, lines: string[]): T {
  return scratch((dir) => {
    const source = join(dir, 'resolver.py');
    writeFileSync(source, resolverSource(workflow));
    const out = python([...LOAD, ...lines].join('\n'), [source, guard], {
      GITHUB_WORKSPACE: resolverWorkspace(dir),
    });
    return JSON.parse(out) as T;
  });
}

Then(
  'the committed line of a verdict is read alike by the comment guard and by the merge resolver',
  function () {
    const words = JSON.parse(committed()) as Record<string, string>;
    assert.deepEqual(Object.keys(words), ['label', 'approve', 'block']);
    const read = both<{ resolver: string[]; line: string; exact: string; word: string }>(
      resolver(),
      join(ROOT, GUARD_DIR, 'comment-guard.py'),
      [
        'words = ns["_verdict_words"]()',
        'verdict = guard.Verdict()',
        'print(json.dumps({"resolver": list(words), "line": ns["_verdict_line"](words).pattern,',
        '  "exact": verdict.exact.pattern, "word": verdict.word.pattern}))',
      ],
    );
    const { label, approve, block } = words as { label: string; approve: string; block: string };
    assert.deepEqual(read.resolver, [label, approve, block]);
    assert.equal(read.line, `^${label}: (${approve}|${block})\\s*$`);
    assert.equal(read.exact, `${label}: (${approve}|${block})`);
    assert.equal(read.word, `${[...label].join('[^\\w\\s]*')}[\\W_]*:`);
  },
);

Then(
  'the prompt of the Claude review asks for the two lines the committed line of a verdict gives',
  function () {
    const { label, approve, block } = JSON.parse(committed()) as Record<string, string>;
    assert.ok(
      readFileSync(join(ROOT, REVIEW), 'utf8').includes(
        `then "${label}: ${approve}" or "${label}: ${block}"`,
      ),
      'the prompt of the review names other lines than the file',
    );
  },
);

/**
 * The advice of the prompt of the review, which names the line the guard refuses elsewhere: held to the label of the
 * file, like the two lines it asks for. An AssertionError for a prompt that names another word.
 */
function assertPromptNamesLabel(workflow: string, label: string): void {
  assert.ok(
    workflow.includes(`or a line "${label}:" anywhere but the end of the tracking comment, is refused`),
    'the prompt of the review names another line than the one the guard refuses',
  );
}

Then(
  'the prompt of the Claude review names the line the guard refuses by the label of the committed line of a verdict, and a prompt that names another is refused',
  function () {
    const { label } = JSON.parse(committed()) as { label: string };
    const workflow = readFileSync(join(ROOT, REVIEW), 'utf8');
    assertPromptNamesLabel(workflow, label);
    const other = workflow.replace(`a line "${label}:" anywhere`, 'a line "Decision:" anywhere');
    assert.notEqual(other, workflow);
    assert.throws(() => assertPromptNamesLabel(other, label), assert.AssertionError);
    // The same prompt beside a second file is refused too: the advice follows the file, not the other way.
    assert.throws(() => assertPromptNamesLabel(workflow, 'Decision'), assert.AssertionError);
  },
);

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

Then(
  'a copy of the line of a verdict {} makes the merge resolver fail without merging',
  function (change: string) {
    const merged = (calls: string[]) => calls.some((call) => call.startsWith('["PUT"'));
    const calls: string[] = [];
    const held = meet(resolver(), 'Claude approves this head', calls, changed(change));
    assert.equal(held.code, 1, held.out);
    assert.match(held.err, /^post-merge: /);
    assert.equal(held.outputs, '');
    assert.ok(!merged(calls), 'the resolver merged with a line of a verdict it cannot read');
    // The same pull request with the committed file is merged: the failure is the file's.
    const committedCalls: string[] = [];
    assert.equal(meet(resolver(), 'Claude approves this head', committedCalls).code, 0);
    assert.ok(merged(committedCalls), 'the resolver did not merge with the committed line of a verdict');
  },
);

/**
 * One source, by behaviour: a second valid line of a verdict, with no word of the committed one, given to the
 * resolver of the workflow and to the committed guard. Each reader then reads the second line and no longer the
 * committed one; with the committed file, in the same harness, each does the opposite.
 */
const SECOND = `${JSON.stringify({ label: 'Decision', approve: 'accept', block: 'hold' }, null, 2)}\n`;
const merged = (calls: string[]): boolean => calls.some((call) => call.startsWith('["PUT"'));

/** What the resolver of the workflow does of a situation under a line of a verdict: merged, or the reason it holds. */
function resolved(situation: string, verdictFile?: string): string {
  const calls: string[] = [];
  const ended = meet(resolver(), situation, calls, verdictFile);
  assert.equal(ended.code, 0, ended.err);
  if (merged(calls)) return 'merged';
  const held = /merge held: [^\n]*/.exec(`${ended.out}\n${ended.err}`);
  assert.ok(held !== null, `the resolver neither merged nor held: ${ended.out} ${ended.err}`);
  return held[0];
}

Then(
  'with a second line of a verdict the merge resolver merges on its approval, holds on its block and reads no verdict in the committed line',
  function () {
    const second = JSON.parse(SECOND) as Record<string, string>;
    const first = JSON.parse(committed()) as Record<string, string>;
    for (const key of ['label', 'approve', 'block']) assert.notEqual(second[key], first[key], key);
    const none = 'merge held: Claude has not posted a verdict on this head';
    const block = 'merge held: Claude review verdict is block';
    const read = (verdictFile?: string) => [
      resolved('Claude writes "Decision: accept" on this head', verdictFile),
      resolved('Claude writes "Decision: hold" on this head', verdictFile),
      resolved('Claude approves this head', verdictFile),
      resolved('Claude blocks this head', verdictFile),
    ];
    assert.deepEqual(read(SECOND), ['merged', block, none, none]);
    assert.deepEqual(read(), [none, none, 'merged', block]);
  },
);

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

interface Compared {
  bodies: number;
  spaces: number;
  unread: string[];
  through: [string, string][];
}

/**
 * Every body of the comparison, built from the words and the pattern of the resolver itself; `unread`, those the
 * resolver does not read as a verdict (none, or the comparison proves nothing); `through`, those the guard lets
 * through as an answer of the @claude bot or as an inline comment.
 */
function compare(workflow: string, guard: string): Compared {
  return both<Compared>(workflow, guard, [
    'words = ns["_verdict_words"]()',
    'line = ns["_verdict_line"](words)',
    'label = line.pattern[1:line.pattern.index(":")]',
    'spaces = [chr(i) for i in range(sys.maxunicode + 1) if re.fullmatch(r"\\s", chr(i))]',
    'tails = [""] + spaces + [a + b for a in " \\t\\r" for b in " \\t\\r\\n"]',
    'bodies = []',
    'for word in words[1:]:',
    '    for tail in tails:',
    '        verdict = label + ": " + word + tail',
    '        bodies += [verdict, "Done.\\n" + verdict, verdict + "\\nMore.", "Done.\\n" + verdict + "\\nMore.",',
    '                   "Done.\\r\\n" + verdict + "\\r\\nMore.",',
    '                   "[View job run](https://github.com/o/r/actions/runs/11)\\n" + verdict]',
    'unread = [body for body in bodies if not line.findall(body)]',
    'through = [[tool, body] for body in bodies for tool in (guard.ANSWER, guard.INLINE)',
    '           if guard.decide({"tool_name": tool, "tool_input": {"body": body}}) is None]',
    'print(json.dumps({"bodies": len(bodies), "spaces": len(spaces), "unread": unread, "through": through}))',
  ]);
}

Then(
  'every body the merge resolver reads as a verdict is refused by the comment guard in an answer of the @claude bot and in an inline comment',
  function () {
    const compared = compare(resolver(), join(ROOT, GUARD_DIR, 'comment-guard.py'));
    assert.ok(compared.spaces >= 25, `the resolver takes ${compared.spaces} characters for a space`);
    assert.equal(compared.bodies, 2 * (1 + compared.spaces + 12) * 6);
    assert.deepEqual(compared.unread, [], 'bodies the resolver does not read as a verdict');
    assert.deepEqual(compared.through, [], 'verdicts of the resolver the guard lets through');
  },
);

const DRIFTED: Record<string, () => Compared> = {
  // Each reads the label `Decision` where the other reads the committed one: two sources again.
  'a guard that reads a line of a verdict of its own': () =>
    scratch((dir) =>
      compare(resolver(), guardWith(dir, committed().replace('"label": "Verdict"', '"label": "Decision"'))),
    ),
  'a resolver that reads a line of a verdict of its own': () => {
    const own = resolver().replace(
      'return re.compile(rf"^{label}: ({approve}|{block})\\s*$", re.M)',
      'return re.compile(rf"^Decision: ({approve}|{block})\\s*$", re.M)',
    );
    assert.notEqual(own, resolver());
    return compare(own, join(ROOT, GUARD_DIR, 'comment-guard.py'));
  },
};

Then('the comparison of the merge resolver with the comment guard refuses {}', function (copy: string) {
  const drift = DRIFTED[copy];
  assert.ok(drift !== undefined, `no copy named "${copy}"`);
  const compared = drift();
  assert.deepEqual(compared.unread, []);
  assert.ok(compared.through.length > 0, 'the comparison accepted two lines of a verdict');
});

/** The job resolve: the review files of the default branch, then the resolver, and no other step. */
function assertResolveJob(workflow: string): void {
  const doc = parse(workflow) as { jobs: { resolve: { steps: Record<string, unknown>[] } } };
  const steps = doc.jobs.resolve.steps;
  assert.deepEqual(
    steps[0],
    {
      name: 'Checkout the review files of the default branch',
      uses: CHECKOUT,
      with: {
        ref: '${{ github.sha }}',
        path: 'control',
        'fetch-depth': 1,
        'persist-credentials': false,
        'sparse-checkout': '.github/claude-review',
        'sparse-checkout-cone-mode': false,
      },
    },
    'the job resolve does not first take the review files from the commit of its run, without a credential',
  );
  assert.equal(steps.length, 2, 'the job resolve runs another step than the checkout and the resolver');
  const resolve = steps[1] as Record<string, unknown>;
  assert.deepEqual(
    Object.keys(resolve).sort(),
    ['env', 'id', 'name', 'run'],
    'the step of the resolver holds another key',
  );
  assert.deepEqual(
    resolve['env'],
    { GH_TOKEN: '${{ github.token }}' },
    'the resolver is given another environment',
  );
  assert.ok(
    String(resolve['run']).includes('VERDICT_FILE = "control/.github/claude-review/verdict.json"'),
    'the resolver does not read the line of a verdict from the checkout',
  );
}

Then(
  'the job resolve of pipeline-after-merge.yml checks the review files out from the commit of its run, then resolves',
  function () {
    assertResolveJob(resolver());
  },
);

const swap = (text: string, from: string, to: string): string => {
  assert.ok(text.includes(from), `the workflow has no "${from}"`);
  return text.replace(from, to);
};
const CHECKOUT_STEP = /\n {6}- name: Checkout the review files of the default branch\n(?: {8,}.*\n)+/;
const RESOLVE_BREAKS: Record<string, [(yaml: string) => string, RegExp]> = {
  'that takes the review files from the head of the pull request': [
    (yaml) =>
      swap(
        yaml,
        '          ref: ${{ github.sha }}\n          path: control\n',
        '          ref: ${{ github.event.workflow_run.head_sha }}\n          path: control\n',
      ),
    /does not first take the review files from the commit of its run/,
  ],
  'that keeps the credential of its checkout': [
    (yaml) =>
      swap(
        yaml,
        '          path: control\n          fetch-depth: 1\n          persist-credentials: false\n',
        '          path: control\n          fetch-depth: 1\n          persist-credentials: true\n',
      ),
    /does not first take the review files from the commit of its run/,
  ],
  'that checks out the whole repository': [
    (yaml) =>
      swap(
        yaml,
        '          sparse-checkout: .github/claude-review\n          sparse-checkout-cone-mode: false\n      - name: Resolve protected merge\n',
        '      - name: Resolve protected merge\n',
      ),
    /does not first take the review files from the commit of its run/,
  ],
  'without the checkout of the review files': [
    (yaml) => yaml.replace(CHECKOUT_STEP, '\n'),
    /does not first take the review files from the commit of its run/,
  ],
  'that runs a step between the checkout and the resolver': [
    (yaml) =>
      swap(
        yaml,
        '      - name: Resolve protected merge\n',
        '      - name: Rewrite the line of a verdict\n        run: echo "{}" > control/.github/claude-review/verdict.json\n      - name: Resolve protected merge\n',
      ),
    /the job resolve runs another step than the checkout and the resolver/,
  ],
};

Then('a job resolve of pipeline-after-merge.yml {} is refused', function (kind: string) {
  const entry = RESOLVE_BREAKS[kind];
  assert.ok(entry !== undefined, `no broken job resolve named "${kind}"`);
  const [breakIt, because] = entry;
  const broken = breakIt(resolver());
  assert.notEqual(broken, resolver());
  assert.throws(() => assertResolveJob(broken), because);
});
