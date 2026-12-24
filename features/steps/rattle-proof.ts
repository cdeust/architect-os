import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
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
import { canonical } from '../../tools/workflow-programs/src/domain/json.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/**
 * rattle/prove.sh with Bazel, Rattle, curl and GitHub replaced (docs/design/journal/430.md). Two repositories, as in the
 * gate: `judge` holds the files of the commit that judges, `judged` the commit that is judged.
 */

const RATTLE = join(ROOT, 'rattle');
const COMMIT = 'a'.repeat(40);
const PROGRAMS = ['alpha', 'beta'];
/** What the programs share, whose specification says what printing a table may do. */
const SHARED = 'decision_table';
/** The program that decides whether the others are proved: its table is the committed one. */
export const RECORD = 'proof_record';
export const READER = '.github/claude/decisions.py';
/** The workflow that calls the proof, and the list of what decides at a commit. */
export const CALLER = '.github/workflows/gate-proof.yml';
const LIST = 'surface.json';

/** The three answers of Bazel: the build, that of a weakened set, the end. PROOF and WEAKENED choose how each ends. */
const BAZEL = `#!/usr/bin/env bash
printf 'bazel %s\\n' "$*" >> "$TOOL_LOG"
if [ -n "\${GH_TOKEN:-}" ]; then echo "the token of the job reaches the build" >&2; exit 8; fi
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
printf '#!/bin/sh\\ncat "%s"\\n' "$BODIES/${RECORD}.tsv" > "bazel-bin/${RECORD}/${RECORD}"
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
  gh: `printf 'gh %s\\n' "$*" >> "$TOOL_LOG"
