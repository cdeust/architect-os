import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/** rattle/prove.sh with Bazel, Rattle, git, curl and GitHub replaced (docs/design/journal/430.md). */

const RATTLE = join(ROOT, 'rattle');
const COMMIT = 'a'.repeat(40);
const PROGRAMS = ['alpha', 'beta'];
/** The program that decides whether the others are proved: its table is the committed one. */
const RECORD = 'proof_record';
const READER = '.github/claude/decisions.py';

/** The three answers of Bazel: the build, that of a weakened set, the end. PROOF and WEAKENED choose how each ends. */
const BAZEL = `#!/usr/bin/env bash
printf 'bazel %s\\n' "$*" >> "$TOOL_LOG"
case " $* " in *" shutdown "*) exit 0 ;; esac
if [ ! -x ../build/rattle-upstream/rattle/build/rattle ]; then echo "no compiler" >&2; exit 7; fi
refuse() {
  for name; do
    echo "Checking the theorem of //$name:$name failed: (Exit 1)"
    echo "  --> $name/\${AT:-src/main.rt}:1:1"
  done >&2
  exit 1
}
if grep -q wrong */src/main.rt; then
  case "\${WEAKENED:-refused}" in
    refused) refuse alpha beta ;;
    partly) refuse alpha ;;
    accepted) exit 0 ;;
    breaks) echo "error: no space left on device" >&2; exit 1 ;;
  esac
fi
if [ "\${PROOF:-holds}" = fails ]; then refuse alpha; fi
for name in alpha beta; do
  mkdir -p "bazel-bin/$name"
  printf '#!/bin/sh\\nprintf "%s"\\n' "\${PRINTS:-the table}" > "bazel-bin/$name/$name"
  chmod +x "bazel-bin/$name/$name"
done
mkdir -p "bazel-bin/${RECORD}"
printf '#!/bin/sh\\ncat "$BODIES/${RECORD}.tsv"\\n' > "bazel-bin/${RECORD}/${RECORD}"
chmod +x "bazel-bin/${RECORD}/${RECORD}"
`;
const WEAKENING = `Every program is wrong.

Refused: alpha/src/main.rt
Refused: beta/src/main.rt

--- a/alpha/src/main.rt
+++ b/alpha/src/main.rt
@@ -1 +1 @@
-right
+wrong
--- a/beta/src/main.rt
+++ b/beta/src/main.rt
@@ -1 +1 @@
-right
+wrong
`;
/** GitHub's answers are files. git is the real one, but for the sources of Rattle, which it would fetch. */
const TOOLS: Record<string, string> = {
  git: `case "$1 \${3:-}" in
  init* | *" fetch" | *" checkout") printf 'git %s\\n' "$*" >> "$TOOL_LOG" ;;
  *) PATH="$REAL_PATH" exec git "$@" ;;
esac
if [ "$1" = init ]; then mkdir -p "\${@: -1}"; fi`,
  curl: `for last; do :; done
while [ "$#" -gt 0 ]; do [ "$1" = --output ] && out="$2"; shift; done
if [ -n "\${BODY:-}" ]; then echo "$BODY" > "$out"; else cp "$BODIES/\${last##*/}" "$out"; fi`,
  uname: `case "$1" in -s) echo "\${SYSTEM:-Linux}" ;; -m) echo "\${MACHINE:-x86_64}" ;; esac`,
  gh: `printf 'gh %s %s\\n' "$1" "$2" >> "$TOOL_LOG"
[ "$#" = 2 ] || exit 9
case "$2" in
  *'&page=2') echo '{"artifacts":[],"jobs":[]}'; exit ;;
  repos/owner/server/actions/artifacts\\?name=*) body=artifacts ;;
  repos/owner/server/actions/runs/*/jobs\\?filter=all*) body="\${2%/jobs*}"; body="jobs-\${body##*/}" ;;
  repos/owner/server/actions/runs/*) body="run-\${2##*/}" ;;
  repos/owner/server/git/trees/${COMMIT}\\?recursive=1) body=tree ;;
esac
exec cat "$BODIES/$body.json"`,
  zstd: `while [ "$#" -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done
echo compiler > "$out"`,
};
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const PINS = {
  bazel: { url: 'https://example.test/bazel', sha256: sha256(BAZEL) },
  rattle: {
    source: 'https://example.test/rattle.git',
    commit: COMMIT,
    url: 'https://example.test/rattle.zst',
    sha256: sha256('packed'),
  },
};
const FILES: Record<string, string> = {
  'pins.json': JSON.stringify(PINS),
  'weakened/rule.patch': WEAKENING,
  [`${RECORD}/src/main.rt`]: 'another\n',
  ...Object.fromEntries(
    ['prove.sh', 'record.py', `tables/${RECORD}.tsv`].map((path) => [
      path,
      readFileSync(join(RATTLE, path), 'utf8'),
    ]),
  ),
  [`../${READER}`]: readFileSync(join(ROOT, READER), 'utf8'),
  '../README.md': 'Not an input.\n',
  ...Object.fromEntries(
    PROGRAMS.flatMap((name) => [
      [`${name}/src/main.rt`, 'right\n'],
      [`${name}/proofs/Lib.antt`, '-- a proof\n'],
      [`tables/${name}.tsv`, 'the table'],
    ]),
  ),
};

