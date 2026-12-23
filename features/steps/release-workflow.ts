import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import {
  RELEASE,
  RELEASE_BREAKS,
  RELEASE_TRY,
  checkRelease,
  checkReleaseTry,
  jobsOf,
  type Decided,
} from './release-rules.js';

/** The hosted part of deploy, status and rollback (docs/design/journal/422.md): two workflows and the script that downloads. */
const committed = (file: string): string => readFileSync(join(ROOT, '.github/workflows', file), 'utf8');
const RULES: Record<string, (text: string) => void> = {
  [RELEASE]: checkRelease,
  [RELEASE_TRY]: checkReleaseTry,
};

Then('the workflow of the releases and the one that tries a version keep their rules', () => {
  for (const [file, rule] of Object.entries(RULES)) rule(committed(file));
});
Then('a copy of the release workflow {string} {} is refused', (file: string, change: string) => {
  const broken = RELEASE_BREAKS[change];
  assert.ok(broken !== undefined, `no change named "${change}"`);
  assert.throws(() => RULES[file]!(broken(committed(file))), assert.AssertionError);
});

/** `build 3, try 3, authorise, change 3, check 2`, as tools/release/features/release.feature writes a plan. */
function decidedOf(words: string): Decided {
  const parts = words.split(', ').filter(Boolean);
  const after = (word: string) =>
    parts.filter((part) => part.startsWith(`${word} `)).flatMap((part) => part.split(' ').slice(1));
  return {
    build: after('build')[0] ?? null,
    tries: after('try'),
    authorise: parts.includes('authorise'),
    changes: after('change').map((tag) => ({ tag, reason: 'deploy' })),
    checks: after('check'),
  };
}
Then('for the plan {string} the jobs that run are {string}', (words: string, jobs: string) =>
  assert.equal(jobsOf(committed(RELEASE), decidedOf(words)).join(' '), jobs),
);
Then('for the plan {string} with {word} in failure the jobs that run are {string}', (words, failing, jobs) =>
  assert.equal(jobsOf(committed(RELEASE), decidedOf(words as string), failing as string).join(' '), jobs),
);

const TAG = 'v0.1.0-alpha.3';
const TARGET = 'linux-x64';
const NAME = `architect-os-preview-${'c'.repeat(40)}-${TARGET}.tar.gz`;
interface Download {
  root: string;
  status: number | null;
  stdout: string;
  stderr: string;
}
/** A `gh` that answers one line and a `curl` that serves one file, both of which note how they were called. */
Given(
  'a published version whose archive is {string} and whose digest is of {string}',
  function (served: string, signed: string) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fetch-version-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    for (const folder of ['bin', 'download']) mkdirSync(join(root, folder));
    const digest = createHash('sha256').update(signed).digest('hex');
    writeFileSync(join(root, 'row'), signed === '' ? '' : `${NAME} sha256:${digest}\n`);
    writeFileSync(join(root, 'served'), served);
    const bin = (name: string, body: string) => {
      const file = join(root, 'bin', name);
      writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$@" > "${join(root, `${name}.called`)}"\n${body}\n`);
      chmodSync(file, 0o755);
    };
    bin('gh', `cat "${join(root, 'row')}"`);
    bin(
      'curl',
      `while [ "$#" -gt 0 ]; do [ "$1" = --output ] && cp "${join(root, 'served')}" "$2"; shift; done`,
    );
    this.state['download'] = { root, status: null, stdout: '', stderr: '' } satisfies Download;
  },
);

When('the script downloads it with {string}', function (operands: string) {
  const scene = stored<Download>(this, 'download');
  const args = operands
    .replaceAll('<tag>', TAG)
    .replaceAll('<directory>', join(scene.root, 'download'))
    .split(' ')
    .filter(Boolean);
  const { status, stdout, stderr } = spawnSync('sh', [join(ROOT, 'scripts/fetch-preview-version'), ...args], {
    cwd: scene.root,
    env: { PATH: `${join(scene.root, 'bin')}:/usr/bin:/bin` },
    encoding: 'utf8',
  });
  Object.assign(scene, { status, stdout, stderr });
});
Then('it prints where the archive is, taken from its public address without a credential', function () {
  const { root, status, stdout, stderr } = stored<Download>(this, 'download');
  const archive = join(root, 'download', NAME);
  assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: `${archive}\n`, stderr: '' });
  assert.equal(readFileSync(archive, 'utf8'), 'the program');
  const called = readFileSync(join(root, 'curl.called'), 'utf8').trimEnd().split('\n');
  assert.equal(called.at(-1), `https://github.com/cdeust/architect-os/releases/download/${TAG}/${NAME}`);
  assert.equal(called[0], '-q');
  assert.ok(!called.some((argument) => /^(?:-H|--header|-u|--user|--insecure|-k)$/.test(argument)));
  assert.match(
    readFileSync(join(root, 'gh.called'), 'utf8'),
    new RegExp(`^api\\n.*/releases/tags/${TAG}\\n`),
  );
});
Then('it refuses with {string}', function (message: string) {
  const { status, stdout, stderr } = stored<Download>(this, 'download');
  assert.deepEqual(
    { status, stdout, stderr },
    { status: 2, stdout: '', stderr: `fetch-preview-version: ${message}\n` },
  );
});
Then('it downloads nothing', function () {
  const { root } = stored<Download>(this, 'download');
  assert.deepEqual(
    [readdirSync(join(root, 'download')), readdirSync(root).includes('curl.called')],
    [[], false],
  );
});