[ "$1 $2" = "attestation verify" ] || exit 9
[ -f "$BODIES/records.json" ] || { echo "HTTP 404" >&2; exit 1; }
exec cat "$BODIES/records.json"`,
  zstd: `while [ "$#" -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done
echo compiler > "$out"`,
};
/** What the build of a program claims of it. */
const claimOf = (name: string): string => `from Rattle.${name}.specs use table\nit writes the table\n`;
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const PINS = {
  bazel: { url: 'https://example.test/bazel', sha256: sha256(BAZEL) },
  rattle: {
    source: 'https://example.test/rattle.git',
    commit: COMMIT,
    url: 'https://example.test/rattle.zst',
    sha256: sha256('packed'),
  },
  modules: { 'MODULE.bazel': sha256('the modules\n'), 'MODULE.bazel.lock': sha256('their digests\n') },
  claim: { program: sha256(claimOf('<program>')), printing: sha256('it writes a table\n') },
};
/** How the proofs of a program begin, so that its claim is checked. */
const CHECKED = `from RattleGenerated.Prelude use ThisTarget
mod proofs ⦃this_target : ThisTarget⦄ where

mod Guarantee
`;
/** The build file of a program, and of what the programs share, with what is added to its rule. */
const build = (name: string, more = ''): string => {
  const shared = name === SHARED ? '' : `        "//${SHARED}",\n`;
  const [rule, deps] =
    name === SHARED
      ? [
          'rattle_library',
          '    visibility = ["//visibility:public"],\n    deps = ["@rattle//library/std"],\n',
        ]
      : ['rattle_binary', `    deps = [\n${shared}        "@rattle//library/std",\n    ],\n`];
  return `load("@rattle//bazel:rules.bzl", "${rule}")\n\n${rule}(\n    name = "${name}",\n${deps}${more})\n`;
};
export const FILES: Record<string, string> = {
  'pins.json': JSON.stringify([PINS]),
  'MODULE.bazel': 'the modules\n',
  'MODULE.bazel.lock': 'their digests\n',
  '.bazelversion': '9.3.1\n',
  [`${SHARED}/src/lib.rt`]: 'shared\n',
  [`${SHARED}/specs/Lib.antt`]: 'it writes a table\n',
  [`${SHARED}/BUILD.bazel`]: build(SHARED),
  'weakened/rule.patch': WEAKENING,
  [`${RECORD}/src/main.rt`]: 'another\n',
  ...Object.fromEntries(
    ['prove.sh', 'record.py', 'surface.py', `tables/${RECORD}.tsv`].map((path) => [
      path,
      readFileSync(join(RATTLE, path), 'utf8'),
    ]),
  ),
  [`../${READER}`]: readFileSync(join(ROOT, READER), 'utf8'),
  [`../${CALLER}`]: 'how the proof is called\n',
  [LIST]: JSON.stringify([READER, CALLER, 'rattle']),
  '../README.md': 'Not an input.\n',
  ...Object.fromEntries(
    [...PROGRAMS, RECORD].flatMap((name) => [
      [`${name}/BUILD.bazel`, build(name)],
      [`${name}/proofs/Guarantee.antt`, claimOf(name)],
      [`${name}/proofs/Lib.antt`, CHECKED],
    ]),
  ),
  ...Object.fromEntries(
    PROGRAMS.flatMap((name) => [
      [`${name}/src/main.rt`, 'right\n'],
      [`tables/${name}.tsv`, 'the table'],
    ]),
  ),
};
/** The files of the commit that judges: the same, in the gate, as those of main. */
const JUDGE = [
  `../${READER}`,
  `../${CALLER}`,
  'pins.json',
  'prove.sh',
  'record.py',
  'surface.py',
  `tables/${RECORD}.tsv`,
];

/** What git says of the files that judge and of those that are judged: the mode and the object of each. */
export type Manifest = Record<'judged' | 'judging', Record<string, string>>;

export interface Change {
  /** The files of the judged commit that differ, and those of the one that judges: `undefined` removes one. */
  files?: Record<string, string | undefined>;
  judge?: Record<string, string>;
  /** What else is done to the folder, before its commit and after it. */
  before?: (folder: string) => void;
  after?: (folder: string) => void;
  env?: Record<string, string>;
  /** Run by hand in the repository, and not by the two steps of the job. */
  byHand?: boolean;
  /** What GitHub has of records, once verified, for these files; without it, GitHub does not answer. */
  records?: (files: Manifest, judge: string) => unknown[];
}
export interface Proof {
  status: number | null;
  stdout: string;
  stderr: string;
  calls: string[];
  /** What each of the two steps gives. */
  output: string;
  outputOfProof: string;
  /** Where the two repositories are, `judge` and `judged`, their commits, and what git says of their files. */
  root: string;
  commit: string;
  judge: string;
  manifest: Manifest;
  leftBehind: string[];
  unchanged: boolean;
}
const mkdirp = (path: string): string => {
  mkdirSync(path, { recursive: true });
  return path;
};
export const put = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const files = (root: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => [join(parentPath, name), readFileSync(join(parentPath, name), 'utf8')]),
  );

export const git = (folder: string, ...args: string[]): string => {
  const env = { PATH: process.env['PATH'], HOME: folder, GIT_CONFIG_NOSYSTEM: '1' };
  const { status, stdout, stderr } = spawnSync('git', ['-C', folder, ...args], { encoding: 'utf8', env });
  assert.equal(status, 0, stderr);
  return stdout;
};
/** What git says of these paths of the last commit, each with its mode and its object. */
export const heldOf = (repository: string, ...paths: string[]): Record<string, string> =>
  Object.fromEntries(
    git(repository, 'ls-tree', '-r', '--full-tree', 'HEAD', '--', ...paths)
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [mode, , object, path] = line.split(/[ \t]/) as [string, string, string, string];
        return [path, `${mode} ${object}`];
      }),
  );

export const commit = (repository: string, message: string): string => {
  const author = ['-c', 'user.name=a', '-c', 'user.email=a@test'];
  git(repository, 'add', '--all');
  git(repository, ...author, 'commit', '--quiet', '--allow-empty', '-m', message);
  return git(repository, 'rev-parse', 'HEAD').trim();
};

/** The two repositories. */
function repositories(root: string, change: Change): { judged: string; judging: string } {
  const { files = {}, judge = {}, before, after } = change;
  const judging = join(root, 'judge');
  for (const path of JUDGE) put(join(judging, 'rattle'), path, judge[path] ?? FILES[path]!);
  git(mkdirp(judging), 'init', '--quiet', '-b', 'main');
  commit(judging, 'What judges');
  const judged = mkdirp(join(root, 'judged'));
  const folder = join(judged, 'rattle');
  git(judged, 'init', '--quiet', '-b', 'work');
  for (const [path, text] of Object.entries({ ...FILES, ...files }))
    if (text !== undefined) put(folder, path, text);
  // A script that is a program for git too: the proof knows both modes of a file.
  chmodSync(join(folder, 'prove.sh'), 0o755);
  before?.(folder);
  commit(judged, 'The change');
  after?.(folder);
  return { judged, judging };
}

export function prove(world: ArchitectWorld, change: Change): Proof {
  const { env = {}, records, byHand = false } = change;
  const root = mkdtempSync(join(tmpdir(), 'aos-rattle-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const { judged, judging } = repositories(root, change);
  const judge = git(judging, 'rev-parse', 'HEAD').trim();
  const judgePaths = JUDGE.map((path) => join('rattle', path));
  const manifest = { judged: heldOf(judged, 'rattle'), judging: heldOf(judging, ...judgePaths) };
  put(root, 'bodies/bazel', BAZEL);
  put(root, 'bodies/rattle.zst', 'packed');
  put(root, `bodies/${RECORD}.tsv`, FILES[`tables/${RECORD}.tsv`]!);
  if (records !== undefined) put(root, 'bodies/records.json', JSON.stringify(records(manifest, judge)));
  for (const [name, text] of Object.entries(TOOLS)) {
    put(root, `bin/${name}`, `#!/usr/bin/env bash\n${text}\n`);
    chmodSync(join(root, 'bin', name), 0o755);
  }
  mkdirSync(join(root, 'scratch'));
  const held = files(join(judged, 'rattle'));
  const run = (script: string, args: string[], more: Record<string, string>) =>
    spawnSync('bash', [script, ...args], {
      encoding: 'utf8',
      cwd: root,
      env: {
        PATH: [join(root, 'bin'), process.env['PATH']].join(delimiter),
        REAL_PATH: process.env['PATH'],
        TMPDIR: join(root, 'scratch'),
        BODIES: join(root, 'bodies'),
        TOOL_LOG: join(root, 'tools.log'),
        ...env,
        ...more,
      },
    });
  const read = (path: string): string | undefined =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;
  const work = 'scratch/rattle';
  // The two steps of gate-proof.yml: the second runs when the first names no run, and has no token.
  const named = byHand
    ? run('judged/rattle/prove.sh', [], {})
    : run('judge/rattle/prove.sh', ['name', 'judged', work], {
        GITHUB_OUTPUT: join(root, 'output'),
        GH_TOKEN: 'the token of the job',
      });
  const proves = !byHand && named.status === 0 && !/^run=/m.test(read('output') ?? '');
  const proof = proves
    ? run('judge/rattle/prove.sh', ['prove', work], { GITHUB_OUTPUT: join(root, 'output-of-proof') })
    : undefined;
  return {
    status: (proof ?? named).status,
    stdout: `${named.stdout}${proof?.stdout ?? ''}`,
    stderr: `${named.stderr}${proof?.stderr ?? ''}`,
    calls: (read('tools.log') ?? '').split('\n').filter(Boolean),
    output: read('output') ?? '',
    outputOfProof: read('output-of-proof') ?? '',
    root,
    commit: git(judged, 'rev-parse', 'HEAD').trim(),
    judge,
    manifest,
    leftBehind: byHand || proves ? readdirSync(join(root, 'scratch')) : [],
    unchanged: JSON.stringify(held) === JSON.stringify(files(join(judged, 'rattle'))),
  };
}

