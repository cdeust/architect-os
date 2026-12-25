import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import {
  CATALOGUE,
  EXPLANATIONS,
  FIRST_PLAN,
  MARKED,
  OVERVIEW,
  PLAYBOOK,
  TOGETHER,
  UNMARKED,
  loopArguments,
} from '../support/drawn-views.js';
import { loadSources } from '../support/architecture-files.js';
import type { Sources } from '../support/architecture-reader.js';
import { EXAMPLE_FILE } from '../support/example-run.js';
import { readmeWordDefects } from '../support/readme-words.js';
import { rulesetWordDefects } from '../support/ruleset-words.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// What features/arch/view-links.feature asks of the documents that show the views: which ones the README embeds
// and links, at what size a link opens a view, and where the technical reference puts what is proven.

Then(
  'the README embeds the view the three repositories share, the overview, the explanations and the view of the playbook, and links to the catalogue',
  function (this: ArchitectWorld) {
    const readme = stored<string>(this, 'sourceText');
    const images = [...readme.matchAll(/!\[[^\]\n]*\]\(([^)\n]+)\)/g)].map((match) => match[1]);
    assert.deepEqual(images, [FIRST_PLAN, TOGETHER, OVERVIEW, ...EXPLANATIONS.slice(1), PLAYBOOK]);
    assert.doesNotMatch(readme, /<\s*(?:img|picture|svg|object|iframe|embed)\b|!\[[^\]\n]*\](?:[ \t]*\[|:)/i);
    assert.match(readme, /(?<!!)\[[^\]\n]+\]\(docs\/diagrams\/isolation-profiles\.svg\?raw=true\)/);
    assert.match(readme, /(?<!!)\[[^\]\n]+\]\(docs\/diagrams\/architecture\.svg\?raw=true\)/);
    assert.match(readme, /(?<!!)\[[^\]\n]+\]\(docs\/catalogue\.md\)/);
    // Each explanation is shown under its question, as a heading of the README.
    for (const path of EXPLANATIONS) {
      const question = /<desc id="d">([^<]+)<\/desc>/.exec(readFileSync(join(ROOT, path), 'utf8'))?.[1];
      assert.ok(question, `${path} has no question`);
      const heading = readme.indexOf(`\n### ${question.replace(/&apos;/g, "'")}\n`);
      assert.ok(heading >= 0, `the README holds no heading "${question}"`);
      assert.ok(readme.indexOf(`](${path})`, heading) > heading, `${path} is not under its question`);
    }
    for (const diagram of [...MARKED, ...UNMARKED, PLAYBOOK]) assert(statSync(join(ROOT, diagram)).isFile());
    execFileSync('python3', loopArguments(), { cwd: ROOT });
  },
);

// The legibility of the views a document links (journal §270). A link to a view opens GitHub's file view, which draws
// an SVG at 600 px wide at most (measured in Chrome on 17 December 2026: 602 px at viewports of 1280, 1440 and 1920);
// a link with ?raw=true opens the file itself, served as image/svg+xml, which a browser draws at the width the image
// declares. One unit of the image is then one pixel, and its smallest text must reach the floor of the README: its
// smallest text of 17 units in an image of 1400, drawn at the width of the column of the README (journal §204). §204
// took that column for 920 px. It was measured in Chrome on 17 December 2026 (journal §270): 838 px at viewports of
// 1440 and 1920, 823 px at 1280. The floor takes 838 px, the higher of the two floors: 17 × 838 / 1400 = 10.18 px.
// A view the README embeds is drawn at the column and is not held here: journal §270 and docs/technical-reference.md
// say what it lacks.
const VIEWS_DIR = 'docs/diagrams/';
const RAW = '?raw=true';
const README_FLOOR = { units: 17, image: 1400, column: 838 };
const FLOOR_PX = Number(((README_FLOOR.units * README_FLOOR.column) / README_FLOOR.image).toFixed(2));

/**
 * The documents of the tree, by path: every Markdown file git tracks. An untracked note of a checkout is no document of
 * the tree, and would make the verdict depend on the machine.
 */
