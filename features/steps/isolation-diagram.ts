import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, posix, relative } from 'node:path';
import type { ProfileTemplate } from '@architect-os/sandbox';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  FONT,
  IMAGE_FILE,
  ITEM_MAX,
  LINE_MAX,
  PROFILES_DIR,
  TEXTS,
  TEXT_KINDS,
  escapeXml,
  fit,
  type ImageTexts,
  loadProfiles,
  profilesImage,
  room,
  writeProfilesImage,
  type TextKind,
} from '../support/isolation-rows.js';
import type { ArchitectWorld } from '../support/world.js';

// The scenarios of features/arch/isolation-diagram.feature. Two files, two guarantees: docs/diagrams/isolation-profiles.svg
// is the image that features/support/isolation-rows.ts produces from the six profile files, and the whole file must
// equal it; the sentences of docs/diagrams/architecture.svg are written by hand in the files it is generated from, and
// only a tripwire reads them. The text of the file under test
// is the one the step "the text of the committed file" stores under `sourceText`.

type ListName = 'writes' | 'closes' | 'reaches';

const REGENERATE = 'npm run diagram:isolation';

// The views of docs/diagrams/ the static reading checks, as features/scripts/architecture-loop.py takes them: the
// views that mark their bricks by position; the views that say how the loop works, which mark none, the
// explanation of one feature by the flag that names its role.
const CATALOGUE = 'docs/diagrams/architecture.svg';
const OVERVIEW = 'docs/diagrams/overview.svg';
const FEATURE = 'docs/diagrams/explain/e2e-feature.svg';
const FIRST_PLAN = 'docs/diagrams/explain/first-plan.svg';
// The explanations, in the order the README shows them: the first under its quick start.
const EXPLANATIONS = [
  FIRST_PLAN,
  FEATURE,
  'docs/diagrams/explain/credentials.svg',
  'docs/diagrams/explain/pr-to-main.svg',
  'docs/diagrams/explain/refused-pass.svg',
];
// The view of the playbook, embedded after the explanations; its static reading is features/arch/playbook-diagram.feature.
const PLAYBOOK = 'docs/diagrams/playbook.svg';
// The view the three repositories share, held equal to its files by features/arch/three-repositories-diagram.feature.
const TOGETHER = 'docs/diagrams/three-repositories.svg';
const MARKED = [OVERVIEW, CATALOGUE];
const UNMARKED = [TOGETHER, ...EXPLANATIONS];

function loopArguments(replace: Record<string, string> = {}): string[] {
  const at = (path: string) => replace[path] ?? path;
  return [
    '-B',
    'features/scripts/architecture-loop.py',
    ...MARKED.map(at),
    ...UNMARKED.flatMap((path) => ['--unmarked', at(path)]),
    '--feature',
    at(FEATURE),
  ];
}

Then(
  'the README embeds the view the three repositories share, the overview, the five explanations and the view of the playbook, and links to the catalogue',
  function (this: ArchitectWorld) {
    const readme = stored<string>(this, 'sourceText');
    const images = [...readme.matchAll(/!\[[^\]\n]*\]\(([^)\n]+)\)/g)].map((match) => match[1]);
    assert.deepEqual(images, [FIRST_PLAN, TOGETHER, OVERVIEW, ...EXPLANATIONS.slice(1), PLAYBOOK]);
    assert.doesNotMatch(readme, /<\s*(?:img|picture|svg|object|iframe|embed)\b|!\[[^\]\n]*\](?:[ \t]*\[|:)/i);
    assert.match(readme, /(?<!!)\[[^\]\n]+\]\(docs\/diagrams\/isolation-profiles\.svg\?raw=true\)/);
    assert.match(readme, /(?<!!)\[[^\]\n]+\]\(docs\/diagrams\/architecture\.svg\?raw=true\)/);
    // Each explanation is shown under its question, as a heading of the README.
    for (const path of EXPLANATIONS) {
      const question = /<desc id="d">([^<]+)<\/desc>/.exec(readFileSync(join(ROOT, path), 'utf8'))?.[1];
      assert.ok(question, `${path} has no question`);
      const heading = readme.indexOf(`\n### ${question.replace(/&apos;/g, "'")}\n`);
      assert.ok(heading >= 0, `the README holds no heading "${question}"`);
      assert.ok(readme.indexOf(`](${path})`, heading) > heading, `${path} is not under its question`);
    }
    for (const diagram of [...MARKED, ...UNMARKED, PLAYBOOK]) assert(statSync(join(ROOT, diagram)).isFile());
    assert(statSync(join(ROOT, IMAGE_FILE)).isFile());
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

