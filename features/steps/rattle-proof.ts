import assert from 'node:assert/strict';
import { chmodSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import {
  CALLER,
  CHECKED,
  COMMIT,
  type Change,
  FILES,
  JUDGE,
  LIST,
  PINS,
  READER,
  SHARED,
  WEAKENING,
  build,
  claimOf,
  commit,
  git,
  mkdirp,
  proofOf,
  prove,
  put,
  sha256,
} from '../support/rattle-proof.js';
import { canonical } from '../../tools/workflow-programs/src/domain/json.js';
import { Then, When } from './helpers.js';

/** How rattle/prove.sh ends, for each change of what it proves (features/support/rattle-proof.ts). */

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
