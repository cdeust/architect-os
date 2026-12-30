import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// CLAUDE.md and docs/ describe the tree as it is. Two commits removed the first realisation and Docker and left
// their paths in these documents, and the gate was green (journal, §68): nothing read the paths. These steps do.
// They also read the links to a section: one named a section that no document held any more (journal, §447); and the
// links to a file: one climbed a directory too far, and only a link to a section was followed (journal §501).

/** A token with one of these is a pattern or a placeholder, not a path: `services/<name>/worker`, `data/sql/*.sql`. */
const NOT_LITERAL = /[<>*{}$|()[\]=]/;

/** Directories a build or a run writes: what they hold depends on the host, so a path into them is not checked. */
const GENERATED = new Set(['dist', 'node_modules', 'reports', '.stryker-tmp', '.git']);

/**
 * The paths of the repository a document cites and that do not exist. A citation is a token between backticks,
 * without a space, whose first segment is an entry of the root; its anchor (`#...`) and its line (`:12`) are not
 * part of the path.
 */
function missingPaths(text: string, roots: ReadonlySet<string>, exists: (path: string) => boolean): string[] {
  const cited = [...text.matchAll(/`([^`\s]+)`/g)].map((match) => match[1] as string);
  const paths = cited
    .filter((token) => token.includes('/') && !NOT_LITERAL.test(token))
    .map((token) => token.split(/[#:]/)[0] as string)
    .filter((path) => {
      const segments = path.split('/');
      return roots.has(segments[0] as string) && !segments.some((segment) => GENERATED.has(segment));
    });
  return [...new Set(paths)].filter((path) => !exists(path));
}

const missingIn = (text: string): string[] =>
  missingPaths(text, new Set(readdirSync(ROOT)), (path) => existsSync(join(ROOT, path)));

/** The anchors GitHub gives the sections of a Markdown text: each heading as it is read, and the ids typed in it. */
function anchorsOf(markdown: string): Set<string> {
  const text = markdown.replace(/^(```|~~~)[^]*?^\1/gm, '');
  const anchors = new Set([...text.matchAll(/<a (?:id|name)="([^"]+)"/g)].map((match) => match[1] as string));
  for (const [, heading] of text.matchAll(/^#{1,6} +(.+?)[ #]*$/gm)) {
    const read = (heading as string).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase();
    const slug = read.replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replaceAll(' ', '-');
    let anchor = slug;
    for (let twin = 1; anchors.has(anchor); twin += 1) anchor = `${slug}-${twin}`;
    anchors.add(anchor);
  }
  return anchors;
}

/** The links of the document `name` to a section, of itself or of another one of the tree, that does not exist. */
function missingSections(name: string, text: string): string[] {
  return [...text.matchAll(/\]\(([^()\s:#]*)#([^()\s]+)\)/g)]
    .map(([, path, anchor]) => ({ path: path as string, anchor: anchor as string }))
    .filter(({ path }) => path === '' || path.endsWith('.md'))
    .filter(({ path, anchor }) => {
      const target = join(ROOT, dirname(name), path);
      const held = path === '' ? text : existsSync(target) ? readFileSync(target, 'utf8') : '';
      return !anchorsOf(held).has(anchor);
    })
    .map(({ path, anchor }) => `${path}#${anchor}`);
}

/** The files the document `name` links, whole or at a size (`?raw=true`), that the tree does not hold: a file beside
    the checkout is not of the tree, so a link that leaves the root is one of them whatever the host holds there. */
function missingFiles(name: string, text: string): string[] {
  return [...text.matchAll(/\]\(([^()\s:#?]+)(?:\?[^()\s#]*)?\)/g)]
    .map((match) => match[1] as string)
    .filter((path) => {
      const target = join(dirname(name), path);
      return target.split(sep)[0] === '..' || !existsSync(join(ROOT, target));
    });
}

const filesMissing = (world: ArchitectWorld): string[] =>
  missingFiles(stored<string>(world, 'documentName'), stored<string>(world, 'document'));

const sectionsMissing = (world: ArchitectWorld): string[] =>
  missingSections(stored<string>(world, 'documentName'), stored<string>(world, 'document'));

Given('the committed document {string}', function (name: string) {
  this.state['document'] = readFileSync(join(ROOT, name), 'utf8');
  this.state['documentName'] = name;
});

Then('every path of the repository it cites exists', function () {
  assert.deepEqual(missingIn(stored<string>(this, 'document')), []);
});

Then('every file it links to exists', function () {
  assert.deepEqual(filesMissing(this), []);
});

Then('every section it links to exists', function () {
  assert.deepEqual(sectionsMissing(this), []);
});

When(
  'a copy of the committed document {string} also cites {string}',
  function (name: string, citation: string) {
    this.state['documentName'] = name;
    this.state['document'] = `${readFileSync(join(ROOT, name), 'utf8')}\nSee ${citation}.\n`;
  },
);

Then('that copy of the document is refused for the path {string}', function (path: string) {
  assert.deepEqual(missingIn(stored<string>(this, 'document')), [path]);
});

Then('that copy of the document is refused for the file {string}', function (path: string) {
  assert.deepEqual(filesMissing(this), [path]);
});

Then('that copy of the document is refused for the section {string}', function (section: string) {
  assert.deepEqual(sectionsMissing(this), [section]);
});

Then('that copy of the document is accepted', function () {
  assert.deepEqual(missingIn(stored<string>(this, 'document')), []);
  assert.deepEqual(filesMissing(this), []);
  assert.deepEqual(sectionsMissing(this), []);
});
