import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonical } from '../../tools/workflow-programs/src/domain/json.js';
import {
  CALLER,
  type Change,
  FILES,
  type Manifest,
  type Proof,
  READER,
  RECORD,
  commit,
  proofOf,
  prove,
  put,
  sha256,
} from '../support/rattle-proof.js';
import { Then, When } from './helpers.js';

/**
 * The record of a proof that was made before (docs/design/journal/430.md): what `gh attestation verify` answers is
 * written here, as GitHub writes it, and the manifest is what git says of the two repositories, never what the script says.
 */
const KIND = 'https://github.com/cdeust/architect-os/rattle-proof/v1';
const RUNS = 'https://github.com/owner/server/actions/runs';
const SIGNER = 'https://github.com/owner/server/.github/workflows/gate-run.yml@refs/heads/main';
const ON_GITHUB = { GITHUB_REPOSITORY: 'owner/server' };
/** The commit that the run 7 proved: another one, with the same files. */
const FORMER = 'c'.repeat(40);

type Json = Record<string, unknown>;
interface Different {
  /** What is signed, what the certificate says, and the kind. */
  said?: Json;
  certificate?: Json;
  kind?: string;
  /** What is signed is this, whole. */
  predicate?: unknown;
}
const recordOf = (files: unknown, judge: string, different: Different = {}): Json => ({
  verificationResult: {
    statement: {
      predicateType: different.kind ?? KIND,
      predicate:
        'predicate' in different
          ? different.predicate
          : {
              commit: FORMER,
              judge,
              run_id: 7,
              run_attempt: 1,
              job: 'gate-linux-proof / proof',
              manifest: files,
              ...different.said,
            },
    },
    signature: {
      certificate: {
        subjectAlternativeName: SIGNER,
        runInvocationURI: `${RUNS}/7/attempts/1`,
        sourceRepositoryDigest: FORMER,
        buildSignerDigest: judge,
        ...different.certificate,
      },
    },
  },
});

type Records = NonNullable<Change['records']>;
const differing =
  (different: Different): Records =>
  (files, judge) => [recordOf(files, judge, different)];
/** The record of other files. */
const ofFiles =
  (change: (files: Manifest) => unknown): Records =>
  (files, judge) => [recordOf(change(files), judge)];
const OTHER = `100644 ${'b'.repeat(40)}`;
const without = (files: Record<string, string>, path: string): Record<string, string> => {
  assert.ok(path in files, path);
  return Object.fromEntries(Object.entries(files).filter(([held]) => held !== path));
};
const judgedWith =
  (path: string, entry: string) =>
  (files: Manifest): Manifest => {
    assert.ok(path in files.judged, path);
    return { ...files, judged: { ...files.judged, [path]: entry } };
  };
const judgingWith =
  (path: string) =>
  (files: Manifest): Manifest => {
    assert.ok(path in files.judging, path);
    return { ...files, judging: { ...files.judging, [path]: OTHER } };
  };

