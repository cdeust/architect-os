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
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { ROOT, stored } from '../steps/helpers.js';
import type { ArchitectWorld } from './world.js';

/**
 * rattle/prove.sh with Bazel, Rattle, curl and GitHub replaced (docs/design/journal/430.md). Two repositories, as in the
 * gate: `judge` holds the files of the commit that judges, `judged` the commit that is judged.
 */

export const RATTLE = join(ROOT, 'rattle');
export const COMMIT = 'a'.repeat(40);
const PROGRAMS = ['alpha', 'beta'];
/** What the programs share, whose specification says what printing a table may do. */
export const SHARED = 'decision_table';
/** The program that decides whether the others are proved: its table is the committed one. */
export const RECORD = 'proof_record';
export const READER = '.github/claude/decisions.py';
/** The workflow that calls the proof, and the list of what decides at a commit. */
export const CALLER = '.github/workflows/gate-proof.yml';
export const LIST = 'surface.json';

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
export const WEAKENING = `Every program is wrong.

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
export const claimOf = (name: string): string => `from Rattle.${name}.specs use table\nit writes the table\n`;
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
export const PINS = {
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
export const CHECKED = `from RattleGenerated.Prelude use ThisTarget
mod proofs ⦃this_target : ThisTarget⦄ where

mod Guarantee
`;
/** The build file of a program, and of what the programs share, with what is added to its rule. */
export const build = (name: string, more = ''): string => {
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
export const JUDGE = [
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
export const mkdirp = (path: string): string => {
  mkdirSync(path, { recursive: true });
  return path;
};
export const put = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
export const files = (root: string): Record<string, string> =>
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

export const proofOf = (world: ArchitectWorld): Proof => stored<Proof>(world, 'proof');