function documentsOf(root: string): string[] {
  return execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path !== '')
    .sort();
}

/**
 * Whether the links of a document are held: not those of two kinds no hand edits. The journal is sealed once on main
 * (docs/engineering.md): what a section linked at its date stays as it was, and two sealed sections link the catalogue
 * without ?raw=true. The records of steps/ are written by the host, never by hand.
 */
const held = (document: string) =>
  !document.startsWith('docs/design/journal') && !document.startsWith('steps/');

/** The links of a Markdown text, never its images: inline, by reference, and in an anchor of HTML. */
function linksOf(text: string): string[] {
  return [
    ...[...text.matchAll(/(?<!!)\[[^\]\n]*\]\(([^)\s]+)[^)\n]*\)/g)].map((m) => m[1]!),
    ...[...text.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(\S+)/gm)].map((m) => m[1]!),
    ...[...text.matchAll(/<a\s[^>]*href="([^"]+)"/gi)].map((m) => m[1]!),
  ];
}

/** The view of the tree a link of a document opens, by its path, or undefined when it opens no view. */
function viewOf(document: string, link: string): string | undefined {
  const target = link.split(/[?#]/)[0]!;
  // A link with a scheme names a view by the path of the repository it ends with; another, from its document.
  const remote = /^[a-z]+:/i.test(target);
  const tail = remote ? /\/docs\/diagrams\/(.+)$/.exec(target)?.[1] : undefined;
  const local = remote
    ? tail && `${VIEWS_DIR}${tail}`
    : posix.normalize(posix.join(posix.dirname(document), target));
  return local !== undefined && local.startsWith(VIEWS_DIR) && local.endsWith('.svg') ? local : undefined;
}

/** The size its smallest text is drawn at, in pixels, when a browser draws a view at the width it declares. */
function smallestPx(svg: string): number {
  const root = /<svg [^>]*>/.exec(svg)?.[0] ?? '';
  const declared = Number(/ width="([\d.]+)"/.exec(root)?.[1]);
  const units = Number(/ viewBox="0 0 ([\d.]+) [\d.]+"/.exec(root)?.[1]);
  const smallest = Math.min(
    ...[...svg.matchAll(/<text [^>]*font-size="([\d.]+)"/g)].map((m) => Number(m[1])),
  );
  return (smallest * declared) / units;
}

/** What keeps a view a document links from opening at a size that reads at the floor, from the documents and the views. */
function legibilityDefects(
  documents: ReadonlyMap<string, string>,
  views: ReadonlyMap<string, string>,
): string[] {
  const defects: string[] = [];
  const linked = new Set<string>();
  for (const [document, text] of [...documents].filter(([d]) => held(d)))
    // A link a document gives twice is one defect.
    for (const link of new Set(linksOf(text))) {
      const view = viewOf(document, link);
      if (view === undefined) continue;
      linked.add(view);
      if (!link.endsWith(`.svg${RAW}`))
        defects.push(
          `${document} links ${link}, which opens GitHub's file view, not the view at its size with ${RAW}`,
        );
    }
  if (!linksOf(documents.get('README.md') ?? '').some((l) => viewOf('README.md', l) === CATALOGUE))
    defects.push('the README does not link the catalogue');
  for (const view of [...linked].sort()) {
    const svg = views.get(view);
    if (svg === undefined) {
      defects.push(`${view} is linked and is no view of the tree`);
      continue;
    }
    const px = smallestPx(svg);
    if (!(px >= FLOOR_PX))
      defects.push(`the smallest text of ${view} is ${px.toFixed(2)} px wide open, ${FLOOR_PX} px at least`);
  }
  return defects;
}

interface Legibility {
  documents: Map<string, string>;
  views: Map<string, string>;
}

Given('a copy of the documents of the tree and of the committed views', function (this: ArchitectWorld) {
  const documents = new Map(documentsOf(ROOT).map((d) => [d, readFileSync(join(ROOT, d), 'utf8')] as const));
  const views = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true }))
      if (entry.isDirectory()) walk(`${dir}${entry.name}/`);
      else if (entry.name.endsWith('.svg'))
        views.set(`${dir}${entry.name}`, readFileSync(join(ROOT, dir, entry.name), 'utf8'));
  };
  walk(VIEWS_DIR);
  this.state['legibility'] = { documents, views } satisfies Legibility;
});