/** A change of a weakened set, as `git diff` writes it. */
const patched = (text: string): Change => ({ files: { 'weakened/rule.patch': `${WEAKENING}${text}` } });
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
    files: { 'pins.json': JSON.stringify([{ ...PINS, bazel: { ...PINS.bazel, sha256: '' } }]) },
    judge: { 'pins.json': JSON.stringify([{ ...PINS, bazel: { ...PINS.bazel, sha256: '' } }]) },
  },
  'the toolchain is not one of the judge': {
    files: { 'pins.json': JSON.stringify([{ ...PINS, bazel: { ...PINS.bazel, sha256: 'b'.repeat(64) } }]) },
  },
  'the toolchain of the judge comes second': {
    files: {
      'pins.json': JSON.stringify([{ ...PINS, bazel: { ...PINS.bazel, sha256: 'b'.repeat(64) } }, PINS]),
    },
  },
  'the modules are not those of the toolchain': { files: { 'MODULE.bazel': 'other modules\n' } },
  'the digests of the modules are not those of the toolchain': {
    files: { 'MODULE.bazel.lock': 'other digests\n' },
  },
  'a program does without its proof': {
    files: { 'alpha/BUILD.bazel': build('alpha', '    proved = False,\n') },
  },
  'a program is given an axiom': {
    files: { 'alpha/BUILD.bazel': build('alpha', '    axioms = ["Funext"],\n') },
  },
  'what the programs share does without its proof': {
    files: { [`${SHARED}/BUILD.bazel`]: build(SHARED, '    proved = False,\n') },
  },
  'a program claims less than that it prints its table': {
    files: { 'alpha/proofs/Guarantee.antt': `${claimOf('alpha')}or it does anything\n` },
  },
  'a program has the claim of another': { files: { 'alpha/proofs/Guarantee.antt': claimOf('beta') } },
  'a program has no claim': { files: { 'alpha/proofs/Guarantee.antt': undefined } },
  'nothing checks the claim of a program': {
    files: { 'alpha/proofs/Lib.antt': CHECKED.replace('mod Guarantee', '-- mod Guarantee') },
  },
  'the check of the claim of a program is in a comment': {
    files: { 'alpha/proofs/Lib.antt': `{-\n${CHECKED}-}\n` },
  },
  'what printing may do is not that of the toolchain': {
    files: { [`${SHARED}/specs/Lib.antt`]: 'it does anything\n' },
  },
  'a weakened set changes a build file': patched(
    '--- a/alpha/BUILD.bazel\n+++ b/alpha/BUILD.bazel\n@@ -1 +1,2 @@\n' +
      ' load("@rattle//bazel:rules.bzl", "rattle_binary")\n+genrule(name = "any", outs = ["out"], cmd = "true")\n',
  ),
  'a weakened set adds a source': patched(
    '--- /dev/null\n+++ b/alpha/src/other.rt\n@@ -0,0 +1 @@\n+another\n',
  ),
  'a weakened set removes a source': patched(
    `--- a/${SHARED}/src/lib.rt\n+++ /dev/null\n@@ -1 +0,0 @@\n-shared\n`,
  ),
  'a weakened set renames a source': patched(
    `diff --git a/${SHARED}/src/lib.rt b/${SHARED}/src/other.rt\nsimilarity index 100%\n` +
      `rename from ${SHARED}/src/lib.rt\nrename to ${SHARED}/src/other.rt\n`,
  ),
  'a weakened set is a script and no diff': {
    files: { 'weakened/rule.patch': 'Refused: alpha/src/main.rt\n\n1c\nwrong\n.\n' },
  },
  'the commit has no list of what decides': { files: { [LIST]: undefined } },
  'the list of what decides is not one': { files: { [LIST]: '{"rattle": true}' } },
  'the list of what decides names a file that is not there': {
    files: { [LIST]: JSON.stringify([READER, CALLER, 'rattle', 'reader.py']) },
  },
  'the list of what decides has a path twice': {
    files: { [LIST]: JSON.stringify([READER, CALLER, 'rattle', 'rattle']) },
  },
  'the list of what decides leaves the programs out': {
    files: { [LIST]: JSON.stringify([READER, CALLER]) },
  },
  'the list of what decides leaves the reader out': { files: { [LIST]: JSON.stringify([CALLER, 'rattle']) } },
  'the list of what decides leaves out how the proof is called': {
    files: { [LIST]: JSON.stringify([READER, 'rattle']) },
  },
  'a program has no build file': { files: { 'beta/BUILD.bazel': undefined } },
  'two programs have no build file': {
    files: { 'alpha/BUILD.bazel': undefined, 'beta/BUILD.bazel': undefined },
  },
  'a file sets options of Bazel': { files: { '.bazelrc': 'build --keep_going\n' } },
  'a file has no place in the folder': { files: { 'alpha/tool.bzl': '' } },
  'the name of a file only begins as one of a table': { files: { 'tables/alpha.tsv.sh': '' } },
  'a file is beside the crates': { files: { 'BUILD.bazel': build('alpha') } },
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
      const other = mkdirp(join(folder, 'gamma'));
      git(other, 'init', '--quiet');
      commit(other, 'One');
    },
  },
  'a file is not in the commit': { after: (folder) => put(folder, 'alpha/proofs/New.antt', '-- a proof\n') },
  'a file is not that of the commit': { after: (folder) => put(folder, 'alpha/src/main.rt', 'wrong\n') },
};
export const proofOf = (world: ArchitectWorld): Proof => stored<Proof>(world, 'proof');