Then('the legibility of the views is refused, because {string}', function (reason: string) {
  const { documents, views } = stored<Legibility>(this, 'legibility');
  assert.deepEqual(legibilityDefects(documents, views), [reason]);
});

function listOf(template: ProfileTemplate, list: ListName): string[] {
  const { filesystem, network } = template.srt;
  switch (list) {
    case 'writes':
      return filesystem.allowWrite;
    case 'closes':
      return filesystem.denyWrite;
    case 'reaches':
      return network.allowedDomains;
  }
}

function templates(world: ArchitectWorld): Record<string, ProfileTemplate> {
  return stored<Record<string, ProfileTemplate>>(world, 'profileTemplates');
}

/** The image the profiles give, or the reason it cannot be drawn. */
function produced(profiles: Record<string, ProfileTemplate>, texts?: ImageTexts): string {
  try {
    return profilesImage(profiles, texts);
  } catch (error) {
    return (error as Error).message;
  }
}

/** The reason the generated file is refused: it is not, byte for byte, what the profiles give. None when it is. */
function compareImage(svg: string, profiles: Record<string, ProfileTemplate>): string[] {
  const expected = profilesImage(profiles);
  if (svg === expected) return [];
  const a = svg.split('\n');
  const b = expected.split('\n');
  let line = 0;
  while (line < a.length && line < b.length && a[line] === b[line]) line++;
  return [
    `the file is not what the profiles give, first difference at line ${line + 1}; regenerate with: ${REGENERATE}`,
  ];
}

/** The tripwire of the image of the architecture: a template string (`${`), a network list host (port left out), any case. */
function tripwire(svg: string, profiles: Record<string, ProfileTemplate>): string[] {
  const findings: string[] = [];
  for (const template of svg.matchAll(/[^\s<>"]*\$\{[^\s<>"]*/g))
    findings.push(`a template string: ${template[0]}`);
  const lower = svg.toLowerCase();
  const hosts = new Set(
    Object.values(profiles)
      .flatMap((template) => listOf(template, 'reaches'))
      .map((host) => host.replace(/:.*$/, '')),
  );
  for (const host of hosts)
    if (lower.includes(host.toLowerCase())) findings.push(`a host of a network list: ${host}`);
  return findings;
}

Given('the six committed profile files of packages\\/sandbox', function () {
  this.state['profileTemplates'] = loadProfiles(join(ROOT, 'packages', 'sandbox', 'profiles'));
});

When(
  'the profile {string} gains {string} in its {string} list',
  function (name: string, item: string, list: ListName | 'token') {
    const template = templates(this)[name] as ProfileTemplate;
    if (list === 'token') template.env.set[item] = '${sessionToken}';
    else listOf(template, list).push(item);
  },
);

Then('the generated image is what the six profiles give', function () {
  assert.deepEqual(compareImage(stored<string>(this, 'sourceText'), templates(this)), []);
});

Then('the generated image is refused for exactly', function (table: { raw(): string[][] }) {
  assert.deepEqual(
    compareImage(stored<string>(this, 'sourceText'), templates(this)),
    table.raw().map((row) => row[0] as string),
  );
});

Then('the image of the architecture passes its tripwire', function () {
  assert.deepEqual(tripwire(stored<string>(this, 'sourceText'), templates(this)), []);
});

Then(
  'the image of the architecture is stopped by its tripwire for exactly',
  function (table: { raw(): string[][] }) {
    assert.deepEqual(
      tripwire(stored<string>(this, 'sourceText'), templates(this)),
      table.raw().map((row) => row[0] as string),
    );
  },
);

Then('the image produced a second time from the same files is the same bytes', function () {
  assert.equal(profilesImage(templates(this)), profilesImage(templates(this)));
});