interface Change {
  /** The files that differ: `undefined` removes one. */
  files?: Record<string, string | undefined>;
  /** What else is done to the folder, before its commit and after it. */
  before?: (folder: string) => void;
  after?: (folder: string) => void;
  env?: Record<string, string>;
  /** What GitHub answers, by the name of the file it is read from. `tree` is what it says of the commit of the run. */
  github?: Record<string, unknown>;
  tree?: (held: TreeOf) => TreeOf;
}
interface TreeOf {
  truncated: boolean;
  tree: { path: string; mode: string; type: string; sha: string }[];
}
interface Proof {
  status: number | null;
  stdout: string;
  stderr: string;
  calls: string[];
  /** What the step gives, and the commit it was run on. */
  output: string;
  commit: string;
  leftBehind: string[];
  unchanged: boolean;
}
const mkdirp = (path: string): string => {
  mkdirSync(path, { recursive: true });
  return path;
};
const put = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const tree = (root: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => [join(parentPath, name), readFileSync(join(parentPath, name), 'utf8')]),
  );

const git = (folder: string, ...args: string[]): string => {
  const env = { PATH: process.env['PATH'], HOME: folder, GIT_CONFIG_NOSYSTEM: '1' };
  const { status, stdout, stderr } = spawnSync('git', ['-C', folder, ...args], { encoding: 'utf8', env });
  assert.equal(status, 0, stderr);
  return stdout;
};
const treeOf = (folder: string): TreeOf => ({
  truncated: false,
  tree: git(folder, 'ls-tree', '-r', '-t', '--full-tree', 'HEAD')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [said, path] = line.split('\t') as [string, string];
      const [mode, type, sha] = said.split(' ') as [string, string, string];
      return { path, mode, type, sha };
    }),
});