When('the proof runs', function () {
  this.state['proof'] = prove(this, {});
});
When('the script is run by hand in the repository', function () {
  this.state['proof'] = prove(this, { byHand: true });
});
When(/^the proof runs where (.+)$/, function (what: string) {
  const change = REDS[what];
  assert.ok(change !== undefined, `nothing makes the proof red under the name "${what}"`);
  this.state['proof'] = prove(this, change);
});

When('the proof runs from a directory that has modules named as those it imports', function () {
  const planted = ['base64', 'hashlib', 'json', 'os', 'pathlib', 'runpy', 'subprocess', 'tempfile', 'typing'];
  this.state['proof'] = prove(this, {
    before: (folder) => {
      for (const at of ['..', '../..'])
        for (const name of planted) put(folder, `${at}/${name}.py`, 'raise SystemExit("planted")\n');
    },
  });
});

Then(/^it exits 0 and says "(rattle: .+)"$/, function (said: string) {
  const { status, stdout, stderr } = proofOf(this);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(said), stdout);
});
/** The workflow names this run as the one that proved only when the second step succeeded: it takes nothing else of it. */
Then(/^it exits 1, says "(.+)" and names no run that proved$/, function (said: string) {
  const { status, stdout, stderr, output, outputOfProof, leftBehind } = proofOf(this);
  assert.equal(status, 1, stderr);
  assert.ok(`${stdout}${stderr}`.includes(said), `${stdout}${stderr}`);
  assert.ok(!stdout.includes('every program proved'));
  assert.doesNotMatch(output, /^run=/m);
  assert.deepEqual([outputOfProof, leftBehind], ['', []]);
});
Then('it says {string} too', function (said: string) {
  assert.ok(proofOf(this).stderr.includes(said), proofOf(this).stderr);
});
Then(
  'it proved the programs, then one weakened set, with the pinned Rattle and the modules of the lock alone',
  function () {
    const { calls } = proofOf(this);
    const bazel = calls.filter((call) => call.startsWith('bazel'));
    assert.deepEqual(
      bazel.map((call) => call.split(' ')[5]),
      ['build', 'build', 'shutdown'],
    );
    for (const command of bazel) {
      assert.match(command, /^bazel --nosystem_rc --nohome_rc --noworkspace_rc --output_user_root=\S+ /);
    }
    for (const command of bazel.slice(0, 2)) {
      assert.match(command, / --sandbox_default_allow_network=false --lockfile_mode=error /);
    }
    assert.ok(calls.some((call) => / fetch --quiet --depth 1 \S+ (\S+)$/.exec(call)?.[1] === COMMIT));
  },
);
Then('it left no file, and the folder is as it was', function () {
  const { leftBehind, unchanged } = proofOf(this);
  assert.deepEqual([leftBehind, unchanged], [[], true]);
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
      'proof_record/src/main.rt': { files: { 'proof_record/src/main.rt': 'another\nmore\n' } },
      'pins.json': { files: { 'pins.json': JSON.stringify([PINS], null, 2) } },
      'prove.sh': { files: { 'prove.sh': `${FILES['prove.sh']!}# another\n` } },
      'record.py': { files: { 'record.py': `${FILES['record.py']!}# another\n` } },
      'surface.py': { files: { 'surface.py': `${FILES['surface.py']!}# another\n` } },
      [LIST]: { files: { [LIST]: `${FILES[LIST]!}\n` } },
      ...Object.fromEntries(
        JUDGE.map((path) => {
          const text = path.endsWith('.json') ? JSON.stringify([PINS], null, 2) : `${FILES[path]!}# more\n`;
          return [`${path.replace('../', '')} of the judge`, { judge: { [path]: text } }];
        }),
      ),
      'the mode of a file': { before: (folder) => chmodSync(join(folder, 'pins.json'), 0o755) },
      'a new file': { files: { 'alpha/proofs/Other.antt': '-- another\n' } },
      'weakened/rule.patch': { files: { 'weakened/rule.patch': `Also: ${WEAKENING}` } },
      'alpha/proofs/Lib.antt': { files: { 'alpha/proofs/Lib.antt': `${CHECKED}-- another\n` } },
    };
    const named = (change: Change): string => {
      const { status, stderr, output, manifest } = prove(this, change);
      assert.equal(status, 0, stderr);
      const name = sha256(canonical(manifest));
      assert.ok(output.startsWith(`record=${name}\n`), output);
      return name;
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
/** The second rule of trust of a program has a set of its own: the refusal of one rule would hide that of the other. */
const APART: Record<string, string[]> = { job_retry: ['fork.patch'] };
Then(
  'each program of rattle\\/ has its table, each table its program, and each program is in three weakened sets, the retry in one more',
  () => {
    const programs = folders('src/main.rt');
    assert.deepEqual(
      programs.map((name) => `${name}.tsv`),
      readdirSync(join(RATTLE, 'tables')).sort(),
    );
    assert.ok(programs.length > 0);
    for (const name of programs)
      assert.deepEqual(
        weakened(name).sort(),
        [...(APART[name] ?? []), 'meaning.patch', 'printing.patch', 'rule.patch'],
        name,
      );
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

/** The toolchains of the committed pins.json: every address over HTTPS, every content by its digest, nothing more. */
function assertPins(text: string): void {
  const pins = JSON.parse(text) as (typeof PINS)[];
  assert.ok(Array.isArray(pins) && pins.length > 0, 'pins.json has no toolchain');
  const held = (value: string, form: RegExp): string => {
    assert.match(value, form);
    return value;
  };
  const [https, digest] = [/^https:\/\/github\.com\/\S+$/, /^[0-9a-f]{64}$/];
  for (const { bazel, rattle, modules, claim, ...more } of pins) {
    assert.deepEqual(more, {});
    assert.deepEqual(bazel, { url: held(bazel.url, https), sha256: held(bazel.sha256, digest) });
    assert.deepEqual(rattle, {
      source: held(rattle.source, https),
      commit: held(rattle.commit, /^[0-9a-f]{40}$/),
      url: held(rattle.url, https),
      sha256: held(rattle.sha256, digest),
    });
    assert.deepEqual(modules, {
      'MODULE.bazel': held(modules['MODULE.bazel'], digest),
      'MODULE.bazel.lock': held(modules['MODULE.bazel.lock'], digest),
    });
    assert.deepEqual(claim, {
      program: held(claim.program, digest),
      printing: held(claim.printing, digest),
    });
  }
}
const pinsText = (): string => readFileSync(join(RATTLE, 'pins.json'), 'utf8');
const PIN_BREAKS: Record<string, (pins: Record<string, Record<string, string>>[]) => void> = {
  'without a toolchain': (pins) => void pins.splice(0),
  'that fetches over HTTP': ([pin]) => void (pin!['bazel']!['url'] = 'http://github.com/bazel'),
  'that names a branch of Rattle': ([pin]) => void (pin!['rattle']!['commit'] = 'main'),
  'without the digest of the compiler': ([pin]) => void delete pin!['rattle']!['sha256'],
  'with a short digest': ([pin]) => void (pin!['bazel']!['sha256'] = 'abc'),
  'without the digest of the lock': ([pin]) => void delete pin!['modules']!['MODULE.bazel.lock'],
  'without the digest of what printing may do': ([pin]) => void delete pin!['claim']!['printing'],
  'with a field that nothing reads': ([pin]) => void (pin!['bazel']!['mirror'] = 'https://github.com/x'),
};
Then('the committed pins of the toolchain have the form that the proof reads', () => {
  assertPins(pinsText());
});
Then(/^a copy of the pins (.+) is refused$/, (fault: string) => {
  const broken = PIN_BREAKS[fault];
  assert.ok(broken !== undefined, `no copy of the pins ${fault}`);
  const pins = JSON.parse(pinsText()) as Record<string, Record<string, string>>[];
  broken(pins);
  assert.throws(() => assertPins(JSON.stringify(pins)), /AssertionError|input must be of type string/);
});

/** What record.py takes of the committed folder: in a repository of its own, since the suite also runs without git. */
Then(
  'the proof knows every file of the committed folder, its toolchain, its build files and its claims',
  function () {
    const root = mkdtempSync(join(tmpdir(), 'aos-committed-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const list = JSON.parse(readFileSync(join(RATTLE, LIST), 'utf8')) as string[];
    assert.ok(list.includes('rattle'));
    for (const path of list) cpSync(join(ROOT, path), join(root, 'repository', path), { recursive: true });
    git(join(root, 'repository'), 'init', '--quiet', '-b', 'main');
    commit(join(root, 'repository'), 'The committed folder');
    const { status, stdout, stderr } = spawnSync(
      'python3',
      ['-I', '-B', 'repository/rattle/record.py', 'export', 'repository', 'exported'],
      { cwd: root, encoding: 'utf8' },
    );
    assert.deepEqual([status, stdout, stderr], [0, '', '']);
    assert.deepEqual(
      Object.values(files(join(root, 'exported/rattle'))).sort(),
      Object.values(files(join(root, 'repository/rattle'))).sort(),
    );
  },
);

const OUTPUTS = ['commit', 'judge', 'surface', 'record', 'run', 'attempt', 'proved'];
/** What a pull request that changes it runs its own proof for: the files that judge, and the workflow. */
const PATHS = [
  READER,
  CALLER,
  ...[
    'MODULE.bazel',
    'MODULE.bazel.lock',
    'pins.json',
    'prove.sh',
    'record.py',
    'surface.py',
    `tables/${RECORD}.tsv`,
  ].map((path) => `rattle/${path}`),
];
const expression = (said: string): string => `\${{ ${said} }}`;
/** The whole of the job is compared: what it may do is what is written here. */
function assertProof(text: string): void {
  const { name, on, permissions, jobs, ...others } = parse(text) as Record<string, unknown> & {
    on: Record<string, unknown> & { workflow_call: { outputs?: Record<string, { description?: string }> } };
    jobs: Record<string, Record<string, unknown> & { steps: Record<string, unknown>[] }>;
  };
  assert.deepEqual([name, others], ['gate proof', {}]);
  const said = on.workflow_call.outputs ?? {};
  for (const output of OUTPUTS) assert.ok(said[output]?.description, `the output ${output} says what it is`);
  assert.deepEqual(on, {
    workflow_call: {
      outputs: Object.fromEntries(
        OUTPUTS.map((output) => [
          output,
          { description: said[output]?.description, value: expression(`jobs.proof.outputs.${output}`) },
        ]),
      ),
    },
    pull_request: { paths: PATHS },
  });
  assert.deepEqual(permissions, { contents: 'read', attestations: 'read' });
  assert.deepEqual(Object.keys(jobs), ['proof']);
  const { steps, 'timeout-minutes': limit, ...job } = jobs['proof']!;
  assert.deepEqual(job, {
    name: 'proof',
    'runs-on': 'ubuntu-24.04',
    // Nothing of the step that runs programs of the judged commit, but that it succeeded.
    outputs: {
      commit: expression('steps.name.outputs.commit'),
      judge: expression('steps.name.outputs.judge'),
      surface: expression('steps.name.outputs.surface'),
      record: expression('steps.name.outputs.record'),
      run: expression("steps.name.outputs.run || (steps.proof.outcome == 'success' && github.run_id) || ''"),
      attempt: expression(
        "steps.name.outputs.attempt || (steps.proof.outcome == 'success' && github.run_attempt) || ''",
      ),
      proved: expression("steps.proof.outcome == 'success'"),
    },
  });
  assert.ok(Number.isInteger(limit), 'the job of the proof says how long a machine may hang');
  const [refusal, judged, judge, named, proof, ...more] = steps;
  assert.deepEqual(more, []);
  // An empty name would check out the commit of the event, which is the one that is judged.
  assert.deepEqual(refusal, {
    name: 'Refuse a run that does not say which commit this file is of',
    env: { JUDGE: expression('job.workflow_sha') },
    run: `printf '%s' "$JUDGE" | grep -Eqx '[0-9a-f]{40}'`,
  });
  for (const checkout of [judged, judge])
    assert.match(String(checkout?.['uses']), /^actions\/checkout@[0-9a-f]{40}$/);
  assert.deepEqual([judged?.['if'], judge?.['if']], [undefined, undefined]);
  assert.deepEqual(judged?.['with'], { path: 'judged', 'persist-credentials': false });
  assert.deepEqual(judge?.['with'], {
    ref: expression('job.workflow_sha'),
    path: 'judge',
    'persist-credentials': false,
  });
  assert.deepEqual(named, {
    name: 'Name what is to be proved, and the run that proved it',
    id: 'name',
    env: { GH_TOKEN: expression('github.token') },
    run: 'bash judge/rattle/prove.sh name judged "$RUNNER_TEMP/rattle"',
  });
  assert.deepEqual(proof, {
    name: 'Prove the decisions',
    id: 'proof',
    if: "steps.name.outputs.run == ''",
    run: 'bash judge/rattle/prove.sh prove "$RUNNER_TEMP/rattle"',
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
    '      - .github/workflows/gate-proof.yml\n',
    '',
  ),
  'that does not run for a change of what judges': swap('      - rattle/record.py\n', ''),
  'that judges with the files of the judged commit': swap('          ref: ${{ job.workflow_sha }}\n', ''),
  'that judges with the files of a branch': swap('ref: ${{ job.workflow_sha }}', 'ref: main'),
  'that goes on without the commit of its own file': swap(
    "        run: printf '%s' \"$JUDGE\" | grep -Eqx '[0-9a-f]{40}'\n",
    "        run: 'true'\n",
  ),
  'that names its record by the script of the judged commit': swap(
    'judge/rattle/prove.sh name',
    'judged/rattle/prove.sh name',
  ),
  'that proves by the script of the judged commit': swap(
    'judge/rattle/prove.sh prove',
    'judged/rattle/prove.sh prove',
  ),
  'that gives the token to the programs of the judged commit': swap(
    '        id: proof\n',
    '        id: proof\n        env:\n          GH_TOKEN: ${{ github.token }}\n',
  ),
  'that lets the programs of the judged commit say what was proved': swap(
    'surface: ${{ steps.name.outputs.surface }}',
    'surface: ${{ steps.proof.outputs.surface }}',
  ),
  'that names a run when the proof failed': swap(
    "(steps.proof.outcome == 'success' && github.run_id)",
    'github.run_id',
  ),
  'that says it proved what a record says': swap(
    "proved: ${{ steps.proof.outcome == 'success' }}",
    "proved: ${{ steps.name.outputs.run != '' }}",
  ),
  'that keeps the token in the judged repository': swap(
    'persist-credentials: false',
    'persist-credentials: true',
  ),
  'that does not name the run that proved': swap('steps.name.outputs.run || (', '('),
  'that takes an input': swap(
    '  workflow_call:\n',
    '  workflow_call:\n    inputs:\n      programs:\n        type: string\n',
  ),
  'that names the commit of the event and not the one it proved': swap(
    'steps.name.outputs.commit',
    'github.sha',
  ),
  'with another permission': swap('  attestations: read\n', '  attestations: write\n'),
  'that goes on after a failed proof': swap(
    '        id: proof\n',
    '        id: proof\n        continue-on-error: true\n',
  ),
  'that proves on a condition': swap(
    '    name: proof\n',
    "    name: proof\n    if: github.event_name == 'push'\n",
  ),
  'that runs another command': swap(
    'prove.sh prove "$RUNNER_TEMP/rattle"',
    'prove.sh prove "$RUNNER_TEMP/rattle" || true',
  ),
  'with a second job': swap(
    'jobs:\n',
    "jobs:\n  other:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: 'true'\n",
  ),
};
const committed = (): string => readFileSync(join(ROOT, CALLER), 'utf8');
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