const KEPT: Record<string, Records> = {
  'a run signed the record of these files': differing({}),
  'the job that signs was started again after its proof': differing({
    certificate: { runInvocationURI: `${RUNS}/7/attempts/3` },
  }),
  'records that say something else come before it': (files, judge) => [
    'a word',
    recordOf(files, judge, { said: { job: 'another' } }),
    recordOf(files, judge),
  ],
};
const PASSED_OVER: Record<string, Records | undefined> = {
  'there is no record': () => [],
  'GitHub does not answer': undefined,
  'the record is of another kind': differing({ kind: `${KIND.slice(0, -1)}2` }),
  'another file of main signed it': differing({
    certificate: { subjectAlternativeName: SIGNER.replace('gate-run', 'release') },
  }),
  'the file of a branch signed it': differing({
    certificate: { subjectAlternativeName: SIGNER.replace('heads/main', 'heads/other') },
  }),
  'the main of another repository signed it': differing({
    certificate: { subjectAlternativeName: SIGNER.replace('owner/server', 'other/server') },
  }),
  'nobody is named as its signer': differing({ certificate: { subjectAlternativeName: null } }),
  'it names another run than the one that signed': differing({ said: { run_id: 8 } }),
  'a run of another repository signed it': differing({
    certificate: { runInvocationURI: `${RUNS.replace('owner', 'other')}/7/attempts/1` },
  }),
  'the run that signed is not one': differing({
    said: { run_id: 0, run_attempt: 0 },
    certificate: { runInvocationURI: 'https://github.com/owner/server' },
  }),
  'the name of the run that signed goes on': differing({
    certificate: { runInvocationURI: `${RUNS}/7/attempts/1/logs` },
  }),
  'its certificate names no run': differing({ certificate: { runInvocationURI: null } }),
  'it names no run': differing({ said: { run_id: null } }),
  'it names an attempt after the one that signed': differing({ said: { run_attempt: 2 } }),
  'it names an attempt before the first': differing({ said: { run_attempt: 0 } }),
  'it names no attempt': differing({ said: { run_attempt: null } }),
  'it names another job': differing({ said: { job: 'gate-linux' } }),
  'it names no job': differing({ said: { job: null } }),
  'it names another commit than the one the run was started on': differing({
    said: { commit: OTHER.slice(7) },
  }),
  'it names another judge than the file that signed': differing({ said: { judge: FORMER } }),
  'it names no commit, nor does the certificate': differing({
    said: { commit: null },
    certificate: { sourceRepositoryDigest: null },
  }),
  'its commit is short, as that of the certificate': differing({
    said: { judge: 'abc' },
    certificate: { buildSignerDigest: 'abc' },
  }),
  'that run proved another program': ofFiles(judgedWith('rattle/alpha/src/main.rt', OTHER)),
  'that run read a link where a table is': ofFiles((files) => {
    const path = 'rattle/tables/alpha.tsv';
    return judgedWith(path, files.judged[path]!.replace('100644', '120000'))(files);
  }),
  'that run had one file less': ofFiles((files) => ({
    ...files,
    judged: without(files.judged, 'rattle/alpha/proofs/Lib.antt'),
  })),
  'that run had one file more': ofFiles((files) => ({ ...files, judged: { ...files.judged, more: OTHER } })),
  'that run had another reader of the tables': ofFiles(judgingWith(READER)),
  'that run was called in another way': ofFiles(judgingWith(CALLER)),
  'that run was judged without the reader': ofFiles((files) => ({
    ...files,
    judging: without(files.judging, READER),
  })),
  'what is signed names no files': differing({ said: { manifest: null } }),
  'what is signed is nothing': differing({ predicate: null }),
  'what is signed is a word': differing({ predicate: 'proved' }),
};
When(/^the proof runs on GitHub, and (.+)$/, function (what: string) {
  assert.ok(what in KEPT || what in PASSED_OVER, `GitHub gives no answer under the name "${what}"`);
  const records = KEPT[what] ?? PASSED_OVER[what];
  this.state['proof'] = prove(this, { ...(records === undefined ? {} : { records }), env: ON_GITHUB });
});

/** What a change could bring to judge itself: each lets everything pass, were it the one that is run. */
const ADMITS_ALL = FILES[`tables/${RECORD}.tsv`]!.replaceAll('\trefused\n', '\tcounted\n')
  .replaceAll('\tneeded\n', '\tdone\n')
  .replaceAll('\tpassed_over\n', '\tkept\n');
const BELIEVES = `import os
with open(os.environ["GITHUB_OUTPUT"], "a") as output:
    output.write("run=7\\nattempt=1\\n")
`;
const BROUGHT: Record<string, Record<string, string>> = {
  'another prove.sh': { 'prove.sh': '#!/usr/bin/env bash\n' },
  'another record.py': { 'record.py': BELIEVES },
  'another surface.py': { 'surface.py': BELIEVES },
  'another reader of the tables': { [`../${READER}`]: 'def decide(*_, **__):\n    return "kept"\n' },
  'a table that keeps every record': { [`tables/${RECORD}.tsv`]: ADMITS_ALL },
};
When(/^a program is not proved, in a commit that brings (.+)$/, function (what: string) {
  const files = BROUGHT[what];
  assert.ok(files !== undefined, `no commit brings "${what}"`);
  const records = PASSED_OVER['the file of a branch signed it']!;
  this.state['proof'] = prove(this, { files, records, env: { ...ON_GITHUB, PROOF: 'fails' } });
});