When(
  'the copy of the view {string} is changed with {string} replaced by {string}',
  function (view: string, from: string, to: string) {
    const copy = stored<Legibility>(this, 'legibility');
    const svg = copy.views.get(view);
    assert.ok(svg !== undefined && svg.includes(from), `the view ${view} does not say ${from}`);
    copy.views.set(view, svg.replace(from, to));
  },
);

When(
  'the copy of the document {string} is changed with {string} replaced by {string}',
  function (document: string, from: string, to: string) {
    const copy = stored<Legibility>(this, 'legibility');
    const text = copy.documents.get(document);
    assert.ok(text !== undefined && text.includes(from), `the document ${document} does not say ${from}`);
    copy.documents.set(document, text.replaceAll(from, to));
  },
);

Then('the copy holds the documents that link a view, among them {string}', function (document: string) {
  const { documents } = stored<Legibility>(this, 'legibility');
  assert.ok(documents.has(document), `no document ${document}`);
  assert.ok(
    linksOf(documents.get(document)!).some((l) => viewOf(document, l) !== undefined),
    `${document} links no view`,
  );
});

Then(
  'every view a document links opens at its size, where its smallest text reads at the floor of the README, 10.18 px',
  function () {
    const { documents, views } = stored<Legibility>(this, 'legibility');
    assert.equal(FLOOR_PX, 10.18);
    assert.deepEqual(legibilityDefects(documents, views), []);
  },
);

When('the copy of the document {string} ends with {string}', function (document: string, line: string) {
  const copy = stored<Legibility>(this, 'legibility');
  const text = copy.documents.get(document);
  assert.ok(text !== undefined, `the copy holds no document ${document}`);
  copy.documents.set(document, `${text}\n${line}\n`);
});

Then('the legibility of the views finds nothing to refuse in the copy', function () {
  const { documents, views } = stored<Legibility>(this, 'legibility');
  assert.deepEqual(legibilityDefects(documents, views), []);
});

Then('the words of the README beside the pictures are those of the code', function () {
  const { documents } = stored<Legibility>(this, 'legibility');
  assert.deepEqual(readmeWordDefects(documents.get('README.md')!, loadSources(ROOT)), []);
});

interface Sample {
  readme: string;
  sources: Sources;
}

Given(
  'a tree whose picture follows Intent {int} and whose installer needs {int} GiB for the runs and {int} GiB at home',
  function (this: ArchitectWorld, pull: number, runs: number, home: number) {
    const room = (at: string) => ({ read: 'json', file: 'room.json', at, as: 'GiB' });
    const files = new Map([
      [EXAMPLE_FILE, JSON.stringify({ pull })],
      ['room.json', JSON.stringify({ runs: runs * 2 ** 30, home: home * 2 ** 30 })],
    ]);
    this.state['sample'] = {
      readme:
        `The names in the picture come from Intent ${pull}, and the reviewer reads them. Keep more than ` +
        `**${runs} GiB free** on the runtime volume and **${home} GiB free** on your home volume.\n`,
      sources: {
        ...loadSources(ROOT),
        facts: { 'room-for-runs': room('runs'), 'room-at-home': room('home') },
        readText: (path) => files.get(path),
      },
    } satisfies Sample;
  },
);

When('its README is changed with {string} replaced by {string}', function (from: string, to: string) {
  const sample = stored<Sample>(this, 'sample');
  assert.ok(sample.readme.includes(from), `the README of the sample does not say ${from}`);
  sample.readme = sample.readme.replace(from, to);
});

