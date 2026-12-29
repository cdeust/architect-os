import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';
import { Given, ROOT, Then, stored } from './helpers.js';

const HEAD = 'a'.repeat(40);

/**
 * Each program in Python that starts gh: the answer it is given, where BYTE is one that is no text, how it is asked, and
 * what it says, where U+FFFD stands for that byte. The one that posts reads no answer: it says how gh ended.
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
    asked: 'module["post_one"]("a finding")',
    said: 0,
  },
  'rattle/record.py': {
    answer: '[{"verificationResult": "a BYTE b"}]',
    asked: 'module["verified"](pathlib.Path("manifest"), "o/r")',
    said: [{ verificationResult: 'a \uFFFD b' }],
  },
  'scripts/ci_job_retry.py': {
    answer: '[[{"message": "a BYTE b"}], [{"message": "c"}]]',
    asked: 'module["pages"](module["gh_api"], "repos/o/r/check-runs/1/annotations")',
    said: [[{ message: 'a \uFFFD b' }], [{ message: 'c' }]],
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
};

const PYTHON = `
import json, os, pathlib, runpy, sys
sys.path.insert(0, os.path.dirname(sys.argv[1]))
module = runpy.run_path(sys.argv[1])
said = eval(sys.argv[2])
sys.stdout.buffer.write(json.dumps(said).encode())
`;
/** Asks a program, on a machine without a language, a gh whose answer holds `written` in the place of BYTE. */
function said(file: string, written: string): unknown {
  const { answer: text, asked } = READERS[file]!;
  const folder = mkdtempSync(join(tmpdir(), 'aos-gh-answers-'));
  try {
    const answer = join(folder, 'answer');
    writeFileSync(answer, Buffer.from(text.replaceAll('BYTE', written), 'latin1'));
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
    const operands = ['-B', '-c', PYTHON, join(ROOT, file), asked];
    const { status, stdout, stderr } = spawnSync('python3', operands, { env, cwd: folder, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

Given(
  'a gh that writes such a byte in its answer and in its messages, on a machine without a language',
  function () {
    this.state['written'] = '\xff';
  },
);
Given('a gh that writes U+0085 in its answer', function () {
  // The two bytes of U+0085 in UTF-8.
  this.state['written'] = '\xc2\x85';
});
Then(/^(\S+\.py) gives the answer, with a mark in the place of the byte$/, function (file: string) {
  assert.deepEqual(said(file, stored<string>(this, 'written')), READERS[file]!.said);
});
Then(/^(\S+\.py) gives the answer, with that character as it is$/, function (file: string) {
  const whole = JSON.stringify(READERS[file]!.said).replaceAll('\uFFFD', '\u0085');
  assert.deepEqual(said(file, stored<string>(this, 'written')), JSON.parse(whole));
});

/** The programs whose text holds a command of gh: a list that begins with it, or a line given to a shell. */
const STARTERS = `
import ast, json, sys
SHELLS = {"run", "Popen", "call", "check_call", "check_output", "getoutput", "getstatusoutput", "system", "popen"}
def starts(node):
    if isinstance(node, (ast.List, ast.Tuple)) and node.elts:
        return isinstance(node.elts[0], ast.Constant) and node.elts[0].value == "gh"
    if not isinstance(node, ast.Call) or not node.args or not isinstance(node.func, ast.Attribute):
        return False
    said = node.args[0].values[0] if isinstance(node.args[0], ast.JoinedStr) else node.args[0]
    return node.func.attr in SHELLS and isinstance(said, ast.Constant) and str(said.value).startswith("gh ")
files = json.load(sys.stdin)
print(json.dumps([file for file in files if any(map(starts, ast.walk(ast.parse(open(file, "rb").read()))))]))
`;
Then('the programs in Python that start gh are those that are asked with such a byte', () => {
  const listed = ['ls-files', '-co', '--exclude-standard', '-z', '--', '*.py', ':!features/'];
  const files = execFileSync('git', listed, { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  assert.ok(files.length > Object.keys(READERS).length);
  const found = withInput(JSON.stringify(files), (stdin) =>
    spawnSync('python3', ['-I', '-c', STARTERS], { cwd: ROOT, encoding: 'utf8', stdio: [stdin] }),
  );
  assert.equal(found.status, 0, found.stderr);
  assert.deepEqual((JSON.parse(found.stdout) as string[]).sort(), Object.keys(READERS).sort());
});