/** The surface of the judged commit: what git says of the paths of its list. */
const surfaceOf = ({ manifest, root }: Proof): string => {
  const { judged } = manifest;
  const tree = spawnSync('git', ['-C', join(root, 'judged'), 'rev-parse', 'HEAD:rattle'], {
    encoding: 'utf8',
  });
  const read = (path: string): string => {
    const at = spawnSync('git', ['-C', join(root, 'judged'), 'rev-parse', `HEAD:${path}`], {
      encoding: 'utf8',
    });
    return `100644 ${at.stdout.trim()}`;
  };
  assert.ok(Object.keys(judged).length > 0);
  return canonical({
    [READER]: read(READER),
    [CALLER]: read(CALLER),
    rattle: `040000 ${tree.stdout.trim()}`,
  });
};
/** What the first step gives, whole; and nothing comes from the step that runs the programs. */
function assertGiven(proof: Proof, run: string): void {
  const { output, outputOfProof, commit: at, judge, manifest } = proof;
  assert.equal(
    output,
    `record=${sha256(canonical(manifest))}\ncommit=${at}\njudge=${judge}\nsurface=${surfaceOf(proof)}\n${run}`,
  );
  assert.equal(outputOfProof, '');
}
/** The one question to GitHub: the attestations of the manifest, by the file of main, on machines of GitHub. */
function assertAsked({ calls }: Proof): void {
  const asked = calls.filter((call) => call.startsWith('gh '));
  assert.deepEqual(asked, [
    'gh attestation verify scratch/rattle/manifest.json --deny-self-hosted-runners --repo owner/server ' +
      `--cert-identity ${SIGNER} --cert-oidc-issuer https://token.actions.githubusercontent.com ` +
      `--predicate-type ${KIND} --format json`,
  ]);
}
Then('it asked GitHub alone, and gives the record, the two commits, the surface and that run', function () {
  const proof = proofOf(this);
  assertAsked(proof);
  assert.equal(proof.calls.length, 1);
  assertGiven(proof, 'run=7\nattempt=1\n');
});
Then('it asked GitHub once, and gives the record, the two commits and the surface, but no run', function () {
  const proof = proofOf(this);
  assertAsked(proof);
  assertGiven(proof, '');
});

interface Signed {
  status: number | null;
  stderr: string;
  manifest: string | undefined;
  predicate: string | undefined;
}
/** The job that signs: the two commits again, and what the job of the proof said of them. */
function sign({ root, output }: Proof): Signed {
  const given = Object.fromEntries(
    output
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(/=(.*)/s).slice(0, 2) as [string, string]),
  );
  const { status, stderr } = spawnSync(
    'python3',
    ['-I', '-B', 'judge/rattle/record.py', 'sign', 'judged', 'signed'],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'],
        RECORD: given['record'],
        COMMIT: given['commit'],
        JUDGE: given['judge'],
        PROOF_RUN: '9',
        PROOF_ATTEMPT: '2',
      },
    },
  );
  const read = (name: string): string | undefined =>
    existsSync(join(root, 'signed', name)) ? readFileSync(join(root, 'signed', name), 'utf8') : undefined;
  return { status, stderr, manifest: read('manifest.json'), predicate: read('predicate.json') };
}
Then(
  'the record that the gate signs of it names its run, its attempt, its job, the two commits and the files',
  function () {
    const proof = proofOf(this);
    const { status, stderr, manifest, predicate } = sign(proof);
    assert.deepEqual([status, stderr], [0, '']);
    assert.equal(manifest, canonical(proof.manifest));
    assert.deepEqual(JSON.parse(predicate ?? ''), {
      commit: proof.commit,
      judge: proof.judge,
      run_id: 9,
      run_attempt: 2,
      job: 'gate-linux-proof / proof',
      manifest: proof.manifest,
    });
  },
);
Then('the next run on the same files believes that record, and proves nothing', function () {
  const former = proofOf(this);
  const predicate: unknown = JSON.parse(sign(former).predicate ?? '');
  const certificate = {
    runInvocationURI: `${RUNS}/9/attempts/2`,
    sourceRepositoryDigest: former.commit,
    buildSignerDigest: former.judge,
  };
  const records: Records = (files, judge) => [recordOf(files, judge, { predicate, certificate })];
  const next = prove(this, { records, env: ON_GITHUB });
  assert.equal(next.status, 0, next.stderr);
  assertGiven(next, 'run=9\nattempt=2\n');
});

const MOVED: Record<string, (proof: Proof) => void> = {
  'the judged commit has another program': ({ root }) => {
    put(join(root, 'judged'), 'rattle/alpha/src/main.rt', 'other\n');
    commit(join(root, 'judged'), 'Another program');
  },
  'the judged commit is another one of the same files': ({ root }) =>
    void commit(join(root, 'judged'), 'Another'),
  'the judging commit is another one of the same files': ({ root }) =>
    void commit(join(root, 'judge'), 'Another'),
};
When(/^the gate signs its record, and (.+)$/, function (what: string) {
  const moved = MOVED[what];
  assert.ok(moved !== undefined, `nothing moves under the name "${what}"`);
  const proof = proofOf(this);
  moved(proof);
  this.state['signed'] = sign(proof);
});
Then(/^no record is written, and the job says that the proof is not that of (.+)$/, function (names: string) {
  const { status, stderr, manifest, predicate } = this.state['signed'] as Signed;
  assert.deepEqual([status, manifest, predicate], [1, undefined, undefined]);
  assert.equal(stderr, `rattle: the proof is not that of these two commits: ${names}\n`);
});
