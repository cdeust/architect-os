import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';

/**
 * A pull request as GitHub holds it, for scripts/ci_review_input.py: a git repository the script fetches the two
 * commits from, and a table that stands for `gh`. The trees are written entry by entry, so that a file may have a name
 * `git add` refuses.
 */

/** The content of a file, and of one that can be run; the target of a link; the commit of a submodule. */
export type Held = string | Buffer | { program: string | Buffer } | { link: string } | { module: string };
export type Tree = Record<string, Held>;
export interface PullCase {
  base: Tree;
  head: Tree;
  /** The path a file of the head had in the base, when GitHub says it was renamed. */
  renamed?: Record<string, string>;
  /** The paths in GitHub's list, when they are not those that differ. */
  listed?: string[];
  /** The heads GitHub says, one read after the other, when they are not the one asked for: `head`, or another commit. */
  heads?: ('head' | 'another')[];
  /** What `gh` says when it is asked for the list of the files, and fails. */
  ghFails?: string;
  /** `gh` never ends when it is asked for the list of the files. */
  ghHangs?: true;
  /** What `git` says when it is asked for the commits, and fails. */
  gitFails?: string;
  /** The repository no longer has the head. */
  headGone?: true;
  env?: Record<string, string>;
  /** What `git` is called with is kept (gitCalls). */
  watched?: true;
  /** What the checkout the writer runs in, the default branch's, holds before it runs. */
  checkout?: (dir: string) => void;
}
interface Pull {
  /** Where the head left its base, and the commit the base is at since. */
  base: string;
  tip: string;
  head: string;
}
const ANOTHER = 'b'.repeat(40);
export const TOKEN = ['ghs', 'F4k3T0k3nOfTh3J0bThatR3ads'].join('_');

function git(cwd: string, args: string[], input?: string): Buffer {
  const { status, stdout, stderr } = withInput(input, (stdin) =>
    spawnSync('git', args, {
      cwd,
      stdio: [stdin],
      maxBuffer: Infinity,
      env: {
        PATH: process.env['PATH'],
        HOME: cwd,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'a',
        GIT_AUTHOR_EMAIL: 'a@b',
        GIT_COMMITTER_NAME: 'a',
        GIT_COMMITTER_EMAIL: 'a@b',
      },
    }),
  );
  assert.equal(status, 0, `git ${args[0]}: ${String(stderr)}`);
  return stdout;
}

const isLink = (held: Held): held is { link: string } => typeof held === 'object' && 'link' in held;
const isModule = (held: Held): held is { module: string } => typeof held === 'object' && 'module' in held;
const isProgram = (held: Held): held is { program: string | Buffer } =>
  typeof held === 'object' && 'program' in held;
const contentOf = (held: Held): string | Buffer => {
  if (isLink(held)) return held.link;
  return isProgram(held) ? held.program : (held as string | Buffer);
};
const modeOf = (held: Held): string => {
  if (isLink(held)) return '120000';
  return isProgram(held) ? '100755' : '100644';
};

/** The blobs of a tree, written by one process whatever their number, by path. */
function blobs(repository: string, scratch: string, tree: Tree): Map<string, string> {
  const files = Object.entries(tree).filter(([, held]) => !isModule(held));
  const names = files.map(([, held], rank) => {
    const file = join(scratch, `blob-${rank}`);
    writeFileSync(file, contentOf(held));
    return `${file}\n`;
  });
  const ids = git(repository, ['hash-object', '-w', '--no-filters', '--stdin-paths'], names.join(''))
    .toString()
    .split('\n');
  return new Map(files.map(([path], rank) => [path, ids[rank]!]));
}

function treeOf(repository: string, tree: Tree, ids: Map<string, string>, under = ''): string {
  const own = Object.keys(tree).filter((path) => path.startsWith(under));
  const names = [...new Set(own.map((path) => path.slice(under.length).split('/')[0]!))];
  const entries = names.map((name) => {
    const path = `${under}${name}`;
    const held = tree[path];
    if (held === undefined) return `040000 tree ${treeOf(repository, tree, ids, `${path}/`)}\t${name}`;
    if (isModule(held)) return `160000 commit ${held.module}\t${name}`;
    return `${modeOf(held)} blob ${ids.get(path)!}\t${name}`;
  });
  return git(repository, ['mktree', '-z', '--missing'], entries.map((entry) => `${entry}\0`).join(''))
    .toString()
    .trim();
}

