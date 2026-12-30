import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { hostFolderOf, maintainerText, publicationPage } from '../../src/domain/publication.js';
import type { Publication, Target } from '../../src/domain/target.js';
import { operatorText } from '../../src/infrastructure/text-file.js';
import { temporaryDirectory } from './fixtures.js';
import { Given, Then, type DeliverWorld } from './support.js';

/** The characters a table or a step cannot hold, by the names the scenarios give them. */
const CHARACTERS: Readonly<Record<string, string>> = {
  lf: '\n',
  cr: '\r',
  sp: ' ',
  zw: '\u200b',
  rlo: '\u202e',
  bom: '\ufeff',
};
const real = (text: string): string => text.replace(/\{(\w+)\}/g, (_, name: string) => CHARACTERS[name]!);

Then(
  'the text {string} for the maintainer has the title {string} and the body {string}',
  function (text: string, title: string, body: string) {
    assert.deepEqual(maintainerText(real(text)), { title, body: real(body) });
  },
);

Then('the text {string} for the maintainer is refused as {string}', function (text: string, refused: string) {
  assert.deepEqual(maintainerText(real(text)), { refused });
});

interface TextScene {
  worktree: string;
  path: string;
}

const scene = (world: DeliverWorld): TextScene => world.state['text'] as TextScene;
const GOOD = 'Fix the parser\n\nfixes #1\n';

function start(world: DeliverWorld): TextScene {
  const root = temporaryDirectory(world);
  const made = { worktree: join(root, 'worktree'), path: join(root, 'text.md') };
  mkdirSync(made.worktree);
  world.state['text'] = made;
  return made;
}

Given('the file of the operator holds {string}', function (text: string) {
  writeFileSync(start(this).path, real(text));
});

Given('the file of the operator is absent', function () {
  start(this);
});

Given('the file of the operator is named by a relative path', function () {
  const s = start(this);
  writeFileSync(s.path, GOOD);
  s.path = relative(process.cwd(), s.path);
});

Given('the file of the operator is a folder', function () {
  mkdirSync(start(this).path);
});

Given('the file of the operator is a link to a good text', function () {
  const { path } = start(this);
  writeFileSync(`${path}.target`, GOOD);
  symlinkSync(`${path}.target`, path);
});

Given('the file of the operator is in the worktree', function () {
  const s = start(this);
  s.path = join(s.worktree, 'text.md');
  writeFileSync(s.path, GOOD);
});

Given('the file of the operator holds bytes that are not UTF-8', function () {
  writeFileSync(start(this).path, Buffer.from([0x61, 0xff]));
});

Given('the file of the operator holds the shape of a credential', function () {
  writeFileSync(start(this).path, `Fix the parser\n\n${'gh'}p_${'a'.repeat(24)}\n`);
});

Given('the file of the operator is beside the worktree, under a name that starts like it', function () {
  const s = start(this);
  s.path = `${s.worktree}-text.md`;
  assert.ok(basename(s.path).startsWith(basename(s.worktree)));
  writeFileSync(s.path, GOOD);
});

Then(
  'the file of the operator gives the title {string} and the body {string}',
  function (title: string, body: string) {
    const { path, worktree } = scene(this);
    assert.deepEqual(operatorText(path, worktree), { title, body: real(body) });
  },
);

Then('the file of the operator is refused as {string}', function (refused: string) {
  const { path, worktree } = scene(this);
  assert.deepEqual(operatorText(path, worktree), { refused });
});

Then('the path {string} belongs to {string}', function (path: string, whose: string) {
  assert.equal(hostFolderOf(path) ?? 'the maintainer', whose);
});

Then('the page of a publication that changes {string} shows {string}', function (path: string, line: string) {
  const target = { repository: 'maintainer/project', destination: 'main' } as Target;
  const publication = {
    repository: 'operator/project',
    author: { name: 'Ada', email: 'ada@example.invalid' },
  } as Publication;
  const sent = {
    branch: 'deliver/step',
    base: 'a',
    reviewed: 'b',
    commit: 'c',
    files: [real(path)],
    checks: [],
    draft: false,
  };
  const page = publicationPage(target, publication, sent, { title: 'Fix', body: '' });
  assert.ok(page.split('\n').includes(line), page);
});