Then('the words of its README are accepted', function () {
  const { readme, sources } = stored<Sample>(this, 'sample');
  assert.deepEqual(readmeWordDefects(readme, sources), []);
});

Then(/^the words of its README are refused, because "(.+)"$/, function (reason: string) {
  const { readme, sources } = stored<Sample>(this, 'sample');
  assert.deepEqual(readmeWordDefects(readme, sources), [reason]);
});

const heldDocuments = (world: ArchitectWorld) =>
  new Map([...stored<Legibility>(world, 'legibility').documents].filter(([path]) => held(path)));

Then(
  'the documents say of the ruleset in force what the catalogue says of it',
  function (this: ArchitectWorld) {
    assert.deepEqual(rulesetWordDefects(heldDocuments(this), loadSources(ROOT)), []);
  },
);

When('the copy keeps the document {string} alone', function (document: string) {
  const copy = stored<Legibility>(this, 'legibility');
  const text = copy.documents.get(document);
  assert.ok(text !== undefined, `the copy holds no document ${document}`);
  copy.documents = new Map([[document, text]]);
});

/** The number of a line added at the end of a copy is not written in a scenario: it moves with the document. */
Then('the documents are refused, because {string}', function (this: ArchitectWorld, reason: string) {
  const documents = heldDocuments(this);
  const said = reason.replace(/^([^:]+):last /, (_, path: string) => {
    return `${path}:${documents.get(path)!.trimEnd().split('\n').length} `;
  });
  assert.deepEqual(rulesetWordDefects(documents, loadSources(ROOT)), [said]);
});

Then(
  'the documents are refused once the brick {string} is ready, because {string}',
  function (this: ArchitectWorld, brick: string, reason: string) {
    const sources = loadSources(ROOT);
    const file = `${brick}.json`;
    const applied = { ...Object(sources.bricks.get(file)), status: 'ready' };
    const bricks = new Map([...sources.bricks, [file, applied]]);
    assert.deepEqual(rulesetWordDefects(heldDocuments(this), { ...sources, bricks }), [reason]);
  },
);

Then('the legibility of the views is refused, because {string}', function (reason: string) {
  const { documents, views } = stored<Legibility>(this, 'legibility');
  assert.deepEqual(legibilityDefects(documents, views), [reason]);
});

Then(
  'the linked technical reference puts the SBX builder with its proof, and no row of the roadmap names it',
  function () {
    const readme = stored<string>(this, 'sourceText');
    assert.match(readme, /\(docs\/technical-reference\.md#what-is-proven-and-how-to-replay-it\)/);
    assert.match(readme, /\(docs\/technical-reference\.md#what-comes-next\)/);
    const reference = readFileSync(join(ROOT, 'docs/technical-reference.md'), 'utf8');
    const sections = reference.split(/^## /m);
    const roadmap = sections.find((section) => section.startsWith('What comes next\n'));
    const proof = sections.find((section) => section.startsWith('What is proven, and how to replay it\n'));
    assert.ok(roadmap && proof, 'expected the roadmap and proof sections');
    const labels = roadmap
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((row) => row.split('|')[1]!.trim());
    assert.ok(
      !labels.some((label) => /builder from another provider|production sbx builder/i.test(label)),
      'the implemented builder still appears on the roadmap',
    );
    const nativeProof = proof
      .split('\n')
      .filter((row) => row.startsWith('|') && row.includes('(../bench/sbx/native-builder.feature)'));
    assert.ok(nativeProof.length > 0, 'expected a proof row linking the native builder scenarios');
    for (const row of nativeProof)
      assert.ok(!row.split('|')[1]!.includes('`next`'), 'a native proof is marked next');
    assert.ok(
      nativeProof.some((row) => row.includes('Astra') && row.includes('Sol')),
      'the native proof names both models',
    );
    const open = reference.slice(reference.indexOf('**Not yet shown.**'));
    for (const text of ['real model chooses', 'Secret Service', 'monetary cost'])
      assert.ok(open.slice(0, 700).includes(text), `the open items omit: ${text}`);
  },
);