Then('the image written for the profiles says {string}', function (text: string) {
  assert.ok(profilesImage(templates(this)).includes(text), `the image does not hold ${text}`);
});

Then('the image written for the profiles does not say {string}', function (text: string) {
  assert.ok(!profilesImage(templates(this)).includes(text), `the image holds ${text}`);
});

/** The text of every line of a list of an image. */
const listLines = (svg: string): string[] =>
  [...svg.matchAll(/<tspan [^>]*>([^<]*)<\/tspan>/g)].map((line) => line[1] as string);

Then('no line of a list of the image written is longer than the room of a line', function () {
  const lines = listLines(profilesImage(templates(this)));
  assert.ok(lines.length > 0);
  for (const line of lines) assert.ok(line.length <= LINE_MAX, `a line of ${line.length} characters`);
});

Then('the item is drawn on a line of its own', function () {
  const item = stored<string>(this, 'longItem');
  assert.equal(item.length, ITEM_MAX);
  assert.equal(listLines(profilesImage(templates(this))).filter((line) => line === item).length, 1);
});

Then(
  'the image is refused because an item is longer than the longest item, the one character over',
  function () {
    const refused = pathOf(ITEM_MAX + 1);
    assert.equal(refused.length, ITEM_MAX + 1);
    assert.equal(
      produced(templates(this)),
      `an item of a list is longer than the longest item (${ITEM_MAX + 1} characters, ${ITEM_MAX} at most): ${refused}`,
    );
  },
);

Then('the image is refused because the sentence of the denied reads does not fit its line', function () {
  assert.match(
    produced(templates(this)),
    /^a text of kind denied does not fit its line \(\d+ characters, 121 at most at 11 px\): builder \d+, reviewer \d+, checker \d+, worker \d+, module \d+, codebase \d+: the six lists differ; read in srt\.filesystem\.denyRead$/,
  );
});

/** A write path of `length` characters. */
const pathOf = (length: number): string => `\${tmp}/${'x'.repeat(length - 7)}`;

When('the profile {string} gains a write path as long as the longest item', function (name: string) {
  this.state['longItem'] = pathOf(ITEM_MAX);
  listOf(templates(this)[name] as ProfileTemplate, 'writes').push(pathOf(ITEM_MAX));
});

When('the profile {string} gains a write path one character over the longest item', function (name: string) {
  listOf(templates(this)[name] as ProfileTemplate, 'writes').push(pathOf(ITEM_MAX + 1));
});

When('the profile {string} gains {int} write paths', function (name: string, count: number) {
  const writes = listOf(templates(this)[name] as ProfileTemplate, 'writes');
  for (let i = 0; i < count; i++) writes.push(`\${tmp}/path-number-${i}`);
});

When('each of the six profiles gains {int} paths denied for reading', function (count: number) {
  for (const [name, template] of Object.entries(templates(this)))
    for (let i = 0; i < count; i++) template.srt.filesystem.denyRead.push(`/denied-${name}-${i}`);
});

/** A text of `length` characters. */
const text = (length: number): string => 'x'.repeat(length);

function drawn(kind: TextKind, length: number): string {
  try {
    return fit(text(length), kind);
  } catch (error) {
    return (error as Error).message;
  }
}

Then('a text of kind {word} of {int} characters is drawn whole', function (kind: TextKind, length: number) {
  assert.ok(TEXT_KINDS.includes(kind), `no such kind: ${kind}`);
  assert.equal(drawn(kind, length), text(length));
});

Then(
  'a text of kind {word} of {int} characters is refused saying {string}',
  function (kind: TextKind, length: number, said: string) {
    assert.ok(TEXT_KINDS.includes(kind), `no such kind: ${kind}`);
    assert.equal(drawn(kind, length), `${said}: ${text(length)}`);
  },
);

type ImageKind = 'title' | 'subtitle' | 'header' | 'role';

/** The constants of the image with one of the four given a text of `length` characters. */
function textsWith(kind: ImageKind, length: number): ImageTexts {
  const long = text(length);
  if (kind === 'role') return { ...TEXTS, roles: { ...TEXTS.roles, builder: long } };
  return { ...TEXTS, [kind]: long };
}

