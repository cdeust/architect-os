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
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Then, When, stored } from './helpers.js';

/** rattle/prove.sh with Bazel, Rattle, git, curl and GitHub replaced (docs/design/journal/430.md). */

const RATTLE = join(ROOT, 'rattle');
const COMMIT = 'a'.repeat(40);
const PROGRAMS = ['alpha', 'beta'];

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
/** GitHub's answers are files, so that the filter of the script itself reads them. */
const TOOLS: Record<string, string> = {
  git: `printf 'git %s\\n' "$*" >> "$TOOL_LOG"
if [ "$1" = init ]; then mkdir -p "\${@: -1}"; fi`,
  curl: `for last; do :; done
while [ "$#" -gt 0 ]; do [ "$1" = --output ] && out="$2"; shift; done
if [ -n "\${BODY:-}" ]; then echo "$BODY" > "$out"; else cp "$BODIES/\${last##*/}" "$out"; fi`,
  uname: `case "$1" in -s) echo "\${SYSTEM:-Linux}" ;; -m) echo "\${MACHINE:-x86_64}" ;; esac`,
  gh: `printf 'gh %s %s\\n' "$1" "$2" >> "$TOOL_LOG"
[ "$1 $3" = "api --jq" ] || exit 9
case "$2" in
  repos/owner/server/actions/artifacts\\?name=*) body=artifacts ;;
  repos/owner/server/actions/runs/*) body="run-\${2##*/}" ;;
esac
exec jq -r "$4" "$BODIES/$body.json"`,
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
  env?: Record<string, string>;
  artifacts?: unknown[];
  /** The event of each run GitHub knows. */
  runs?: Record<number, string>;
}
interface Proof {
  status: number | null;
  stdout: string;
  stderr: string;
  calls: string[];
  /** What the step gives, and the file it writes for the upload. */
  output: string;
  record: string | undefined;
  leftBehind: string[];
  unchanged: boolean;
}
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

