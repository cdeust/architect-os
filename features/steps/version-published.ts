import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/** The program that publishes a version, over the releases of features/fixtures/releases-gh.py (journal, §422 and §445). */
const TAG = 'v0.1.0-alpha.3';
const SHA = 'c'.repeat(40);
const RUN = '42';
const NOTES = (run: string): string =>
  `Built from ${SHA} by run ${run}. How to verify and install it: docs/preview-bundle.md.`;
const FILES = { 'a.tar.gz': 'the program', 'a.tar.gz.sha256': 'its digest' };
interface Release {
  id: number;
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  latest?: boolean;
  body: string | null;
  files: string[];
}
interface Kept {
  there: Release[];
  calls: string[];
  made: number;
  lost: string;
  done: '' | 'whole' | 'a part';
  refused: string;
  hidden: boolean;
}
interface Publication {
  folder: string;
  before: Release[];
  ran: { status: number | null; stdout: string; stderr: string };
}

const publicationOf = (world: ArchitectWorld): Publication => stored<Publication>(world, 'publication');
const keptBy = ({ folder }: Publication): Kept =>
  JSON.parse(readFileSync(join(folder, 'bin/releases.json'), 'utf8')) as Kept;
function keep(publication: Publication, change: Partial<Kept>): void {
  writeFileSync(
    join(publication.folder, 'bin/releases.json'),
    JSON.stringify({ ...keptBy(publication), ...change }),
  );
}
const published = (id: number, tag: string, body: string | null = 'By hand.'): Release => ({
  id,
  tag_name: tag,
  draft: false,
  prerelease: true,
  latest: false,
  body,
  files: ['old'],
});

/** What stands among the releases before the run, by the words of a scenario. */
const BEFORE: Record<string, Release[]> = {
  nothing: [],
  // A page of others comes first, one of which says nothing and one what a line reader would cut.
  'a release of another tag of this run, on the second page': [
    ...Array.from({ length: 98 }, (_, rank) => published(rank + 1, `v0.0.${rank}-alpha.1`)),
    published(99, 'v0.1.0-alpha.1', null),
    published(100, 'v0.1.0-alpha.2', 'one\u2028two\u0085three'),
    { ...published(101, 'v0.0.99-alpha.9', NOTES(RUN)), draft: true },
  ],
  'a draft of another run for the same tag': [{ ...published(101, TAG, NOTES('41')), draft: true }],
  'a draft of a run whose number begins with that of this one': [
    { ...published(101, TAG, NOTES(`${RUN}1`)), draft: true },
  ],
  'a draft without a word for the same tag': [{ ...published(101, TAG, null), draft: true }],
  'the release of another run for the same tag': [published(101, TAG, NOTES('41'))],
  'the release of this run': [published(101, TAG, NOTES(RUN))],
  'two drafts of this run': [101, 102].map((id) => ({ ...published(id, TAG, NOTES(RUN)), draft: true })),
};

Given('a version to publish, where there is {}', function (before: string) {
  const there = BEFORE[before];
  assert.ok(there !== undefined, `no releases as "${before}"`);
  const folder = mkdtempSync(join(tmpdir(), 'aos-version-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of ['bin', 'version']) mkdirSync(join(folder, name));
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(folder, 'version', name), text);
  cpSync(join(ROOT, 'features/fixtures/releases-gh.py'), join(folder, 'bin/gh'));
  chmodSync(join(folder, 'bin/gh'), 0o755);
  const kept: Kept = { there, calls: [], made: 0, lost: '', done: '', refused: '', hidden: false };
  writeFileSync(join(folder, 'bin/releases.json'), JSON.stringify(kept));
  const ran = { status: null, stdout: '', stderr: '' };
  this.state['publication'] = { folder, before: there, ran } satisfies Publication;
});
Given(
  /^GitHub does not answer about (the .+), which it (did|did not do|did a part of)$/,
  function (lost: string, did: string) {
    const done = did === 'did' ? 'whole' : did === 'did not do' ? '' : 'a part';
    keep(publicationOf(this), { lost, done });
  },
);
Given('the release is refused {}', function (refused: string) {
  keep(publicationOf(this), { refused });
});
Given('GitHub does not list yet what was just made', function () {
  keep(publicationOf(this), { hidden: true });
});

function publish(publication: Publication): void {
  const { status, stdout, stderr } = spawnSync(
    'python3',
    ['-I', '-B', join(ROOT, 'scripts/ci_publish_version.py'), 'version'],
    {
      cwd: publication.folder,
      encoding: 'utf8',
      env: {
        PATH: `${join(publication.folder, 'bin')}${delimiter}${process.env['PATH'] ?? ''}`,
        GH_TOKEN: 'a-token-of-nobody',
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_SHA: SHA,
        GITHUB_RUN_ID: RUN,
        TAG,
      },
    },
  );
  publication.ran = { status, stdout, stderr };
}
When('the run publishes it', function () {
  publish(publicationOf(this));
});
When('the job is lost, and the run publishes it again', function () {
  const publication = publicationOf(this);
  publish(publication);
  assert.deepEqual(publication.ran, {
    status: 1,
    stdout:
      '::error title=The version is not published::GitHub gave no answer\n::notice title=No answer::GITHUB\n',
    stderr: '',
  });
  keep(publication, { done: 'whole', hidden: false });
  publish(publication);
});

/** What the run made: nothing that was there of others has moved. */
function madeBy(publication: Publication, left: Release[]): Omit<Release, 'id'>[] {
  const { there } = keptBy(publication);
  assert.deepEqual(
    there.filter(({ id }) => id < 900),
    left,
  );
  return there.filter(({ id }) => id >= 900).map(({ id: _, ...release }) => release);
}
const VERSION: Omit<Release, 'id'> = {
  tag_name: TAG,
  draft: false,
  prerelease: true,
  latest: false,
  body: NOTES(RUN),
  files: Object.values(FILES),
};
Then(
  /^it is one release with every file, that no user is sent to(|, and nothing else has moved)$/,
  function (others: string) {
    const publication = publicationOf(this);
    assert.deepEqual(publication.ran, { status: 0, stdout: `${TAG} is published\n`, stderr: '' });
    assert.deepEqual(madeBy(publication, others === '' ? [] : publication.before), [VERSION]);
  },
);
Then('it is the release that the attempt before published', function () {
  const publication = publicationOf(this);
  const stdout = `${TAG} was published by an earlier attempt of this run\n`;
  assert.deepEqual(publication.ran, { status: 0, stdout, stderr: '' });
  const { there } = keptBy(publication);
  assert.deepEqual(
    there.map(({ id: _, ...release }) => release),
    [VERSION],
  );
});
Then('it is left as it is, with the words {string}', function (stdout: string) {
  const publication = publicationOf(this);
  assert.deepEqual(publication.ran, { status: 0, stdout: `${stdout}\n`, stderr: '' });
  assert.deepEqual(madeBy(publication, publication.before), []);
  assert.deepEqual(keptBy(publication).calls, ['the list']);
});
Then('the job is red and nothing is made: {string}', function (words: string) {
  const publication = publicationOf(this);
  const stdout = `::error title=The version is not published::${words}\n`;
  assert.deepEqual(publication.ran, { status: 1, stdout, stderr: '' });
  assert.deepEqual(madeBy(publication, publication.before), []);
});
Then('the job is red for what GitHub refused, and it does not start again', function () {
  const { ran } = publicationOf(this);
  assert.equal(ran.status, 1);
  assert.equal(ran.stdout, '');
  assert.match(ran.stderr, /CalledProcessError/);
});