Then(
  'the image with a {word} of {int} characters is produced and holds it whole',
  function (kind: ImageKind, length: number) {
    const svg = produced(templates(this), textsWith(kind, length));
    assert.ok(svg.startsWith('<svg'), svg);
    assert.ok(svg.includes(`>${text(length)}</`), 'the text is not in the image');
  },
);

Then(
  'the image with a {word} of {int} characters is refused saying {string}',
  function (kind: ImageKind, length: number, said: string) {
    assert.equal(produced(templates(this), textsWith(kind, length)), `${said}: ${text(length)}`);
  },
);

/**
 * Everything under `dir`, by its path relative to `root`: a directory ends with "/" and is listed as such, a file with
 * what identifies a write (its size, its inode, the nanosecond of its last modification and of its last change) and its
 * content, so that a file rewritten with the same bytes is not the same entry, by its times. The time of a directory
 * is left out: the first file written in it moves it.
 */
function snapshot(root: string, dir = root): Map<string, string> {
  const entries = new Map<string, string>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const name = relative(root, path);
    if (entry.isDirectory()) {
      entries.set(`${name}/`, 'directory');
      for (const [k, v] of snapshot(root, path)) entries.set(k, v);
    } else {
      const stat = statSync(path, { bigint: true });
      entries.set(
        name,
        `file ${stat.size} ${stat.ino} ${stat.mtimeNs} ${stat.ctimeNs} ${readFileSync(path, 'utf8')}`,
      );
    }
  }
  return entries;
}

Given('a temporary copy of the repository holding the six profiles and a folder of diagrams', function () {
  const root = mkdtempSync(join(tmpdir(), 'aos-isolation-diagram-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'packages', 'sandbox'), { recursive: true });
  cpSync(join(ROOT, PROFILES_DIR), join(root, PROFILES_DIR), { recursive: true });
  mkdirSync(join(root, 'docs', 'diagrams'), { recursive: true });
  writeFileSync(join(root, 'docs', 'diagrams', 'architecture.svg'), 'another image');
  this.state['copyRoot'] = root;
  this.state['snapshots'] = [snapshot(root)];
});

When('the function of the script is run on the copy', function () {
  const root = stored<string>(this, 'copyRoot');
  this.state['wrote'] = [...((this.state['wrote'] as boolean[] | undefined) ?? []), writeProfilesImage(root)];
  (this.state['snapshots'] as Map<string, string>[]).push(snapshot(root));
});

Then('the copy listed before the runs holds exactly', function (table: { raw(): string[][] }) {
  assert.deepEqual(
    [...(stored<Map<string, string>[]>(this, 'snapshots')[0] as Map<string, string>).keys()].sort(),
    table.raw().map((row) => row[0] as string),
  );
});

Then('the first run wrote exactly one file, {string}', function (file: string) {
  const [before, first] = stored<Map<string, string>[]>(this, 'snapshots') as [
    Map<string, string>,
    Map<string, string>,
  ];
  const changed = [...first.keys()].filter((path) => before.get(path) !== first.get(path));
  assert.deepEqual(changed, [file]);
  assert.deepEqual(
    [...before.keys()].filter((path) => !first.has(path)),
    [],
  );
  assert.equal(
    readFileSync(join(stored<string>(this, 'copyRoot'), file), 'utf8'),
    profilesImage(templates(this)),
  );
});

Then('the second run changed nothing in the copy', function () {
  const [, first, second] = stored<Map<string, string>[]>(this, 'snapshots') as [
    Map<string, string>,
    Map<string, string>,
    Map<string, string>,
  ];
  assert.deepEqual([...second], [...first]);
});

Then('the runs wrote {string}', function (expected: string) {
  assert.deepEqual(stored<boolean[]>(this, 'wrote').map(String).join(', '), expected);
});

/** The text elements of an image: their attributes and what they hold. */
function textElements(svg: string): { attributes: string; inner: string }[] {
  return [...svg.matchAll(/<text( [^>]*)?>(.*?)<\/text>/g)].map((m) => ({
    attributes: m[1] ?? '',
    inner: m[2] as string,
  }));
}

/**
 * What the check of the family and of the size refuses in an image: a root family other than `FONT`, no text, a text
 * without a size or with its own family, and a tspan with its own family or size.
 */
function familyFindings(svg: string): string[] {
  const findings: string[] = [];
  const root = /^<svg [^>]*? font-family="([^"]*)"/.exec(svg);
  if (root?.[1] !== FONT) findings.push('the family of the image is not the one the measure assumes');
  const elements = textElements(svg);
  if (elements.length === 0) findings.push('no text element');
  for (const { attributes, inner } of elements) {
    if (!/ font-size="\d+(\.\d+)?"/.test(attributes)) findings.push(`no size: ${inner}`);
    if (/font-family/.test(attributes)) findings.push(`another family: ${inner}`);
  }
  for (const tspan of svg.matchAll(/<tspan( [^>]*)?>/g))
    if (/font-(family|size)/.test(tspan[1] ?? ''))
      findings.push(`a family or a size on a tspan: ${tspan[0]}`);
  return findings;
}