function prove(world: ArchitectWorld, { files = {}, env = {}, artifacts, runs = {} }: Change): Proof {
  const root = mkdtempSync(join(tmpdir(), 'aos-rattle-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'repository/rattle');
  for (const [path, text] of Object.entries({ ...FILES, ...files })) {
    if (text !== undefined) put(folder, path, text);
  }
  if (files['prove.sh'] === undefined) cpSync(join(RATTLE, 'prove.sh'), join(folder, 'prove.sh'));
  put(root, 'bodies/bazel', BAZEL);
  put(root, 'bodies/rattle.zst', 'packed');
  if (artifacts !== undefined) put(root, 'bodies/artifacts.json', JSON.stringify({ artifacts }));
  for (const [run, event] of Object.entries(runs))
    put(root, `bodies/run-${run}.json`, JSON.stringify({ event }));
  for (const [name, text] of Object.entries(TOOLS)) {
    put(root, `bin/${name}`, `#!/usr/bin/env bash\n${text}\n`);
    chmodSync(join(root, 'bin', name), 0o755);
  }
  for (const name of ['scratch', 'runner']) mkdirSync(join(root, name));
  const before = tree(folder);
  const { status, stdout, stderr } = spawnSync('bash', [join(folder, 'prove.sh')], {
    encoding: 'utf8',
    env: {
      PATH: [join(root, 'bin'), process.env['PATH']].join(delimiter),
      TMPDIR: join(root, 'scratch'),
      BODIES: join(root, 'bodies'),
      TOOL_LOG: join(root, 'tools.log'),
      RUNNER_TEMP: join(root, 'runner'),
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
    record: read('runner/record.txt'),
    leftBehind: readdirSync(join(root, 'scratch')),
    unchanged: JSON.stringify(before) === JSON.stringify(tree(folder)),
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

const ON_GITHUB = { GITHUB_REPOSITORY: 'owner/server', GITHUB_SHA: COMMIT };
const artifact = (id: number, { branch = 'main', repository = 1, expired = false } = {}) => ({
  expired,
  workflow_run: { id, head_branch: branch, repository_id: 1, head_repository_id: repository },
});
const UNPROVED: Record<string, Pick<Change, 'artifacts' | 'runs'>> = {
  'there is no record': { artifacts: [] },
  'a branch left the record': { artifacts: [artifact(7, { branch: 'other' })], runs: { 7: 'push' } },
  'the main of a fork left the record': {
    artifacts: [artifact(7, { repository: 2 })],
    runs: { 7: 'push' },
  },
  'a pull request from main left the record': {
    artifacts: [artifact(7)],
    runs: { 7: 'pull_request' },
  },
  'the record has expired': { artifacts: [artifact(7, { expired: true })], runs: { 7: 'push' } },
  'GitHub does not know the run': { artifacts: [artifact(7)] },
  'GitHub does not answer': {},
};
When(
  'the proof runs on GitHub where a branch and then main, by {string}, left the record',
  function (event: string) {
    const artifacts = [artifact(6, { branch: 'other' }), artifact(7)];
    this.state['proof'] = prove(this, { artifacts, runs: { 6: event, 7: event }, env: ON_GITHUB });
  },
);
When(
  /^the proof runs on GitHub where (there is no|a branch left|the main of|a pull request|the record|GitHub)(.+)$/,
  function (start: string, rest: string) {
    const answers = UNPROVED[start + rest];
    assert.ok(answers !== undefined, `GitHub gives no answer under the name "${start}${rest}"`);
    this.state['proof'] = prove(this, { ...answers, env: ON_GITHUB });
  },
);

Then(/^it exits 0 and says "(rattle: .+)"$/, function (said: string) {
  const { status, stdout, stderr } = proofOf(this);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(said), stdout);
});
Then(/^it exits 1, says "(.+)" and leaves no record$/, function (said: string) {
  const { status, stdout, stderr, output, record, leftBehind } = proofOf(this);
  assert.equal(status, 1, stderr);
  assert.ok(`${stdout}${stderr}`.includes(said), `${stdout}${stderr}`);
  assert.ok(!stdout.includes('every program proved'));
  assert.deepEqual([output, record, leftBehind], ['', undefined, []]);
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
Then('it asked GitHub alone, and leaves no record', function () {
  const { calls, output, record } = proofOf(this);
  assert.ok(calls.length > 0 && calls.every((call) => call.startsWith('gh ')), calls.join('\n'));
  assert.deepEqual([output, record], ['', undefined]);
});
Then('it leaves the record of the files it proved', function () {
  const { calls, output, record } = proofOf(this);
  const name = /^record=(rattle-proof-[0-9a-f]{64})\n$/.exec(output)?.[1];
  assert.ok(name !== undefined, output);
  assert.equal(record, `${name}: proved at ${COMMIT}\n`);
  assert.equal(calls[0], `gh api repos/owner/server/actions/artifacts?name=${name}`);
});
Then(
  'the record has another name after a change of each of these:',
  { timeout: 60_000 },
  function (table: DataTable) {
    const script = readFileSync(join(RATTLE, 'prove.sh'), 'utf8');
    const changed: Record<string, Change> = {
      'tables/alpha.tsv': {
        files: { 'tables/alpha.tsv': 'another', 'tables/beta.tsv': 'another' },
        env: { PRINTS: 'another' },
      },
      'alpha/src/main.rt': { files: { 'alpha/src/main.rt': 'right\nmore\n' } },
      'pins.json': { files: { 'pins.json': JSON.stringify(PINS, null, 2) } },
      'prove.sh': { files: { 'prove.sh': `${script}# another\n` } },
      'a new file': { files: { 'alpha/proofs/Other.antt': '-- another\n' } },
      'weakened/rule.patch': { files: { 'weakened/rule.patch': `Also: ${WEAKENING}` } },
      'alpha/proofs/Lib.antt': { files: { 'alpha/proofs/Lib.antt': '-- another\n' } },
    };
    const named = (change: Change): string => {
      const { status, stderr, output } = prove(this, change);
      assert.equal(status, 0, stderr);
      return output;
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

const FILE = '.github/workflows/gate-proof.yml';
/** The whole of the job is compared: what it may do is what is written here. */
function assertProof(text: string): void {
  const { name, on, permissions, jobs, ...others } = parse(text) as Record<string, unknown> & {
    jobs: Record<string, Record<string, unknown> & { steps: Record<string, unknown>[] }>;
  };
  assert.deepEqual([name, others], ['gate proof', {}]);
  assert.deepEqual(on, { workflow_call: null, pull_request: { paths: [FILE] } });
  assert.deepEqual(permissions, { contents: 'read', actions: 'read' });
  assert.deepEqual(Object.keys(jobs), ['proof']);
  const { steps, 'timeout-minutes': limit, ...job } = jobs['proof']!;
  assert.deepEqual(job, { name: 'proof', 'runs-on': 'ubuntu-24.04' });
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
    path: '${{ runner.temp }}/record.txt',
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
