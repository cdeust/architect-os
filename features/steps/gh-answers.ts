import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';
import { Given, ROOT, Then, stored } from './helpers.js';

const HEAD = 'a'.repeat(40);

/**
 * Each program in Python that starts gh: the answer it is given, where BYTE is one that is no text, how it is asked, and
 * what it says, where U+FFFD stands for that byte.
 */
const READERS: Record<string, { answer: string; asked: string; said: unknown }> = {
  '.github/claude/mention.py': {
    answer: '{"title": "a BYTE b"}',
    asked: 'module["api"]("/issues/1")',
    said: { title: 'a \uFFFD b' },
  },
  '.github/claude-review/receipt.py': {
    // One review of the Codex app, by the account that receipt.py names, whose text holds the byte.
    answer:
      '[[{"user": {"login": "chatgpt-codex-connector[bot]", "type": "Bot", "id": 199175422}, ' +
      `"commit_id": "${HEAD}", "body": "a BYTE b"}]]`,
    asked: 'module["read_codex"](os.environ)',
    said: '1',
  },
  '.github/claude-scan/report.py': {
    answer: 'HTTP/2.0 200 OK\r\nEtag: a BYTE b\r\n\r\n{"title": "a BYTE b"}',
    asked: 'module["Forge"](os.environ).call("issues/1", (), None)',
    said: [200, { etag: 'a \uFFFD b' }, '{"title": "a \uFFFD b"}'],
  },
  '.github/claude-security-review/publish.py': {
    answer: 'https://github.com/o/r/pull/1#a BYTE b',
    asked: 'module["gh"]("pr", "comment", "1")',
    said: 'https://github.com/o/r/pull/1#a \uFFFD b',
  },
  'rattle/record.py': {
    answer: '[{"verificationResult": "a BYTE b"}]',
    asked: 'module["verified"](pathlib.Path("manifest"), "o/r")',
    said: [{ verificationResult: 'a \uFFFD b' }],
  },
  'scripts/ci_publish_version.py': {
    answer: '{"tag_name": "v1", "body": "a BYTE b"}\n{"tag_name": "v2", "body": "c"}\n',
    asked: 'module["releases"]("o/r", "v1")',
    said: [{ tag_name: 'v1', body: 'a \uFFFD b' }],
  },
  'scripts/ci_review_input.py': {
    answer: '{"filename": "a BYTE b"}\n{"filename": "c", "previous_filename": null}\n',
    asked: 'module["listed_files"](module["gh_api"], "o/r", 1)',
    said: [{ filename: 'a \uFFFD b' }, { filename: 'c', previous_filename: null }],
  },
  'scripts/ci_review_runs.py': {
    answer: '{"title": "a BYTE b"}\n{"title": "c"}\n',
    asked: 'module["rows"](module["gh_api"](["repos/o/r/actions/runs"]))',
    said: [{ title: 'a \uFFFD b' }, { title: 'c' }],
  },
  'scripts/ci_rulesets.py': {
    answer: '{"name": "a BYTE b"}',
    asked: 'module["gh_api"]("repos/o/r/rulesets/1")',
    said: '{"name": "a \uFFFD b"}',
  },
};

const PYTHON = `
import json, os, pathlib, runpy, sys
sys.path.insert(0, os.path.dirname(sys.argv[1]))
module = runpy.run_path(sys.argv[1])
said = eval(sys.argv[2])
sys.stdout.buffer.write(json.dumps(said).encode())
`;
type Asked = (file: string) => { status: number | null; stdout: string; stderr: string };

Given(
  'a gh that writes such a byte in its answer and in its messages, on a machine without a language',
  function () {
    const ask: Asked = (file) => {
      const folder = mkdtempSync(join(tmpdir(), 'aos-gh-answers-'));
      try {
        const answer = join(folder, 'answer');
        writeFileSync(answer, Buffer.from(READERS[file]!.answer.replaceAll('BYTE', '\xff'), 'latin1'));
        // Where the text of a program is not UTF-8, Python reads what a child writes in the text of the machine.
        writeFileSync(join(folder, 'gh'), `#!/bin/sh\nprintf 'a \\377 b\\n' >&2\nexec cat '${answer}'\n`);
        chmodSync(join(folder, 'gh'), 0o755);
        const env = {
          PATH: `${folder}${delimiter}${process.env['PATH']}`,
          LC_ALL: 'C',
          GH_TOKEN: 'read',
          GH_REPO: 'o/r',
          GITHUB_REPOSITORY: 'o/r',
          PR: '1',
          HEAD_SHA: HEAD,
        };
        const operands = ['-B', '-c', PYTHON, join(ROOT, file), READERS[file]!.asked];
        return spawnSync('python3', operands, { env, cwd: folder, encoding: 'utf8' });
      } finally {
        rmSync(folder, { recursive: true });
      }
    };
    this.state['ask'] = ask;
  },
);
Then(/^(\S+\.py) gives the answer, with a mark in the place of the byte$/, function (file: string) {
  const { status, stdout, stderr } = stored<Asked>(this, 'ask')(file);
  assert.equal(status, 0, stderr);
  assert.deepEqual(JSON.parse(stdout), READERS[file]!.said);
});

/**
 * The programs in Python that start gh, of the texts it is given: one that holds the name of gh or a path to it, wherever
 * it stands, or a line for a shell that has it as a word. A name put together while the program runs is not seen.
 */
const STARTERS = `
import ast, json, re, sys
STARTS = {"run", "Popen", "call", "check_call", "check_output", "getoutput", "getstatusoutput", "system", "popen"}
def texts(node):
    return [one.value for one in ast.walk(node) if isinstance(one, ast.Constant) and isinstance(one.value, str)]
def is_gh(word):
    return word.rpartition("/")[2] == "gh"
def in_line(node):
    called = isinstance(node, ast.Call) and getattr(node.func, "attr", getattr(node.func, "id", None))
    given = texts(node) if called in STARTS else []
    return any(is_gh(word) for text in given for word in re.split(r"[\\s;&|()]+", text))
def starts(tree):
    return any(map(is_gh, texts(tree))) or any(map(in_line, ast.walk(tree)))
print(json.dumps([name for name, text in json.load(sys.stdin).items() if starts(ast.parse(text))]))
`;
function startersOf(programs: Record<string, string>): string[] {
  const found = withInput(JSON.stringify(programs), (stdin) =>
    spawnSync('python3', ['-I', '-c', STARTERS], { encoding: 'utf8', stdio: [stdin] }),
  );
  assert.equal(found.status, 0, found.stderr);
  return (JSON.parse(found.stdout) as string[]).sort();
}
Then('the programs in Python that start gh are those that are asked with such a byte', () => {
  const listed = ['ls-files', '-co', '--exclude-standard', '-z', '--', '*.py', ':!features/'];
  const files = execFileSync('git', listed, { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  assert.ok(files.length > Object.keys(READERS).length);
  const programs = Object.fromEntries(files.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]));
  assert.deepEqual(startersOf(programs), Object.keys(READERS).sort());
});
Then(
  /^a program that holds (.+) is (taken for one that starts gh|left aside)$/,
  (text: string, said: string) => {
    assert.deepEqual(startersOf({ 'it.py': text }), said === 'left aside' ? [] : ['it.py']);
  },
);