Then(
  'every text element of the image written carries a size and the family the measure assumes',
  function () {
    assert.match(FONT, /, monospace$/);
    assert.deepEqual(familyFindings(profilesImage(templates(this))), []);
  },
);

/** A copy of the produced markup with `attribute` added to its first tspan. */
function withTspanAttribute(svg: string, attribute: string): string {
  const marked = svg.replace('<tspan ', `<tspan ${attribute} `);
  assert.notEqual(marked, svg, 'the image has no tspan');
  return marked;
}

for (const [attribute, said] of [
  ['font-family', 'font-family="serif"'],
  ['font-size', 'font-size="30"'],
] as const)
  Then(`the produced image with a ${attribute} on one of its tspan is refused`, function () {
    const svg = profilesImage(templates(this));
    assert.deepEqual(familyFindings(svg), []);
    const findings = familyFindings(withTspanAttribute(svg, said));
    assert.equal(findings.length, 1);
    assert.match(findings[0] as string, new RegExp(`^a family or a size on a tspan: <tspan ${said} `));
  });

/** The texts of a kind in the image: those the scenario knows of by what they say. */
function textsOfKind(kind: TextKind, profiles: Record<string, ProfileTemplate>): string[] {
  switch (kind) {
    case 'title':
      return [TEXTS.title];
    case 'subtitle':
      return [TEXTS.subtitle];
    case 'header':
      return [TEXTS.header];
    case 'role':
      return Object.values(TEXTS.roles);
    case 'name':
      return ['Profile', 'denied reads', ...Object.keys(TEXTS.roles)];
    case 'label':
      return ['writes', 'closes', 'reaches', 'token in'];
    case 'line':
      return [];
    case 'denied':
      return [
        profilesImage(profiles).match(/<text [^>]*>((?:\d+ paths|builder \d+,)[^<]*)<\/text>/)?.[1] ?? '',
      ];
  }
}

Then(
  'every text of kind {word} of the image written is drawn at the size its measure says',
  function (kind: TextKind) {
    assert.ok(TEXT_KINDS.includes(kind), `no such kind: ${kind}`);
    const measured = /at (\S+) px\)/.exec(drawn(kind, room(kind) + 1))?.[1];
    assert.ok(measured, 'the measure does not say its size');
    const profiles = templates(this);
    const elements = textElements(profilesImage(profiles));
    const wanted = new Set(textsOfKind(kind, profiles).map((t) => escapeXml(t)));
    const found = elements.filter(({ inner }) =>
      kind === 'line' ? inner.startsWith('<tspan ') : wanted.has(inner),
    );
    assert.ok(found.length > 0, `no text of kind ${kind} found in the image`);
    if (kind !== 'line') assert.ok(found.length >= wanted.size, `a text of kind ${kind} is missing`);
    for (const { attributes, inner } of found)
      assert.match(attributes, new RegExp(` font-size="${measured.replace('.', '\\.')}"`), inner);
  },
);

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