function prove(world: ArchitectWorld, change: Change): Proof {
  const { files = {}, before, after, env = {}, github = {}, tree: seen = (held) => held } = change;
  const root = mkdtempSync(join(tmpdir(), 'aos-rattle-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'repository/rattle');
  for (const [path, text] of Object.entries({ ...FILES, ...files })) {
    if (text !== undefined) put(folder, path, text);
  }
  before?.(folder);
  const repository = dirname(folder);
  git(repository, 'init', '--quiet', '-b', 'work');
  git(repository, 'add', '--all');
  git(repository, '-c', 'user.name=a', '-c', 'user.email=a@test', 'commit', '--quiet', '-m', 'The programs');
  after?.(folder);
  put(root, 'bodies/bazel', BAZEL);
  put(root, 'bodies/rattle.zst', 'packed');
  put(root, `bodies/${RECORD}.tsv`, FILES[`tables/${RECORD}.tsv`]!);
  for (const [name, body] of Object.entries({ tree: seen(treeOf(repository)), ...github }))
    put(root, `bodies/${name}.json`, JSON.stringify(body));
  for (const [name, text] of Object.entries(TOOLS)) {
    put(root, `bin/${name}`, `#!/usr/bin/env bash\n${text}\n`);
    chmodSync(join(root, 'bin', name), 0o755);
  }
  mkdirSync(join(root, 'scratch'));
  const held = tree(folder);
  const { status, stdout, stderr } = spawnSync('bash', ['rattle/prove.sh'], {
    encoding: 'utf8',
    cwd: repository,
    env: {
      PATH: [join(root, 'bin'), process.env['PATH']].join(delimiter),
      REAL_PATH: process.env['PATH'],
      TMPDIR: join(root, 'scratch'),
      BODIES: join(root, 'bodies'),
      TOOL_LOG: join(root, 'tools.log'),
      GITHUB_OUTPUT: join(root, 'output'),
      ...env,
    },
  });
  const read = (path: string): string | undefined =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;
  return {
    status,
    stdout,
    stderr,
    calls: (read('tools.log') ?? '').split('\n').filter(Boolean),
    output: read('output') ?? '',
    commit: git(repository, 'rev-parse', 'HEAD').trim(),
    leftBehind: readdirSync(join(root, 'scratch')),
    unchanged: JSON.stringify(held) === JSON.stringify(tree(folder)),
  };
}

const REDS: Record<string, Change> = {
  'a proof fails': { env: { PROOF: 'fails' } },
  'a program prints another table': { env: { PRINTS: 'another table' } },
  'a table has no program': { files: { 'tables/gamma.tsv': '' } },
  'a program has no table': { files: { 'tables/beta.tsv': undefined } },
  'a weakened set is accepted': { env: { WEAKENED: 'accepted' } },
  'one program of a weakened set is accepted': { env: { WEAKENED: 'partly' } },
  'a weakened set is refused at another place': { env: { AT: 'BUILD.bazel' } },
  'the build of a weakened set breaks': { env: { WEAKENED: 'breaks' } },
  'a weakened set no longer applies': { files: { 'beta/src/main.rt': 'other\n' } },
  'a weakened set names no file': {
    files: { 'weakened/rule.patch': WEAKENING.replaceAll('Refused', 'Changed') },
  },
  'the compiler is not the pinned one': { env: { BODY: 'other' } },
  'a pin is empty': {
    files: { 'pins.json': JSON.stringify({ ...PINS, bazel: { ...PINS.bazel, sha256: '' } }) },
  },
  'the system is not Linux': { env: { SYSTEM: 'Darwin' } },
  'the machine is not x86-64': { env: { MACHINE: 'aarch64' } },
  'a table is a link': {
    before: (folder) => {
      put(folder, '../elsewhere.tsv', 'the table');
      rmSync(join(folder, 'tables/alpha.tsv'));
      symlinkSync('../../elsewhere.tsv', join(folder, 'tables/alpha.tsv'));
    },
  },
  'an input is a commit of another repository': {
    before: (folder) => {
      git(mkdirp(join(folder, 'gamma')), 'init', '--quiet');
      put(folder, 'gamma/file', '');
      git(join(folder, 'gamma'), 'add', '--all');
      git(
        join(folder, 'gamma'),
        '-c',
        'user.name=a',
        '-c',
        'user.email=a@test',
        'commit',
        '--quiet',
        '-m',
        'One',
      );
    },
  },
  'a file is not in the commit': { after: (folder) => put(folder, 'alpha/proofs/New.antt', '-- a proof\n') },
  'a file is not that of the commit': { after: (folder) => put(folder, 'alpha/src/main.rt', 'wrong\n') },
};
const proofOf = (world: ArchitectWorld): Proof => stored<Proof>(world, 'proof');

When('the proof runs', function () {
  this.state['proof'] = prove(this, {});
});
When(/^the proof runs where (.+)$/, function (what: string) {
  const change = REDS[what];
  assert.ok(change !== undefined, `nothing makes the proof red under the name "${what}"`);
  this.state['proof'] = prove(this, change);
});

const ON_GITHUB = { GITHUB_REPOSITORY: 'owner/server' };
const artifact = (id: number, { branch = 'main', repository = 1, expired = false } = {}) => ({
  expired,
  workflow_run: {
    id,
    head_branch: branch,
    head_sha: COMMIT,
    repository_id: 1,
    head_repository_id: repository,
  },
});
const ENTRY = '.github/workflows/gate-push.yml';
const PROOF_JOB = 'gate / gate-linux-proof / proof';
/** What GitHub says of a run of main that proved these files, but for what differs. */
const proved = ({
  artifacts = [artifact(7)],
  event = 'push',
  path = ENTRY,
  jobs = [
    { name: 'gate / gate-linux', conclusion: 'failure' },
    { name: PROOF_JOB, conclusion: 'success' },
  ] as unknown[],
} = {}): Record<string, unknown> => ({
  artifacts: { artifacts },
  'run-7': { event, path },
  'jobs-7': { jobs },
});
const other = (path: string, change: Partial<TreeOf['tree'][number]>) => (held: TreeOf) => {
  assert.ok(held.tree.some((entry) => entry.path === path));
  return {
    ...held,
    tree: held.tree.map((entry) => (entry.path === path ? { ...entry, ...change } : entry)),
  };
};
const KEPT: Record<string, Pick<Change, 'github' | 'tree'>> = {
  'a push to main left the record': { github: proved() },
  'the merge chain left the record on main': { github: proved({ event: 'workflow_dispatch' }) },
  'a branch and then main left the record': {
    github: proved({ artifacts: [artifact(6, { branch: 'other' }), artifact(7)] }),
  },
  'the proof of main succeeded when it was started again': {
    github: proved({
      jobs: [
        { name: PROOF_JOB, conclusion: 'failure' },
        { name: PROOF_JOB, conclusion: 'success' },
      ],
    }),
  },
  'the artifact of main has expired and its run is there': {
    github: proved({ artifacts: [artifact(7, { expired: true })] }),
  },
  'main had another file beside the inputs': {
    github: proved(),
    tree: other('README.md', { sha: 'b'.repeat(40) }),
  },
};
const UNPROVED: Record<string, Pick<Change, 'github' | 'tree'>> = {
  'there is no record': { github: proved({ artifacts: [] }) },
  'a branch left the record': { github: proved({ artifacts: [artifact(7, { branch: 'other' })] }) },
  'the main of a fork left the record': { github: proved({ artifacts: [artifact(7, { repository: 2 })] }) },
  'a pull request from main left the record': { github: proved({ event: 'pull_request' }) },
  'another workflow of main left the record': { github: proved({ path: '.github/workflows/release.yml' }) },
  'the proof of that run failed': { github: proved({ jobs: [{ name: PROOF_JOB, conclusion: 'failure' }] }) },
  'that run has no job of the proof': {
    github: proved({ jobs: [{ name: 'gate / gate-linux', conclusion: 'success' }] }),
  },
  'the proof of that run has not ended': {
    github: proved({ jobs: [{ name: PROOF_JOB, conclusion: null }] }),
  },
  'that run proved another program': {
    github: proved(),
    tree: other('rattle/alpha/src/main.rt', { sha: 'b'.repeat(40) }),
  },
  'that run read a link where a table is': {
    github: proved(),
    tree: other('rattle/tables/alpha.tsv', { mode: '120000' }),
  },
  'that run had another reader of the tables': {
    github: proved(),
    tree: other(READER, { sha: 'b'.repeat(40) }),
  },
  'that run had one file less': {
    github: proved(),
    tree: (held) => ({
      ...held,
      tree: held.tree.filter(({ path }) => path !== 'rattle/alpha/proofs/Lib.antt'),
    }),
  },
  'GitHub gives a part of the tree of that run': {
    github: proved(),
    tree: (held) => ({ ...held, truncated: true }),
  },
  'GitHub does not know the run': { github: { artifacts: { artifacts: [artifact(7)] } } },
  'GitHub does not answer': {},
};
When(/^the proof runs on GitHub, and (.+)$/, function (what: string) {
  const answers = KEPT[what] ?? UNPROVED[what];
  assert.ok(answers !== undefined, `GitHub gives no answer under the name "${what}"`);
  this.state['proof'] = prove(this, { ...answers, env: ON_GITHUB });
});
When('the proof runs from a directory that has modules named as those it imports', function () {
  const planted = ['hashlib', 'json', 'os', 'pathlib', 'runpy', 'subprocess', 'typing'];
  this.state['proof'] = prove(this, {
    before: (folder) => {
      for (const name of planted) put(folder, `../${name}.py`, 'raise SystemExit("planted")\n');
    },
  });
});

Then(/^it exits 0 and says "(rattle: .+)"$/, function (said: string) {
  const { status, stdout, stderr } = proofOf(this);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(said), stdout);
});
Then(/^it exits 1, says "(.+)" and leaves no record$/, function (said: string) {
  const { status, stdout, stderr, output, leftBehind } = proofOf(this);
  assert.equal(status, 1, stderr);
  assert.ok(`${stdout}${stderr}`.includes(said), `${stdout}${stderr}`);
  assert.ok(!stdout.includes('every program proved'));
  assert.deepEqual([output, leftBehind], ['', []]);
});
Then(
  'it proved the programs, then one weakened set, with the pinned Rattle and the modules of the lock alone',
  function () {
    const { calls } = proofOf(this);
    const bazel = calls.filter((call) => call.startsWith('bazel'));
    assert.deepEqual(
      bazel.map((call) => call.split(' ')[2]),
      ['build', 'build', 'shutdown'],
    );
    for (const build of bazel.slice(0, 2)) {
      assert.match(build, / --sandbox_default_allow_network=false --lockfile_mode=error /);
    }
    assert.ok(calls.some((call) => / fetch --quiet --depth 1 \S+ (\S+)$/.exec(call)?.[1] === COMMIT));
  },
);
Then('it left no file, and the folder is as it was', function () {
  const { leftBehind, unchanged } = proofOf(this);
  assert.deepEqual([leftBehind, unchanged], [[], true]);
});
Then('it asked GitHub alone, and gives the commit without a record', function () {
  const { calls, output, commit } = proofOf(this);
  assert.ok(calls.length > 0 && calls.every((call) => call.startsWith('gh ')), calls.join('\n'));
  assert.equal(output, `commit=${commit}\n`);
});
Then('it gives the commit and the name of its record, for which it asked GitHub', function () {
  const { calls, output, commit } = proofOf(this);
  const [, name, said] = /^record=(rattle-proof-[0-9a-f]{64})\ncommit=(.+)\n$/.exec(output) ?? [];
  assert.ok(name !== undefined, output);
  assert.equal(said, commit);
  assert.equal(calls[0], `gh api repos/owner/server/actions/artifacts?name=${name}&per_page=100&page=1`);
});
Then('it asked GitHub for {int} pages', function (pages: number) {
  assert.equal(proofOf(this).calls.filter((call) => call.startsWith('gh ')).length, pages);
});
Then(
  'the record has another name after a change of each of these:',
  { timeout: 60_000 },
  function (table: DataTable) {
    const changed: Record<string, Change> = {
      'tables/alpha.tsv': {
        files: { 'tables/alpha.tsv': 'another', 'tables/beta.tsv': 'another' },
        env: { PRINTS: 'another' },
      },
      'alpha/src/main.rt': { files: { 'alpha/src/main.rt': 'right\nmore\n' } },
      'pins.json': { files: { 'pins.json': JSON.stringify(PINS, null, 2) } },
      'prove.sh': { files: { 'prove.sh': `${FILES['prove.sh']!}# another\n` } },
      'record.py': { files: { 'record.py': `${FILES['record.py']!}# another\n` } },
      'the reader of the tables': { files: { [`../${READER}`]: `${FILES[`../${READER}`]!}# another\n` } },
      'the mode of a file': { before: (folder) => chmodSync(join(folder, 'pins.json'), 0o755) },
      'a new file': { files: { 'alpha/proofs/Other.antt': '-- another\n' } },
      'weakened/rule.patch': { files: { 'weakened/rule.patch': `Also: ${WEAKENING}` } },
      'alpha/proofs/Lib.antt': { files: { 'alpha/proofs/Lib.antt': '-- another\n' } },
    };
    const named = (change: Change): string => {
      const { status, stderr, output } = prove(this, change);
      assert.equal(status, 0, stderr);
      return output.split('\n')[0]!;
    };
    const names = table.raw().map(([what]) => named(changed[what!]!));
    assert.equal(names.length, Object.keys(changed).length);
    assert.equal(new Set([named({}), ...names]).size, names.length + 1);
    assert.equal(named({}), named({}));
  },
);

const folders = (holding: string): string[] =>
  readdirSync(RATTLE)
    .filter((name) => existsSync(join(RATTLE, name, holding)))
    .sort();
/** The weakened sets that name a file of this crate. */
const weakened = (crate: string): string[] =>
  readdirSync(join(RATTLE, 'weakened')).filter((file) =>
    readFileSync(join(RATTLE, 'weakened', file), 'utf8').includes(`\nRefused: ${crate}/`),
  );
Then(
  'each program of rattle\\/ has its table, each table its program, and each program is in three weakened sets',
  () => {
    const programs = folders('src/main.rt');
    assert.deepEqual(
      programs.map((name) => `${name}.tsv`),
      readdirSync(join(RATTLE, 'tables')).sort(),
    );
    assert.ok(programs.length > 0);
    for (const name of programs)
      assert.deepEqual(weakened(name).sort(), ['meaning.patch', 'printing.patch', 'rule.patch'], name);
  },
);
Then('each crate that the programs share is in two weakened sets of its own', () => {
  const shared = folders('src/lib.rt');
  assert.ok(shared.length > 0);
  for (const name of shared)
    assert.deepEqual(weakened(name).sort(), ['library-code.patch', 'library-meaning.patch'], name);
});

/**
 * Each line of the tables asked of the reader by its facts, each fact a function that says it was asked. A fact is needed
 * while two lines that begin with the cells before it answer differently. What the reader does not do as the line says.
 */
const ASK = `
import json, pathlib, runpy, sys
reader = runpy.run_path(sys.argv[1])
asked, wrong = 0, []
for table in sorted(reader["TABLES"].glob("*.tsv")):
    rows = [line.split("\\t") for line in table.read_text().splitlines()]
    titles = {}
    for name, *cells, answer in rows:
        if name not in titles:
            titles[name] = cells
            continue
        asked += 1
        called = []
        facts = {
            fact: lambda fact=fact, cell=cell: called.append(fact) or cell == "1"
            for fact, cell in zip(titles[name], cells, strict=True)
        }
        said = reader["decide"](table.stem, name, **facts)
        whole = {fact: cell == "1" for fact, cell in zip(titles[name], cells, strict=True)}
        same = [row for row in rows if row[0] == name and row[1:-1] != titles[name]]
        needed = next(n for n in range(1, len(cells) + 1) if len({r[-1] for r in same if r[1:n + 1] == cells[:n]}) == 1)
        if said != answer or reader["decide"](table.stem, name, **whole) != answer or called != titles[name][:needed]:
            wrong.append([table.stem, name, *cells])
print(json.dumps([asked, wrong]))
`;
const python = (...args: string[]) => spawnSync('python3', ['-I', '-B', '-c', ...args], { encoding: 'utf8' });
Then(
  'the reader of the tables gives the answer of each line of each table, and asks no fact that changes nothing',
  () => {
    const { stdout, stderr } = python(ASK, join(ROOT, READER));
    assert.equal(stderr, '');
    const lines = readdirSync(join(RATTLE, 'tables')).flatMap((name) =>
      readFileSync(join(RATTLE, 'tables', name), 'utf8')
        .split('\n')
        .filter((line) => line !== '' && !line.endsWith('\tanswer')),
    );
    assert.ok(lines.length > 0);
    assert.deepEqual(JSON.parse(stdout), [lines.length, []]);
  },
);

const REFUSAL = `
import runpy, sys
reader = runpy.run_path(sys.argv[1])
try:
    said = reader["decide"]("probe", sys.argv[2], **{fact: lambda: True for fact in sys.argv[3:]})
    print(f"answered {said}")
except reader["Undecided"] as error:
    print(error)
`;
Given(
  /^the table "(\w+)" with the facts "(\w+)" and "(\w+)", whose lines are((?: [01]{2})*) ?$/,
  function (decision: string, one: string, two: string, lines: string) {
    const root = mkdtempSync(join(tmpdir(), 'aos-table-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    put(root, READER, FILES[`../${READER}`]!);
    const rows = lines
      .split(' ')
      .filter(Boolean)
      .map((cells) => [...cells, cells === '10' ? 'waits' : 'due']);
    const table = [[one, two, 'answer'], ...rows].map((cells) => `${[decision, ...cells].join('\t')}\n`);
    put(root, 'rattle/tables/probe.tsv', table.join(''));
    this.state['reader'] = join(root, READER);
  },
);
Then(
  /^the reader asked for "(\w+)" of ([\w ]+) refuses, and says "(.+)"$/,
  function (decision: string, facts: string, said: string) {
    const { stdout, stderr } = python(REFUSAL, stored<string>(this, 'reader'), decision, ...facts.split(' '));
    assert.deepEqual([stdout, stderr], [`${said}\n`, '']);
  },
);

const FILE = '.github/workflows/gate-proof.yml';
/** The whole of the job is compared: what it may do is what is written here. */
function assertProof(text: string): void {
  const { name, on, permissions, jobs, ...others } = parse(text) as Record<string, unknown> & {
    jobs: Record<string, Record<string, unknown> & { steps: Record<string, unknown>[] }>;
  };
  assert.deepEqual([name, others], ['gate proof', {}]);
  const { description, value, ...said } =
    (on as { workflow_call: { outputs: { commit: Record<string, string> } } }).workflow_call?.outputs
      ?.commit ?? {};
  assert.ok(description, 'the output of the proof says what it is');
  assert.deepEqual([value, said], ['${{ jobs.proof.outputs.commit }}', {}]);
  assert.deepEqual(on, {
    workflow_call: { outputs: { commit: { description, value } } },
    pull_request: { paths: [FILE] },
  });
  assert.deepEqual(permissions, { contents: 'read', actions: 'read' });
  assert.deepEqual(Object.keys(jobs), ['proof']);
  const { steps, 'timeout-minutes': limit, ...job } = jobs['proof']!;
  assert.deepEqual(job, {
    name: 'proof',
    'runs-on': 'ubuntu-24.04',
    outputs: { commit: '${{ steps.proof.outputs.commit }}' },
  });
  assert.ok(Number.isInteger(limit), 'the job of the proof says how long a machine may hang');
  const [checkout, proof, record, ...more] = steps;
  assert.deepEqual(more, []);
  assert.match(String(checkout?.['uses']), /^actions\/checkout@[0-9a-f]{40}$/);
  assert.deepEqual(checkout?.['with'], { 'persist-credentials': false });
  assert.deepEqual(proof, {
    name: 'Prove the decisions',
    id: 'proof',
    env: { GH_TOKEN: '${{ github.token }}' },
    run: 'bash rattle/prove.sh',
  });
  assert.match(String(record?.['uses']), /^actions\/upload-artifact@[0-9a-f]{40}$/);
  assert.equal(record?.['if'], "github.ref == 'refs/heads/main' && steps.proof.outputs.record != ''");
  assert.deepEqual(record['with'], {
    name: '${{ steps.proof.outputs.record }}',
    path: 'rattle/tables/',
    'if-no-files-found': 'error',
  });
}
const swap =
  (from: string, to: string) =>
  (text: string): string => {
    assert.ok(text.includes(from), `the committed file no longer has: ${from}`);
    return text.replace(from, () => to);
  };
const BREAKS: Record<string, (text: string) => string> = {
  'that a pull request may leave out of its own judgement': swap(
    "  pull_request:\n    paths: ['.github/workflows/gate-proof.yml']\n",
    '',
  ),
  'that takes an input': swap(
    '  workflow_call:\n',
    '  workflow_call:\n    inputs:\n      programs:\n        type: string\n',
  ),
  'that names the commit of the event and not the one it proved': swap(
    'steps.proof.outputs.commit',
    'github.sha',
  ),
  'with another permission': swap('  actions: read\n', '  actions: write\n'),
  'that goes on after a failed proof': swap(
    '        id: proof\n',
    '        id: proof\n        continue-on-error: true\n',
  ),
  'that proves on a condition': swap(
    '    name: proof\n',
    "    name: proof\n    if: github.event_name == 'push'\n",
  ),
  'that keeps the record of a pull request': swap("github.ref == 'refs/heads/main' && ", ''),
  'that runs another command': swap('bash rattle/prove.sh', 'bash rattle/prove.sh || true'),
  'with a second job': swap(
    'jobs:\n',
    "jobs:\n  other:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: 'true'\n",
  ),
};
const committed = (): string => readFileSync(join(ROOT, FILE), 'utf8');
Then('the workflow "gate-proof.yml" follows the rules of the proof', () => {
  assertProof(committed());
});
Then(/^a copy of "gate-proof.yml" (.+) breaks the rules of the proof$/, (fault: string) => {
  const broken = BREAKS[fault];
  assert.ok(broken !== undefined, `no copy of the workflow ${fault}`);
  const changed = broken(committed());
  assert.throws(() => {
    assertProof(changed);
  }, assert.AssertionError);
});