/** The pull request on its server: its base moved on since, by a file of its own that is no change of the request. */
function pullOf(server: string, { base, head, headGone }: PullCase): Pull {
  const repository = join(server, 'o/r');
  const scratch = join(server, 'scratch');
  mkdirSync(repository, { recursive: true });
  mkdirSync(scratch, { recursive: true });
  git(repository, ['init', '-q']);
  // GitHub gives a commit by its name, whichever branch holds it.
  git(repository, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
  const commit = (tree: Tree, ...parents: string[]): string => {
    const id = treeOf(repository, tree, blobs(repository, scratch, tree));
    const from = parents.flatMap((parent) => ['-p', parent]);
    return git(repository, ['commit-tree', id, ...from, '-m', 'one'])
      .toString()
      .trim();
  };
  const root = commit(base);
  const tip = commit({ ...base, 'late.ts': 'export const late = 1;\n' }, root);
  return { base: root, tip, head: headGone ? ANOTHER : commit(head, root) };
}

const bytesOf = (held: Held | undefined): string =>
  held === undefined ? '' : JSON.stringify(Buffer.isBuffer(held) ? held.toString('base64') : held);

/** What GitHub lists: each path that differs, with the one it had when it was renamed. */
function listOf({ base, head, renamed = {}, listed }: PullCase): object[] {
  const from = new Set(Object.values(renamed));
  const paths = listed ?? [
    ...new Set(
      [...Object.keys(base), ...Object.keys(head)].filter(
        (path) => bytesOf(base[path]) !== bytesOf(head[path]) && !from.has(path),
      ),
    ),
  ];
  return paths.map((filename) =>
    filename in renamed ? { filename, previous_filename: renamed[filename] } : { filename },
  );
}

/**
 * `gh`, answered from a table: each call by its endpoint, through its own `--jq` filter, a list of a hundred at most
 * when it does not ask for the pages; the answers of one endpoint are given one after the other, the last one again.
 */
const GH = `#!/usr/bin/env python3
import json, os, subprocess, sys
table = os.path.join(os.path.dirname(os.path.abspath(__file__)), "answers.json")
with open(table) as file:
    answers = json.load(file)
args = sys.argv[1:]
endpoint = next(arg for arg in args if arg.startswith("repos/"))
held = answers[endpoint]
if held is None:
    os.execvp("sleep", ["sleep", "60"])
if isinstance(held, str):
    sys.exit(held + " \\u001b[31m" + endpoint)
assert args[0] == "api"
body = held.pop(0) if len(held) > 1 else held[0]
with open(table, "w") as file:
    json.dump(answers, file)
if isinstance(body, list) and "--paginate" not in args:
    body = body[:100]
sys.exit(subprocess.run(["jq", "-rc", args[args.index("--jq") + 1]], input=json.dumps(body), text=True).returncode)
`;
/** The `git` of the machine, which first notes what it was called with. */
const WATCHED_GIT = (real: string): string => `#!/usr/bin/env python3
import json, os, sys
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "git.log"), "a") as file:
    file.write(json.dumps({"args": sys.argv[1:], "env": dict(os.environ)}) + "\\n")
os.execv(${JSON.stringify(real)}, ["git", *sys.argv[1:]])
`;
/** The `git` of the machine, whose server answers so, after a byte that is no text. */
const FAILING_GIT = (real: string, said: string): string => `#!/usr/bin/env python3
import os, sys
if "fetch" in sys.argv:
    sys.stderr.buffer.write(b"\\xff")
    sys.exit(${JSON.stringify(said)})
os.execv(${JSON.stringify(real)}, ["git", *sys.argv[1:]])
`;

export interface Ran {
  status: number | null;
  stdout: string;
  stderr: string;
}
/** What `git` was called with, when the case asks for it. */
export interface GitCall {
  args: string[];
  env: Record<string, string>;
}

/**
 * The writer of the input under `scripts`, run in `dir` as the step of the workflow runs it in the checkout of the
 * default branch: `python3 -I`, the two programs it calls on its path.
 */
export function runWriterFor(dir: string, server: string, given: PullCase, scripts: string): Ran {
  const { base, head, tip } = pullOf(server, given);
  writeFileSync(join(dir, 'output'), '');
  given.checkout?.(dir);
  const said = (given.heads ?? ['head']).map((name) => ({
    head: { sha: name === 'head' ? head : ANOTHER },
    base: { sha: tip },
  }));
  const bin = join(server, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'answers.json'),
    JSON.stringify({
      'repos/o/r/pulls/7': said,
      'repos/o/r/pulls/7/files?per_page=100': given.ghHangs ? null : (given.ghFails ?? [listOf(given)]),
      [`repos/o/r/compare/${tip}...${head}?per_page=1`]: [{ merge_base_commit: { sha: base } }],
    }),
  );
  writeFileSync(join(bin, 'gh'), GH);
  const { gitFails, watched } = given;
  const programs = watched || gitFails !== undefined ? ['gh', 'git'] : ['gh'];
  if (watched) writeFileSync(join(bin, 'git'), WATCHED_GIT(programOf('git')));
  if (gitFails !== undefined) writeFileSync(join(bin, 'git'), FAILING_GIT(programOf('git'), gitFails));
  for (const program of programs) chmodSync(join(bin, program), 0o755);
  const { status, stdout, stderr } = spawnSync('python3', ['-I', join(scripts, 'ci_review_input.py')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env['PATH']}`,
      GH_REPO: 'o/r',
      GH_TOKEN: TOKEN,
      GITHUB_SERVER_URL: `file://${server}`,
      PR: '7',
      HEAD_SHA: head,
      GITHUB_OUTPUT: join(dir, 'output'),
      ...given.env,
    },
  });
  return { status, stdout, stderr };
}

/** Where a program is on the path. */
function programOf(name: string): string {
  const found = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim();
  assert.ok(found !== '', `${name} is not on the path`);
  return found;
}

export const gitCalls = (server: string): GitCall[] =>
  readFileSync(join(server, 'bin/git.log'), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as GitCall);