Then(
  'the typography check refuses each inserted fragment with its reason',
  function (table: { hashes(): { fragment: string; reason: string }[] }) {
    const path = join(ROOT, 'docs/diagrams/architecture.svg');
    const typography = 'features/scripts/architecture_typography.py';
    execFileSync('python3', ['-B', typography, path], { cwd: ROOT });
    const original = readFileSync(path, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'architecture-typography-'));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const specimen = join(dir, 'diagram.svg');
    for (const { fragment, reason } of table.hashes()) {
      writeFileSync(specimen, original.replace('</svg>', fragment + '</svg>'));
      const run = spawnSync('python3', ['-B', typography, specimen], { cwd: ROOT, encoding: 'utf8' });
      assert.ifError(run.error);
      assert.equal(run.status, 1, fragment);
      assert.ok(run.stderr.includes(reason), `${fragment}: expected "${reason}" in ${run.stderr}`);
    }
  },
);

function refuseBrokenOverview(
  world: ArchitectWorld,
  overview: string,
  reason: string,
  mutate: (source: string) => string,
): void {
  assert.ok([...MARKED, ...UNMARKED].includes(overview), `not a view of the README: ${overview}`);
  execFileSync('python3', loopArguments(), { cwd: ROOT });
  const dir = mkdtempSync(join(tmpdir(), 'architecture-overview-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const specimen = join(dir, 'overview.svg');
  const original = readFileSync(join(ROOT, overview), 'utf8');
  const broken = mutate(original);
  assert.notEqual(broken, original);
  writeFileSync(specimen, broken);
  const run = spawnSync('python3', loopArguments({ [overview]: specimen }), { cwd: ROOT, encoding: 'utf8' });
  assert.ifError(run.error);
  assert.equal(run.status, 1, `${overview} must be refused: ${reason}`);
  assert.ok(run.stderr.includes(reason), `${overview}: expected "${reason}" in ${run.stderr}`);
}

Then(
  'the architecture diagram validator refuses the overview {string} broken with {string}, because {string}',
  function (this: ArchitectWorld, overview: string, fragment: string, reason: string) {
    refuseBrokenOverview(this, overview, reason, (original) =>
      original.replace('</svg>', fragment + '</svg>'),
    );
  },
);

Then(
  'the architecture diagram validator refuses the overview {string} broken inside its motion with {string}, because {string}',
  function (this: ArchitectWorld, overview: string, fragment: string, reason: string) {
    refuseBrokenOverview(this, overview, reason, (original) => {
      assert.equal(original.split('<g class="motion">').length, 2, `${overview} holds one group of motion`);
      return original.replace('<g class="motion">', `<g class="motion">${fragment}`);
    });
  },
);

Then(
  'the architecture diagram validator refuses the overview {string} with {string} replaced by {string}, because {string}',
  function (this: ArchitectWorld, overview: string, from: string, to: string, reason: string) {
    // A cell writes a new line as \n: the scale is one line per declaration.
    const [was, now] = [from, to].map((text) => text.replaceAll('\\n', '\n'));
    refuseBrokenOverview(this, overview, reason, (original) => {
      assert.equal(original.split(was!).length, 2, `${overview} holds "${from}" once`);
      return original.replace(was!, now!);
    });
  },
);

Then(
  'the architecture diagram validator refuses an explanation of a feature without its Spec write verification',
  function (this: ArchitectWorld) {
    refuseBrokenOverview(
      this,
      FEATURE,
      'the feature explanation must show that the host verifies each paged Spec write',
      (original) => original.replaceAll('verifies each paged Spec write', 'tracks each write'),
    );
  },
);

Then(
  'the architecture diagram validator rejects each inserted fragment',
  function (table: { raw(): string[][] }) {
    const path = join(ROOT, 'docs/diagrams/architecture.svg');
    execFileSync('python3', ['-B', 'features/scripts/architecture-loop.py', path], { cwd: ROOT });
    const original = readFileSync(path, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'architecture-diagram-'));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const specimen = join(dir, 'diagram.svg');
    for (const [fragment] of table.raw()) {
      assert.ok(fragment, 'expected an SVG fragment');
      writeFileSync(specimen, original.replace('</svg>', fragment + '</svg>'));
      const run = spawnSync('python3', ['-B', 'features/scripts/architecture-loop.py', specimen], {
        cwd: ROOT,
      });
      assert.ifError(run.error);
      assert.equal(run.status, 1, fragment);
    }
  },
);
