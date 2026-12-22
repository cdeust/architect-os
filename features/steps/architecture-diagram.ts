import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import {
  ARCHITECTURE_DIR,
  ARCHITECTURE_IMAGE,
  ArchitectureRefused,
  COMMIT_HASH,
  EXPLAIN_DIR,
  MOVING_COUNT,
  OVERVIEW_IMAGE,
  REGENERATE,
  ROADMAP_FILE,
  architectureImages,
  loadSources,
  writeArchitectureImages,
  type RoadmapRow,
  type Sources,
} from '../support/architecture-image.js';
import { CREDENTIAL_SHAPES, PACKAGE_FILE } from '../support/architecture-files.js';
import { MODEL_EVIDENCE, loadSyntheticModel } from '../support/diagram-model.js';
import { PAPER, PAPER_LOOK } from '../support/paper-kit.js';
import type { Status } from '../support/svg-kit.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/architecture-diagram.feature, overview-diagram.feature and
// explanation-diagrams.feature: each view of docs/diagrams/ is what features/support/architecture-image.ts produces
// from docs/diagrams/architecture/ and the roadmap, a broken copy of those files is refused by its name, and two
// changes to two bricks or two steps merge into what the merged files give. Every scenario that breaks or changes a
// copy starts from the synthetic model of features/fixtures/diagram-model/ (features/support/diagram-model.ts,
// journal §227), whose views are what the generators give from it: no scenario names a brick, a gap or a count of
// architect-os, so none goes red when one of them changes on main.

type Json = Record<string, unknown>;

interface Copy {
  frame: Json;
  bricks: Map<string, unknown>;
  overview: Json;
  explanations: Map<string, unknown>;
  roadmap: RoadmapRow[];
  kindOf: Sources['kindOf'];
  readText: Sources['readText'];
  listFiles: Sources['listFiles'];
  /** The committed views, by path, or the text a scenario put in place of one. */
  svgs: Map<string, string>;
  /** overview.json as its files hold it, before any scenario changed the copy. */
  committedOverview: Json;
}

function copyOf(sources: Sources | Copy, svgs: Map<string, string>): Copy {
  const committedOverview = 'committedOverview' in sources ? sources.committedOverview : sources.overview;
  return {
    frame: structuredClone(sources.frame) as Json,
    bricks: new Map([...sources.bricks].map(([name, value]) => [name, structuredClone(value)])),
    overview: structuredClone(sources.overview) as Json,
    explanations: new Map([...sources.explanations].map(([name, value]) => [name, structuredClone(value)])),
    roadmap: sources.roadmap.map((row) => ({ ...row })),
    kindOf: sources.kindOf,
    readText: sources.readText,
    listFiles: sources.listFiles,
    svgs: new Map(svgs),
    committedOverview: structuredClone(committedOverview) as Json,
  };
}

const copy = (world: ArchitectWorld) => stored<Copy>(world, 'architectureCopy');

function brick(c: Copy, id: string): Json {
  const value = c.bricks.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no brick ${id}`);
  return value as Json;
}

function explanation(c: Copy, id: string): Json {
  const value = c.explanations.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no explanation ${id}`);
  return value as Json;
}

function card(c: Copy, e: string, id: string): Json {
  const found = (explanation(c, e)['cards'] as Json[]).find((s) => s['id'] === id);
  assert.ok(found, `no card ${id} in ${e}`);
  return found;
}

/** The part of a card of an explanation, by its place in the card. */
const part = (c: Copy, e: string, id: string, at = 0) => (card(c, e, id)['parts'] as Json[])[at]!;
const rowsOf = (p: Json) => p['rows'] as Json[];
const nodesOf = (p: Json) => p['nodes'] as Json[];

/** The copy, whose file `path` reads as `change` makes it. */
function rewrite(c: Copy, path: string, change: (text: string) => string): void {
  const read = c.readText;
  c.readText = (p) => (p === path ? change(read(p) ?? '') : read(p));
}
const FX_CHECKER = 'packages/sandbox/profiles/fx-checker.json';
const FX_RULESET = 'ci/fx-ruleset.json';
const profileOf = (domains: string[], key?: string) =>
  JSON.stringify({
    srt: { network: { allowedDomains: domains } },
    ...(key === undefined ? {} : { env: { set: { ANTHROPIC_API_KEY: key } } }),
  });

function station(c: Copy, i: number): Json {
  return (c.overview['stations'] as Json[])[i]!;
}

/** The views the copy gives, or the reasons they are refused. */
function generate(c: Copy): { svgs: Map<string, string> } | { reasons: string[] } {
  try {
    return { svgs: architectureImages(c) };
  } catch (error) {
    if (error instanceof ArchitectureRefused) return { reasons: error.reasons };
    throw error;
  }
}

function views(c: Copy): Map<string, string> {
  const made = generate(c);
  assert.ok('svgs' in made, `the views are refused:\n${'reasons' in made ? made.reasons.join('\n') : ''}`);
  return made.svgs;
}

function committedViews(): Map<string, string> {
  const svgs = new Map<string, string>();
  for (const path of [
    join('docs', 'diagrams', 'architecture.svg'),
    OVERVIEW_IMAGE,
    ...readdirSync(join(ROOT, EXPLAIN_DIR)).map((name) => join(EXPLAIN_DIR, name)),
  ])
    svgs.set(path, readFileSync(join(ROOT, path), 'utf8'));
  return svgs;
}

const STALE = `the file is not what ${ARCHITECTURE_DIR}/ gives; regenerate with: ${REGENERATE}`;

Given('the files of the views of the architecture, as committed', function () {
  this.state['architectureCopy'] = copyOf(loadSources(ROOT), committedViews());
});

// The synthetic model: its views are those the generators give from its files, as a committed view is.
Given('the files of the synthetic model of the views', function () {
  const { sources } = loadSyntheticModel(ROOT);
  this.state['architectureCopy'] = copyOf(sources, architectureImages(sources));
});

Then('the view {string} they give is the committed one', function (path: string) {
  const c = copy(this);
  assert.ok(c.svgs.has(path), `no committed view ${path}`);
  assert.equal(views(c).get(path), c.svgs.get(path), STALE);
});

When(
  'the committed view {string} has {string} replaced by {string}',
  function (path: string, from: string, to: string) {
    const c = copy(this);
    const svg = c.svgs.get(path);
    assert.ok(svg !== undefined && svg.includes(from), `the view ${path} does not say "${from}"`);
    c.svgs.set(path, svg.replace(from, to));
  },
);

When('the brick {string} says {string}', function (id: string, sentence: string) {
  brick(copy(this), id)['text'] = sentence;
});

Then('the committed view {string} is refused, because {string}', function (path: string, reason: string) {
  const c = copy(this);
  assert.notEqual(views(c).get(path), c.svgs.get(path));
  assert.equal(reason, STALE);
});

/** The text of an element of an image, as a reader reads it: the five escapes of XML undone. */
const unescaped = (text: string) =>
  text
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

/** The texts of a role in a piece of an image, in their order: their words and their ink. */
function textsIn(svg: string, role: string): { words: string; ink: string }[] {
  return [
    ...svg.matchAll(new RegExp(`<text [^>]*data-type-role="${role}"[^>]*fill="([^"]+)">([^<]*)</text>`, 'g')),
  ].map((m) => ({ words: unescaped(m[2]!), ink: m[1]! }));
}

function catalogueOf(world: ArchitectWorld): string {
  return views(copy(world)).get(ARCHITECTURE_IMAGE)!;
}

// The chapters are read from the catalogue the files give, never from frame.json: a chapter the generator dropped or
// renamed is seen. Each chapter is its number in its ring, then its name, both in the role of a section title; the
// kind of a card is not drawn (the ring of the ledger alone has the accent ink) and is read from frame.json.
Then('the cards of the catalogue are, in order', function (table: { hashes(): Record<string, string>[] }) {
  const titles = textsIn(catalogueOf(this), 'section-title').map((t) => t.words);
  const kinds = (copy(this).frame['anchors'] as Json[]).map((a) => String(a['kind']));
  const cards = kinds.map((kind, i) => ({
    number: titles[2 * i] ?? '',
    name: titles[2 * i + 1] ?? '',
    kind,
  }));
  assert.equal(titles.length, 2 * kinds.length, titles.join(' | '));
  assert.deepEqual(cards, table.hashes());
});

/** A text as the image draws it: its role, its words, its ink, and the point it stands on. */
interface DrawnText {
  role: string;
  words: string;
  ink: string;
  x: number;
  y: number;
}

function drawnTexts(svg: string): DrawnText[] {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map((m) => {
    const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(m[1]!)?.[1] ?? '';
    return {
      role: attribute('data-type-role'),
      words: unescaped(m[2]!),
      ink: attribute('fill'),
      x: Number(attribute('x')),
      y: Number(attribute('y')),
    };
  });
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The box of a path of straight and quadratic pieces: the least and the greatest of its points, control points included. */
function boxOf(d: string): Box {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [, command, args] of d.matchAll(/([MLHVQZ])([^MLHVQZ]*)/g)) {
    const numbers =
      args!.trim() === ''
        ? []
        : args!
            .trim()
            .split(/[\s,]+/)
            .map(Number);
    if (command === 'H') xs.push(...numbers);
    else if (command === 'V') ys.push(...numbers);
    else numbers.forEach((n, i) => (i % 2 === 0 ? xs : ys).push(n));
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * The sheets of a piece of an image, in their order: each path drawn with a hairline or a dashed outline (a shadow has
 * none), its box, its fill and its dash, and the texts that stand inside its box, in the order a reader reads them.
 */
interface DrawnSheet {
  box: Box;
  fill: string;
  dash: string;
  texts: DrawnText[];
}

function drawnSheets(piece: string): { sheets: DrawnSheet[]; outside: DrawnText[] } {
  const sheets: DrawnSheet[] = [
    ...piece.matchAll(
      /<path d="([^"]+)" fill="([^"]+)" stroke="[^"]+"(?: stroke-width="[^"]+")?(?: stroke-dasharray="([^"]+)")?\/>/g,
    ),
  ].map((m) => ({ box: boxOf(m[1]!), fill: m[2]!, dash: m[3] ?? '', texts: [] }));
  const outside: DrawnText[] = [];
  for (const t of drawnTexts(piece)) {
    const home = sheets.find(
      ({ box }) => t.x >= box.x && t.x <= box.x + box.w && t.y >= box.y && t.y <= box.y + box.h,
    );
    (home ? home.texts : outside).push(t);
  }
  for (const s of sheets) s.texts.sort((a, b) => a.y - b.y || a.x - b.x);
  return { sheets, outside };
}

/** The group of a brick in the catalogue, and how many groups bear its id. */
function brickGroup(svg: string, id: string): { groups: number; group: string } {
  return {
    groups: svg.split(`<g id="brick-${id}" `).length - 1,
    group: new RegExp(`<g id="brick-${id}" [^>]*>[\\s\\S]*?</g>`).exec(svg)?.[0] ?? '',
  };
}

/** The lines of one role that follow each other in a sheet, as one text: the lines of a title, or of a text. */
function runOf(texts: readonly DrawnText[], role: string): string {
  const start = texts.findIndex((t) => t.role === role);
  if (start < 0) return '';
  const end = texts.findIndex((t, i) => i > start && t.role !== role);
  return texts
    .slice(start, end < 0 ? undefined : end)
    .map((t) => t.words)
    .join(' ');
}

/** What the catalogue draws for one brick: its group, the sheet of its place, the word of its mark, its title. */
interface DrawnBrick {
  groups: number;
  status: string;
  sheet: { fill: string; dash: string };
  word: { words: string; ink: string } | undefined;
  title: string;
}

function drawnBrick(svg: string, id: string): DrawnBrick {
  const { groups, group } = brickGroup(svg, id);
  const status = /data-status="([^"]+)"/.exec(group)?.[1] ?? '';
  // The sheet of its place is the first sheet of its group; the second, if any, is its entry in the ledger.
  const sheet = drawnSheets(group).sheets[0];
  const word = sheet?.texts.find((t) => t.role === 'badge');
  return {
    groups,
    status,
    sheet: { fill: sheet?.fill ?? '', dash: sheet?.dash ?? '' },
    word: word && { words: word.words, ink: word.ink },
    title: runOf(sheet?.texts ?? [], 'brick-name'),
  };
}

/** The look of each mark, said in the feature in literal colours: never read from the kit the generator draws with. */
type Looks = Map<string, { mark: string; sheet: string; dash: string; ink: string }>;

function looksOf(table: { hashes(): Record<string, string>[] }): Looks {
  return new Map(
    table
      .hashes()
      .map((row) => [
        row['status']!,
        { mark: row['mark']!, sheet: row['sheet']!, dash: row['dash']!, ink: row['ink']! },
      ]),
  );
}

Then(
  'the catalogue the copy gives draws one sheet for every brick file, in the look of its status',
  function (table: { hashes(): Record<string, string>[] }) {
    const svg = catalogueOf(this);
    const looks = looksOf(table);
    const all = brickFiles(copy(this));
    assert.ok(all.some(([, b]) => b['status'] === 'ready'));
    assert.equal(svg.split('<g id="brick-').length - 1, all.length, 'one group per brick file');
    for (const [id, b] of all) {
      const status = b['status'] as string;
      const look = looks.get(status);
      assert.ok(look, `no look for ${status}`);
      assert.deepEqual(
        drawnBrick(svg, id),
        {
          groups: 1,
          status: look.mark,
          sheet: { fill: look.sheet, dash: look.dash },
          word: { words: wordOf(b), ink: look.ink },
          title: String(b['title']),
        },
        id,
      );
    }
  },
);

Then('the copy holds a brick of each status of the table above', function () {
  const statuses = new Set([...copy(this).bricks.values()].map((b) => (b as Json)['status']));
  assert.deepEqual([...statuses].sort(), ['gap', 'n/a', 'next', 'ready']);
});

/** The brick files of the copy, by id. */
const brickFiles = (c: Copy) =>
  [...c.bricks].map(([name, value]) => [name.replace(/\.json$/, ''), value as Json] as const);

/** The word of the mark, computed here from the brick file: its status, or gap and its ids. */
const wordOf = (b: Json) =>
  b['status'] === 'gap' ? `gap ${(b['gap'] as string[]).join(' ')}` : String(b['status']);

// The whole of each brick, read from the image the copy gives and set against its file, never against the generator
// (journal §270): where each of its sheets stands, and every text drawn on it, in the order a reader reads them. The
// chapter of a sheet is the band between two rules of the image that holds it, named by the number and the name drawn
// in it, which must be those frame.json gives its anchor. Its slot is read from the grid the feature states in literal
// numbers: the column from the left edge, the row from the foot of the band, where the last row of every chapter ends.

/** The grid of the places of a chapter, said in the feature in literal numbers; and the wash of a sheet of the ledger. */
interface Grid {
  columns: number;
  left: number;
  width: number;
  height: number;
  gap: number;
  below: number;
  ledger: string;
}

function gridOf(table: { rowsHash(): Record<string, string> }): Grid {
  const row = table.rowsHash();
  const number = (key: string) => {
    const n = Number(row[key]);
    assert.ok(Number.isInteger(n) && n >= 0, `the grid says no number for "${key}"`);
    return n;
  };
  return {
    columns: number('columns'),
    left: number('left edge of the first column'),
    width: number('width of a sheet'),
    height: number('height of a sheet'),
    gap: number('gap between two sheets'),
    below: number('from the last row to the rule under the chapter'),
    ledger: row['wash of a sheet of the ledger'] ?? '',
  };
}

/** The bands of the catalogue between two rules, top to bottom, each with the section titles drawn inside it. */
function chaptersOf(svg: string): { said: string; top: number; bottom: number }[] {
  const rules = [...svg.matchAll(/<line x1="[\d.]+" y1="([\d.]+)" x2="[\d.]+" y2="\1"/g)]
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
  const titles = drawnTexts(svg).filter((t) => t.role === 'section-title');
  return rules.slice(0, -1).map((top, i) => {
    const bottom = rules[i + 1]!;
    const said = titles
      .filter((t) => t.y > top && t.y < bottom)
      .map((t) => t.words)
      .join(' ');
    return { said, top, bottom };
  });
}

/** The chapter of an anchor of frame.json, as its band says it: its number, then its name. */
const chapterOf = (anchor: Json | undefined) =>
  anchor ? `${String(anchor['number'])} ${String(anchor['name'])}` : 'no anchor';

/** Where a sheet stands, as a reader finds it: the chapter whose band holds it, its column and its row there. */
function placeOf(box: Box, chapters: ReturnType<typeof chaptersOf>, anchors: Json[], grid: Grid): string {
  const chapter = chapters.find((c) => box.y >= c.top && box.y + box.h <= c.bottom);
  if (!chapter) return `outside every chapter, at ${box.x}, ${box.y}`;
  const rows = Number(anchors.find((a) => chapterOf(a) === chapter.said)?.['rows']);
  const column = (box.x - grid.left) / (grid.width + grid.gap);
  const row = rows - 1 - (chapter.bottom - grid.below - (box.y + box.h)) / (grid.height + grid.gap);
  return `${chapter.said}, column ${column}, row ${row}`;
}

/** The place of a slot of an anchor, from the files: its chapter, its column and its row. */
const slotSaid = (anchor: Json | undefined, slot: number, grid: Grid) =>
  `${chapterOf(anchor)}, column ${slot % grid.columns}, row ${Math.floor(slot / grid.columns)}`;

/** The texts of a sheet in the order a reader reads them, a title or a text of several lines read as one. */
function readingOf(texts: readonly DrawnText[]): string[] {
  const out: string[] = [];
  texts.forEach((t, i) => {
    const joined = (t.role === 'brick-name' || t.role === 'brick-text') && texts[i - 1]?.role === t.role;
    if (joined) out[out.length - 1] += ` ${t.words}`;
    else out.push(`${t.role}: ${t.words}`);
  });
  return out;
}

/** A sentence as the lines of a sheet give it back: its words, one space between two. */
const wordsOf = (sentence: string) =>
  sentence
    .split(/\s+/)
    .filter((w) => w !== '')
    .join(' ');

/** The words of a practice as a sheet says them, from the file: its name and its pages, or none and its reason. */
const practiceSaid = (p: Json) =>
  p['name'] === 'none' ? `none, ${String(p['reason'])}` : `${String(p['name'])}, ${String(p['pages'])}`;

/** The badge of a brick that holds more than the practice it cites. */
const BEYOND_BADGE = '▲ beyond';

interface WholeBrick {
  groups: number;
  label: string;
  title: string;
  desc: string;
  sheets: { place: string; size: string; fill?: string; texts: string[] }[];
  outside: string[];
}

function drawnWhole(
  svg: string,
  id: string,
  chapters: ReturnType<typeof chaptersOf>,
  anchors: Json[],
  grid: Grid,
): WholeBrick {
  const { groups, group } = brickGroup(svg, id);
  const { sheets, outside } = drawnSheets(group);
  return {
    groups,
    label: unescaped(/ aria-label="([^"]*)"/.exec(group)?.[1] ?? ''),
    title: unescaped(/<title>([^<]*)<\/title>/.exec(group)?.[1] ?? ''),
    desc: unescaped(/<desc>([^<]*)<\/desc>/.exec(group)?.[1] ?? ''),
    // The fill of the sheet of its place is the look of its status, read by the rule of the looks; a sheet of the ledger
    // has one wash whatever the status.
    sheets: sheets.map((s, i) => ({
      place: placeOf(s.box, chapters, anchors, grid),
      size: `${s.box.w} × ${s.box.h}`,
      ...(i === 0 ? {} : { fill: s.fill }),
      texts: readingOf(s.texts),
    })),
    outside: outside.map((t) => `${t.role}: ${t.words}`),
  };
}

function fileWhole(b: Json, anchors: Json[], grid: Grid): WholeBrick {
  const word = wordOf(b);
  const title = String(b['title']);
  const components = (b['components'] as string[] | undefined) ?? [];
  const beyond = b['beyond'] as Json | undefined;
  const sentence =
    b['status'] === 'n/a' ? `${String(b['text'])} Not applicable: ${String(b['reason'])}` : String(b['text']);
  const size = `${grid.width} × ${grid.height}`;
  const place = {
    place: slotSaid(
      anchors.find((a) => a['id'] === b['anchor']),
      Number(b['slot']),
      grid,
    ),
    size,
    texts: [
      `badge: ${word}`,
      ...(beyond ? [`badge: ${BEYOND_BADGE}`] : []),
      ...(components.length > 0 ? [`label: ${components.join(' ')}`] : []),
      `brick-name: ${wordsOf(title)}`,
      `brick-text: ${wordsOf(sentence)}`,
      `label: Playbook: ${practiceSaid(b['practice'] as Json)}`,
    ],
  };
  const ledger = beyond && {
    place: slotSaid(
      anchors.find((a) => a['kind'] === 'ledger'),
      Number(beyond['slot']),
      grid,
    ),
    size,
    fill: grid.ledger,
    texts: [
      `badge: ${BEYOND_BADGE}`,
      `brick-name: ${wordsOf(title)}`,
      `brick-text: ${wordsOf(`architect-os: ${String(beyond['ours'])}.`)}`,
      `label: Playbook: ${practiceSaid(beyond['playbook'] as Json)}`,
    ],
  };
  return {
    groups: 1,
    label: `${title} · ${word}`,
    title: `${title} · ${word}`,
    desc: sentence,
    sheets: ledger ? [place, ledger] : [place],
    outside: [],
  };
}

Then(
  'the catalogue the copy gives draws each brick file whole, at its slot in the chapter of its card',
  function (table: { rowsHash(): Record<string, string> }) {
    const svg = catalogueOf(this);
    const c = copy(this);
    const grid = gridOf(table);
    const anchors = c.frame['anchors'] as Json[];
    const chapters = chaptersOf(svg);
    assert.deepEqual(
      chapters.map((ch) => ch.said),
      anchors.map(chapterOf),
      'one band between two rules for each card of frame.json, in its order',
    );
    for (const [id, b] of brickFiles(c))
      assert.deepEqual(drawnWhole(svg, id, chapters, anchors, grid), fileWhole(b, anchors, grid), id);
  },
);

// The scenarios that read the whole of each brick would hold nothing of what the copy lacks: the copy must hold a brick
// with components, one with an entry in the ledger, one n/a, and a text the catalogue draws on two lines at least.
Then(
  'the copy holds a brick with components, one beyond the playbook, one n\\/a and a text drawn on two lines',
  function () {
    const c = copy(this);
    const all = brickFiles(c);
    const svg = catalogueOf(this);
    assert.ok(
      all.some(([, b]) => ((b['components'] as string[] | undefined) ?? []).length > 0),
      'components',
    );
    assert.ok(
      all.some(([, b]) => b['beyond'] !== undefined),
      'beyond',
    );
    assert.ok(
      all.some(([, b]) => b['status'] === 'n/a'),
      'n/a',
    );
    const lines = (id: string) =>
      (drawnSheets(brickGroup(svg, id).group).sheets[0]?.texts ?? []).filter((t) => t.role === 'brick-text')
        .length;
    assert.ok(
      all.some(([id]) => lines(id) >= 2),
      'a text on two lines',
    );
  },
);

Then('the catalogue the copy gives lays its sheets on the desk {string}', function (desk: string) {
  assert.match(
    catalogueOf(this),
    new RegExp(`<rect x="0" y="0" width="\\d+" height="\\d+" fill="${desk}"/>`),
  );
});

// Contrast. The relative luminance and the ratio are those of WCAG 2.2 (https://www.w3.org/TR/WCAG22/#dfn-relative-
// luminance, #dfn-contrast-ratio); 4.5:1 is what its criterion 1.4.3, Contrast (Minimum), asks of text at level AA.

/** The grounds of the paper look: the fills of paper-kit.ts on which a text is laid (the desk, the sheets, the washes). */
const GROUNDS = [
  'desk',
  'sheet',
  'chip',
  'accentWash',
  'operatorWash',
  'isolatedWash',
  'isolatedSheet',
  'githubWash',
  'githubSheet',
  'providerWash',
  'repositoryWash',
  'ground',
  'groundDeep',
  'readyWash',
  'gapWash',
  'naWash',
] as const satisfies readonly (keyof typeof PAPER)[];

const AA = 4.5;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/**
 * The texts of a paper view that do not read at 4.5:1: each ink of a text, a colour of the kit, against each ground of
 * the kit the view lays. A ground the view does not lay is not read, nor a text laid on a mark (a square, a dot).
 */
function contrastDefects(svg: string): string[] {
  const nameOf = new Map<string, string>();
  for (const [name, hex] of Object.entries(PAPER)) if (!nameOf.has(hex)) nameOf.set(hex, name);
  const grounds: readonly string[] = GROUNDS.map((name) => PAPER[name]);
  const laid = [
    ...new Set(
      [...svg.matchAll(/<(?:rect|path|circle|ellipse|polygon) [^>]*fill="([^"]+)"/g)]
        .map((m) => m[1]!)
        .filter((fill) => grounds.includes(fill)),
    ),
  ];
  const texts = [...svg.matchAll(/<text( [^>]*)>/g)].map((m) => /fill="([^"]+)"/.exec(m[1]!)?.[1]);
  const defects: string[] = [];
  if (texts.includes(undefined)) defects.push('a text has no fill of its own');
  for (const ink of new Set(texts.filter((t) => t !== undefined))) {
    const name = nameOf.get(ink);
    if (name === undefined) {
      defects.push(`a text in ${ink}, a colour the kit does not hold`);
      continue;
    }
    for (const ground of laid) {
      const ratio = contrast(ink, ground);
      if (ratio < AA)
        defects.push(
          `a text in ${name} reads at ${ratio.toFixed(2)}:1 on ${nameOf.get(ground)}, ${AA}:1 at least`,
        );
    }
  }
  return defects;
}

Then(
  'every text of the committed file {string} reads at 4.5:1 on each ground it lays',
  function (path: string) {
    assert.deepEqual(contrastDefects(readFileSync(join(ROOT, path), 'utf8')), []);
  },
);

// The lockup of a paper view: its first text, the kicker; its title; then the first path that is one straight rule, and
// the first circle after it. Read from the committed file, whatever generator or hand drew it.
Then(
  'the lockup of the committed file {string} starts at {int}, its accent rule {int} long and its dot {int} past its end',
  function (path: string, left: number, length: number, past: number) {
    const svg = readFileSync(join(ROOT, path), 'utf8');
    const texts = drawnTexts(svg);
    const title = texts.find((t) => t.role === 'diagram-title');
    const after = svg.slice(svg.indexOf('data-type-role="diagram-title"'));
    const rule = /<path d="M([\d.]+) ([\d.]+)H([\d.]+)" fill="none"/.exec(after);
    const dot = /<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(after.slice(rule?.index ?? 0));
    assert.deepEqual(
      {
        kicker: { role: texts[0]?.role, x: texts[0]?.x },
        title: title?.x,
        rule: rule && { from: Number(rule[1]), length: Number(rule[3]) - Number(rule[1]) },
        dot: rule &&
          dot && { past: Number(dot[1]) - Number(rule[3]), on: Number(dot[2]) === Number(rule[2]) },
      },
      {
        kicker: { role: 'label', x: left },
        title: left,
        rule: { from: left, length },
        dot: { past, on: true },
      },
    );
  },
);

Then(
  'every text of the view {string} the copy gives reads at 4.5:1 on each ground it lays',
  function (path: string) {
    const svg = views(copy(this)).get(path);
    assert.ok(svg, `the copy gives no view ${path}`);
    assert.deepEqual(contrastDefects(svg), []);
  },
);

Then(
  'the contrast of the committed view {string} of the copy is refused, including {string}',
  function (path: string, reason: string) {
    const svg = copy(this).svgs.get(path);
    assert.ok(svg, `no committed view ${path}`);
    const defects = contrastDefects(svg);
    assert.ok(defects.includes(reason), defects.join('\n'));
  },
);

Then(
  'no text of the committed view {string} names a commit or a count of scenarios, mutants, tests, commits or files',
  function (path: string) {
    const svg = copy(this).svgs.get(path);
    assert.ok(svg, `no committed view ${path}`);
    const texts = [...svg.matchAll(/>([^<>]+)</g)].map((m) => m[1]!);
    assert.ok(texts.length > 0);
    assert.deepEqual(
      texts.filter((t) => COMMIT_HASH.test(t) || MOVING_COUNT.test(t)),
      [],
    );
  },
);

// The script on a copy of what it reads: the files of the views, the roadmap, every path a brick or a step names,
// and every file of the tree the literal checks read, recorded while the views are made from the tree.

function snapshot(root: string, dir = root): Map<string, string> {
  const entries = new Map<string, string>();
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const key = relative(root, path);
    const stat = statSync(path, { bigint: true });
    if (stat.isDirectory()) {
      entries.set(`${key}/`, `directory ${stat.ino} ${stat.mtimeNs}`);
      for (const [k, v] of snapshot(root, path)) entries.set(k, v);
    } else
      entries.set(
        key,
        `file ${stat.size} ${stat.ino} ${stat.mtimeNs} ${stat.ctimeNs} ${readFileSync(path, 'utf8')}`,
      );
  }
  return entries;
}

Given('a temporary copy of the files of the views of the architecture', function () {
  const root = mkdtempSync(join(tmpdir(), 'aos-architecture-diagram-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(ROOT, ARCHITECTURE_DIR), join(root, ARCHITECTURE_DIR), { recursive: true });
  mkdirSync(join(root, dirname(ROADMAP_FILE)), { recursive: true });
  copyFileSync(join(ROOT, ROADMAP_FILE), join(root, ROADMAP_FILE));
  const sources = loadSources(ROOT);
  const placeholder = (path: string) => {
    const clean = path.replace(/\/$/, '');
    if (lstatSync(join(ROOT, clean)).isDirectory()) mkdirSync(join(root, clean), { recursive: true });
    else {
      mkdirSync(join(root, dirname(clean)), { recursive: true });
      writeFileSync(join(root, clean), '');
    }
  };
  for (const value of sources.bricks.values()) {
    const b = value as { paths?: string[]; evidence?: string[]; components?: string[] };
    for (const path of [...(b.paths ?? []), ...(b.evidence ?? []), ...(b.components ?? [])])
      placeholder(path);
  }
  for (const value of sources.explanations.values())
    for (const s of (value as { cards: { paths: string[] }[] }).cards)
      for (const path of s.paths) placeholder(path);
  for (const a of (sources.frame as { anchors: { owners: string[] }[] }).anchors)
    for (const path of a.owners) placeholder(path);
  const read = new Set<string>();
  architectureImages({
    ...sources,
    readText: (path) => {
      read.add(path);
      return sources.readText(path);
    },
  });
  for (const path of read)
    if (sources.kindOf(path) === 'file') {
      mkdirSync(join(root, dirname(path)), { recursive: true });
      copyFileSync(join(ROOT, path), join(root, path));
    }
  this.state['scriptRoot'] = root;
  this.state['scriptSnapshots'] = [snapshot(root)];
});

When('the function of the architecture script is run on that copy, twice', function () {
  const root = stored<string>(this, 'scriptRoot');
  const snapshots = stored<Map<string, string>[]>(this, 'scriptSnapshots');
  const wrote: string[][] = [];
  for (let run = 0; run < 2; run += 1) {
    wrote.push(writeArchitectureImages(root));
    snapshots.push(snapshot(root));
  }
  this.state['scriptWrote'] = wrote;
});

Then(
  'the first run wrote exactly these views, and created their folder',
  function (table: { raw(): string[][] }) {
    const expected = table.raw().map(([path]) => path!);
    const [first] = stored<string[][]>(this, 'scriptWrote');
    assert.deepEqual([...first!].sort(), [...expected].sort());
    const [before, after] = stored<Map<string, string>[]>(this, 'scriptSnapshots');
    const changed = [...new Set([...before!.keys(), ...after!.keys()])].filter(
      (key) => before!.get(key) !== after!.get(key),
    );
    // The folder that receives a new file changes its own times; nothing else may change.
    assert.deepEqual(changed.sort(), [...expected, 'docs/diagrams/', 'docs/diagrams/explain/'].sort());
  },
);

Then('the second run wrote nothing and changed nothing', function () {
  const [, second] = stored<string[][]>(this, 'scriptWrote');
  assert.deepEqual(second, []);
  const [, first, again] = stored<Map<string, string>[]>(this, 'scriptSnapshots');
  assert.deepEqual([...again!], [...first!]);
});

// Marks of the overview.

When('the brick {string} is marked gap {string} in the copy', function (id: string, gap: string) {
  const b = brick(copy(this), id);
  b['status'] = 'gap';
  b['gap'] = [gap];
  delete b['evidence'];
  delete b['beyond'];
});

When('the brick {string} is marked ready in the copy', function (id: string) {
  markReady(copy(this), id);
});

When('the brick {string} is marked n\\/a in the copy', function (id: string) {
  const c = copy(this);
  const b = brick(c, id);
  dropRows(c, b, id);
  b['status'] = 'n/a';
  b['reason'] = 'out of scope';
  delete b['evidence'];
  delete b['gap'];
  delete b['roadmap'];
  // beyond belongs to a ready brick: a brick turned n/a, as one turned into a gap, says it no more.
  delete b['beyond'];
});

/** A brick turned ready, as a pull request that builds it does: the roadmap row it alone named goes too. */
function markReady(c: Copy, id: string): void {
  const b = brick(c, id);
  dropRows(c, b, id);
  b['status'] = 'ready';
  b['evidence'] = [MODEL_EVIDENCE];
  delete b['gap'];
  delete b['roadmap'];
  delete b['reason'];
}

/** The roadmap rows that the brick alone named leave with its mark. */
function dropRows(c: Copy, b: Json, id: string): void {
  const others = [...c.bricks].filter(([name]) => name !== `${id}.json`).map(([, v]) => v as Json);
  const held = (key: 'gap' | 'roadmap', value: string) =>
    others.some((o) => Array.isArray(o[key]) && (o[key] as string[]).includes(value));
  c.roadmap = c.roadmap.filter((row) =>
    row.mark === 'gap'
      ? !((b['gap'] as string[] | undefined) ?? []).includes(row.id) || held('gap', row.id)
      : !((b['roadmap'] as string[] | undefined) ?? []).includes(row.label) || held('roadmap', row.label),
  );
}

When('the brick {string} takes the slot {int} in the copy', function (id: string, slot: number) {
  const c = copy(this);
  const b = brick(c, id);
  // The brick that held that slot, if any, takes the slot this one leaves.
  for (const other of c.bricks.values()) {
    const o = other as Json;
    if (o !== b && o['anchor'] === b['anchor'] && o['slot'] === slot) o['slot'] = b['slot'];
  }
  b['slot'] = slot;
});

/** The sheet of the station `i` in the layout of the copy of overview.json. */
function layoutCard(c: Copy, i: number): Json {
  return ((c.overview['layout'] as Json)['cards'] as Json[])[i]!;
}

function overviewOf(world: ArchitectWorld): string {
  return views(copy(world)).get(OVERVIEW_IMAGE)!;
}

When(
  'the node of the station {int} is laid at {int}, {int} in the copy',
  function (i: number, x: number, y: number) {
    ((copy(this).overview['layout'] as Json)['nodes'] as unknown[])[i] = [x, y];
  },
);

// The static reading of features/scripts/architecture-loop.py on the overview the copy gives, as it reads a generated view.
Then('the overview the copy gives passes the static reading of a generated view', function () {
  const dir = mkdtempSync(join(tmpdir(), 'aos-overview-reading-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const image = join(dir, 'overview.svg');
  writeFileSync(image, overviewOf(this));
  const run = spawnSync('python3', ['-B', 'features/scripts/architecture-loop.py', image], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
});

Then('the overview the copy gives marks the brick {string} {string}', function (id: string, label: string) {
  const group = new RegExp(`<g id="mark-${id}"[^>]*>[\\s\\S]*?</g>`).exec(overviewOf(this));
  assert.ok(group, `no mark of ${id}`);
  const word = /data-type-role="badge"[^>]*>([^<]+)</.exec(group[0]);
  assert.equal(word?.[1], label);
});

Then('the copy of overview.json is as committed', function () {
  const c = copy(this);
  assert.deepEqual(c.overview, c.committedOverview);
});

Then('the overview the copy gives draws no square for the brick {string}', function (id: string) {
  assert.doesNotMatch(overviewOf(this), new RegExp(`id="chip-${id}"`));
});

/** The square of a brick in an overview: the fill, stroke and dash of its rectangle, and its title; undefined when absent. */
function squareOf(
  svg: string,
  id: string,
): { fill: string; stroke: string; dash: string; title: string } | undefined {
  const group = new RegExp(`<g id="chip-${id}"[^>]*>[\\s\\S]*?</g>`).exec(svg);
  if (!group) return undefined;
  const box = /<rect [^>]*fill="([^"]+)" stroke="([^"]+)"(?: stroke-dasharray="([^"]+)")?\/>/.exec(group[0]);
  const title = unescaped(/<title>([^<]*)<\/title>/.exec(group[0])?.[1] ?? '');
  return { fill: box?.[1] ?? '', stroke: box?.[2] ?? '', dash: box?.[3] ?? '', title };
}

/** The look a square of each status must have, said here and not read from the generator: filled but when next. */
function squareLook(status: Status): { fill: string; stroke: string; dash: string } {
  const look = PAPER_LOOK[status];
  return { fill: status === 'next' ? 'none' : look.stroke, stroke: look.stroke, dash: look.dash ?? '' };
}

Then(
  'the overview the copy gives draws the square of {string} in the look of {string}',
  function (id: string, status: string) {
    assert.ok(PAPER_LOOK[status as Status], `no look ${status}`);
    const drawn = squareOf(overviewOf(this), id);
    assert.ok(drawn, `no square of ${id}`);
    assert.deepEqual(
      { fill: drawn.fill, stroke: drawn.stroke, dash: drawn.dash },
      squareLook(status as Status),
    );
  },
);

Then(
  'the overview the copy gives draws one square for every brick but an n\\/a one, in the look of its status',
  function () {
    const svg = overviewOf(this);
    const all = [...copy(this).bricks].map(
      ([name, value]) => [name.replace(/\.json$/, ''), value as Json] as const,
    );
    assert.ok(all.some(([, b]) => b['status'] === 'ready'));
    for (const [id, b] of all) {
      const status = b['status'] as Status;
      const drawn = svg.split(`id="chip-${id}"`).length - 1;
      if (status === 'n/a') {
        assert.equal(drawn, 0, `the n/a brick ${id} draws a square`);
        continue;
      }
      assert.equal(drawn, 1, `the ${status} brick ${id} draws ${drawn} squares`);
      const label = status === 'gap' ? `gap ${(b['gap'] as string[]).join(' ')}` : status;
      assert.deepEqual(
        squareOf(svg, id),
        { ...squareLook(status), title: `${String(b['title'])} · ${label}` },
        id,
      );
    }
  },
);

Then(
  'under the row of each card, the overview the copy gives lists the ids of the gaps of the card but its core brick',
  function () {
    const svg = overviewOf(this);
    const c = copy(this);
    const cores = new Set([
      ...(c.overview['stations'] as Json[]).map((s) => s['core'] as string),
      (c.overview['reflect'] as Json)['core'] as string,
    ]);
    const bricks = [...c.bricks].map(([name, v]): Json & { id: string } => ({
      ...(v as Json),
      id: name.replace(/\.json$/, ''),
    }));
    let listed = 0;
    for (const anchor of new Set(bricks.map((b) => b['anchor'] as string))) {
      const gaps = bricks
        .filter((b) => b['anchor'] === anchor && b['status'] === 'gap' && !cores.has(b.id))
        .sort((a, b) => (a['slot'] as number) - (b['slot'] as number));
      const line = new RegExp(
        `<g id="gaps-${anchor}"[^>]*data-status="gap">\\s*<text [^>]*>([^<]*)</text>`,
      ).exec(svg);
      if (gaps.length === 0) {
        assert.equal(line, null, `${anchor} lists gaps it does not hold`);
        continue;
      }
      listed += 1;
      assert.equal(line?.[1], `gap ${gaps.flatMap((b) => b['gap'] as string[]).join(' ')}`, anchor);
    }
    assert.ok(listed > 0, 'no card lists a gap');
  },
);

Then('the overview the copy gives lists no gap under the row of {string}', function (anchor: string) {
  assert.doesNotMatch(overviewOf(this), new RegExp(`id="gaps-${anchor}"`));
});

Then(
  'the overview the copy gives lists {string} under the row of {string}',
  function (label: string, anchor: string) {
    const line = new RegExp(`<g id="gaps-${anchor}"[^>]*>\\s*<text [^>]*>([^<]*)</text>`).exec(
      overviewOf(this),
    );
    assert.equal(line?.[1], label);
  },
);

Then(
  'the overview the copy gives draws the square of {string} at {int}, {int}',
  function (id: string, x: number, y: number) {
    const group = new RegExp(`<g id="chip-${id}"[^>]*>[\\s\\S]*?<rect x="([\\d.]+)" y="([\\d.]+)"`).exec(
      overviewOf(this),
    );
    assert.ok(group, `no square of ${id}`);
    assert.deepEqual([Number(group[1]), Number(group[2])], [x, y]);
  },
);

// Broken copies.

const LONG = 'A sentence long enough to pass the room of four lines of a slot, written again and again. ';
const TOKEN = ['gh', 'p_', 'A'.repeat(24)].join('');

const NEW_BRICK = {
  anchor: 'learn',
  slot: 10,
  title: 'A brick added by a pull request',
  status: 'n/a',
  text: 'A brick in a free slot.',
  practice: { name: 'none', reason: 'a scenario adds it' },
  reason: 'a scenario adds it.',
};

/** A ready brick at a slot of a card: it draws a square on the overview, where a brick marked n/a draws none. */
const readyBrick =
  (anchor: string, slot: number, name: string) =>
  (c: Copy): void =>
    void c.bricks.set(`${name}.json`, {
      anchor,
      slot,
      title: `The ready brick ${name}`,
      status: 'ready',
      text: 'A ready brick in a free slot.',
      practice: { name: 'Hooks', pages: 'p. 40-43' },
      evidence: [MODEL_EVIDENCE],
    });

const BREAKS: Record<string, (c: Copy) => void> = {
  'a brick file that is not JSON': (c) => void c.bricks.set('fx-ship-core.json', '{ not json'),
  'a brick with an unknown key': (c) => void (brick(c, 'fx-ship-core')['colour'] = 'red'),
  'a brick with an unknown status': (c) => void (brick(c, 'fx-ship-core')['status'] = 'done'),
  'a ready brick that names no scenario': (c) => void delete brick(c, 'fx-ship-core')['evidence'],
  'a ready brick whose scenario the tree does not hold': (c) =>
    void (brick(c, 'fx-ship-core')['evidence'] = ['features/arch/absent.feature']),
  'a ready brick whose only proof is a pull request': (c) =>
    void (brick(c, 'fx-ship-core')['evidence'] = ['https://github.com/cdeust/architect-os/pull/1']),
  'a ready brick that also names a roadmap row': (c) =>
    void (brick(c, 'fx-ship-core')['roadmap'] = ['A sample next row']),
  'a next brick that names no roadmap row': (c) => void delete brick(c, 'fx-approve-next')['roadmap'],
  'a next brick naming a row the roadmap does not hold': (c) =>
    void (brick(c, 'fx-approve-next')['roadmap'] = ['A row the roadmap lacks']),
  'a next row of the roadmap that no brick draws': (c) => void c.bricks.delete('fx-approve-next.json'),
  'a gap row of the roadmap that no brick draws': (c) => void c.bricks.delete('fx-learn-gap.json'),
  'a gap brick whose id is no gap row': (c) => void (brick(c, 'fx-learn-gap')['gap'] = ['Z-99']),
  'an n/a brick without its reason': (c) => void delete brick(c, 'fx-check-na')['reason'],
  'a brick without its practice': (c) => void delete brick(c, 'fx-ship-core')['practice'],
  'a practice outside the closed list': (c) =>
    void ((brick(c, 'fx-ship-core')['practice'] as Json)['name'] = 'Shipping'),
  'a practice whose pages are not a page': (c) =>
    void ((brick(c, 'fx-ship-core')['practice'] as Json)['pages'] = 'page 44'),
  'a practice none without its reason': (c) =>
    void delete (brick(c, 'fx-serve-one')['practice'] as Json)['reason'],
  'a practice with a sentence of the playbook': (c) =>
    void ((brick(c, 'fx-ship-core')['practice'] as Json)['quote'] = 'a sentence copied from the playbook'),
  'a text that cites a page': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'Every changed line is mutated (p. 32).'),
  'a beyond whose playbook is a sentence': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['playbook'] =
      'p. 32: a hook, or check the diff in review'),
  'a beyond on a brick that is not ready': (c) =>
    void (brick(c, 'fx-approve-next')['beyond'] = {
      slot: 4,
      playbook: { name: 'Subagents', pages: 'p. 28' },
      ours: 'more',
    }),
  'two bricks in one slot': (c) =>
    void (brick(c, 'fx-ship-neighbour')['slot'] = brick(c, 'fx-ship-core')['slot']),
  'a slot past the capacity of its card': (c) => void (brick(c, 'fx-ship-core')['slot'] = 99),
  'two beyond entries in one slot of the ledger': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['slot'] = (brick(c, 'fx-ask-core')['beyond'] as Json)[
      'slot'
    ]),
  'a component held by two bricks': (c) =>
    void (brick(c, 'fx-ship-neighbour')['components'] = brick(c, 'fx-ship-core')['components']),
  'a component that is no component of the tree': (c) =>
    void (brick(c, 'fx-ship-core')['components'] = ['plugins/fx']),
  'a text past its room': (c) => void (brick(c, 'fx-ship-core')['text'] = LONG.repeat(3).trim()),
  // Three lines at the paper scale (journal §270), one past the two a title has.
  'a title past its two lines': (c) =>
    void (brick(c, 'fx-ship-core')['title'] = (LONG + LONG.slice(0, 46)).trim()),
  'a count that changes with every pull request': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'The gate counts 436 scenarios.'),
  'a commit': (c) => void (brick(c, 'fx-ship-core')['text'] = 'The gate as it was at 0297dcc7.'),
  'a path the tree does not hold': (c) => void (brick(c, 'fx-ship-core')['paths'] = ['tools/absent']),
  'an anchor the frame does not hold': (c) => void (brick(c, 'fx-ship-core')['anchor'] = 'nowhere'),
  'a frame without its ledger': (c) =>
    void (c.frame['anchors'] as Json[])
      .filter((a) => a['kind'] === 'ledger')
      .forEach((a) => (a['kind'] = 'band')),
  'a card whose command is no script': (c) =>
    void ((c.frame['anchors'] as Json[])[4]!['commands'] = ['ship']),
  'a card whose owner the tree does not hold': (c) =>
    void ((c.frame['anchors'] as Json[])[4]!['owners'] = ['tools/absent']),
  'a card numbered out of its order': (c) => void ((c.frame['anchors'] as Json[])[1]!['number'] = 5),
  'a card of more than four rows of slots': (c) => void ((c.frame['anchors'] as Json[])[0]!['rows'] = 5),
  'an anchor whose id is no identifier': (c) => void ((c.frame['anchors'] as Json[])[0]!['id'] = 'Ask card'),
  'an anchor named twice': (c) => void ((c.frame['anchors'] as Json[])[1]!['id'] = 'ask'),
  'a brick file whose name is no identifier': (c) =>
    void c.bricks.set('Bad name.json', structuredClone(brick(c, 'fx-merge-core'))),
  'the figure of the playbook typed back into the frame': (c) =>
    void (c.frame['plays'] = [{ id: 'capture-intent', name: 'Capture intent' }]),
  // overview.json
  'a status typed into a station': (c) => void (station(c, 0)['status'] = 'gap'),
  'a station whose core no brick file holds': (c) => void (station(c, 0)['core'] = 'absent'),
  'a station whose core is a brick of another card': (c) => void (station(c, 0)['core'] = 'fx-ship-core'),
  'the stations out of the order of the frame': (c) => {
    const stations = c.overview['stations'] as Json[];
    [stations[0], stations[2]] = [stations[2]!, stations[0]!];
  },
  'a station of four lines of its own': (c) =>
    void (station(c, 2)['lines'] as string[]).push('a fourth line'),
  'a reader that does not read a receipt': (c) =>
    void ((c.overview['readers'] as Json)['files'] as Json[]).push({
      path: 'packages/fx-kit/src/kit.ts',
      station: 'build',
      label: 'code',
    }),
  'a reader of a receipt left out': (c) => {
    const readers = c.overview['readers'] as Json;
    readers['files'] = (readers['files'] as Json[]).filter((f) => f['label'] !== 'deliver');
  },
  'a line that cites a page': (c) => void ((station(c, 1)['lines'] as string[])[0] = 'Plan mode, p. 19'),
  'a line that holds the shape of a GitHub token': (c) =>
    void ((station(c, 1)['lines'] as string[])[0] = TOKEN),
  'a band label that holds the shape of a GitHub token': (c) =>
    void (((c.overview['foundation'] as Json)['items'] as Json[])[0]!['label'] = TOKEN),
  'a seventh station in the band': (c) =>
    void (c.overview['stations'] as Json[]).push(structuredClone(station(c, 5))),
  'a return drawn on another station than the seventh': (c) =>
    void ((c.overview['reflect'] as Json)['anchor'] = 'merge'),
  'a return of four lines': (c) =>
    void ((c.overview['reflect'] as Json)['lines'] as string[]).push('two', 'three', 'four'),
  'a band drawn on a station': (c) => void ((c.overview['foundation'] as Json)['anchor'] = 'ask'),
  'a band item that is a brick of another card': (c) =>
    void (((c.overview['foundation'] as Json)['items'] as Json[])[0]!['brick'] = 'fx-serve-one'),
  'a band item named twice': (c) => {
    const items = (c.overview['foundation'] as Json)['items'] as Json[];
    items.push(structuredClone(items[0]!));
  },
  'a line past the room of a station': (c) =>
    void ((station(c, 0)['lines'] as string[])[0] =
      'a line far too long for the room of the sheet of a station'),
  'the ground of the layout laid past the cap': (c) => void ((c.overview['layout'] as Json)['ground'] = 1700),
  'a sheet laid over another': (c) => {
    const cards = (c.overview['layout'] as Json)['cards'] as Json[];
    cards[4] = { ...cards[4]!, x: cards[1]!['x'], y: cards[1]!['y'] };
  },
  'a sheet laid under the ground': (c) =>
    void (((c.overview['layout'] as Json)['cards'] as Json[])[2]!['y'] = 1180),
  'a node laid over its sheet': (c) =>
    void (((c.overview['layout'] as Json)['nodes'] as unknown[])[0] = [200, 500]),
  'a main laid over a sheet': (c) => void ((c.overview['layout'] as Json)['end'] = [200, 500]),
  'a layout of five nodes': (c) => void ((c.overview['layout'] as Json)['nodes'] as Json[]).pop(),
  'a station in a zone outside the list': (c) => void (station(c, 2)['zone'] = 'cloud'),
  'a lead of three lines': (c) => void (c.overview['lead'] as string[]).push('two', 'three'),
  'a point of the terrain that is a word': (c) =>
    void ((((c.overview['layout'] as Json)['terrain'] as Json[])[0]!['points'] as unknown[])[0] = 'north'),
  'a band whose items run into its squares': (c) => {
    // Four more bricks in the free slots of the card of the foundation, and the band drawing every brick of it.
    const anchor = (c.overview['foundation'] as Json)['anchor'] as string;
    const taken = new Set(
      [...c.bricks.values()].filter((v) => (v as Json)['anchor'] === anchor).map((v) => (v as Json)['slot']),
    );
    const free = [...Array(12).keys()].filter((slot) => !taken.has(slot)).slice(0, 4);
    free.forEach((slot, i) =>
      c.bricks.set(`fx-band-${i}.json`, {
        ...structuredClone(NEW_BRICK),
        anchor,
        slot,
        title: `Band brick ${i}`,
      }),
    );
    const items = [...c.bricks]
      .filter(([, v]) => (v as Json)['anchor'] === anchor)
      .map(([name]) => ({
        brick: name.replace(/\.json$/, ''),
        label: 'a long item of the band of the model',
      }));
    assert.equal(items.length, 6);
    (c.overview['foundation'] as Json)['items'] = items;
  },
  // explain/
  'an explanation file whose name is no identifier': (c) =>
    void c.explanations.set('Walk again.json', structuredClone(explanation(c, 'walk'))),
  'an explanation that is not JSON': (c) => void c.explanations.set('walk.json', '{ not json'),
  'an explanation of one card': (c) => void (explanation(c, 'walk')['cards'] as Json[]).splice(1),
  'an explanation of nine cards': (c) => {
    const cards = explanation(c, 'merge')['cards'] as Json[];
    for (let i = 0; i < 5; i += 1)
      cards.push({ ...structuredClone(card(c, 'merge', 'review')), id: `more-${i}` });
  },
  'a card named twice': (c) => void (card(c, 'walk', 'rooms')['id'] = 'build'),
  'a card whose id is no identifier': (c) => void (card(c, 'walk', 'build')['id'] = 'Build it'),
  'a card in a zone outside the list': (c) => void (card(c, 'walk', 'build')['zone'] = 'cloud'),
  'a mark typed into a card': (c) => void (card(c, 'merge', 'answer')['status'] = 'gap'),
  'a card whose path the tree does not hold': (c) =>
    void (card(c, 'walk', 'build')['paths'] = ['packages/fx-kit/src/absent.ts']),
  'a card that names no path': (c) => void (card(c, 'walk', 'build')['paths'] = []),
  'a card of six parts': (c) => {
    const parts = card(c, 'merge', 'review')['parts'] as Json[];
    for (let i = 0; i < 5; i += 1) parts.push(structuredClone(parts[0]!));
  },
  'a part of a kind outside the list': (c) => void (part(c, 'merge', 'review')['kind'] = 'photo'),
  'a text with the rows of another part': (c) => void (part(c, 'merge', 'review')['rows'] = []),
  'a text strong by another word': (c) => void (part(c, 'merge', 'review')['strong'] = false),
  'a card that holds the shape of a GitHub token': (c) =>
    void (part(c, 'merge', 'review')['text'] = `The review never sees ${TOKEN}.`),
  'a card text that cites a page': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review runs (p. 27).'),
  'a card text that counts scenarios': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review reads 436 scenarios.'),
  'a card text with a character its font has no measure for': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'A caf\u00e9.'),
  'a word of a card wider than its room': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'architecture'.repeat(6)),
  'a command of E1 out of the order of its cases': (c) => {
    rowsOf(part(c, 'walk', 'build', 1))[0]!['command'] = 'deliver';
    rowsOf(part(c, 'walk', 'deliver'))[0]!['command'] = 'run-step';
  },
  'a command of E1 that its cases do not hold': (c) =>
    void (rowsOf(part(c, 'walk', 'ask'))[1]!['command'] = 'seal'),
  'a command in an explanation that names no file of cases': (c) =>
    void rowsOf(part(c, 'merge', 'answer')).push({ command: 'deliver', to: 'delivers' }),
  'a job that its workflow does not hold': (c) =>
    void ((rowsOf(part(c, 'merge', 'answer'))[0]!['job'] as Json)['name'] = 'gate-windows'),
  'a script that package.json does not hold': (c) =>
    void (rowsOf(part(c, 'merge', 'land', 1))[0]!['script'] = 'fx-fly'),
  'a row that names two things': (c) => void (rowsOf(part(c, 'merge', 'land', 1))[0]!['command'] = 'deliver'),
  'a row that names nothing': (c) => void delete rowsOf(part(c, 'merge', 'land', 1))[0]!['script'],
  'a hop typed on the row of a profile': (c) =>
    void (rowsOf(part(c, 'walk', 'rooms'))[0]!['to'] = 'host proxy'),
  'a token typed on the row of a profile': (c) =>
    void (rowsOf(part(c, 'walk', 'rooms'))[0]!['holds'] = 'no token'),
  'a token typed on a holder that names a profile': (c) =>
    void (nodesOf(part(c, 'walk', 'build'))[1]!['holds'] = 'one token'),
  'a profile no file holds': (c) => void (nodesOf(part(c, 'walk', 'build'))[1]!['profile'] = 'fx-absent'),
  'a profile that reaches a port the reader does not know': (c) =>
    rewrite(c, FX_CHECKER, () => profileOf(['127.0.0.1:${otherPort}'])),
  'a profile that reaches two ports of the host': (c) =>
    rewrite(c, FX_CHECKER, () => profileOf(['127.0.0.1:${brokerPort}', '127.0.0.1:${callbackPort}'])),
  'a profile that holds a token the reader does not know': (c) =>
    rewrite(c, FX_CHECKER, () => profileOf([], '${otherToken}')),
  'a ruleset that requires no check': (c) => rewrite(c, FX_RULESET, () => '{"rules": []}'),
  'a ruleset that requires a check longer than the card': (c) =>
    rewrite(c, FX_RULESET, (text) => text.replace('gate-macos', `gate-${'macos-'.repeat(9)}x`)),
  'a flow of four holders': (c) =>
    void nodesOf(part(c, 'merge', 'open')).push({ name: 'Main', lines: ['waits'] }),
  'a flow of three holders with a word on its way': (c) => void (part(c, 'merge', 'open')['go'] = 'a push'),
  'a holder of three lines': (c) =>
    void (nodesOf(part(c, 'walk', 'build'))[0]!['lines'] = ['one', 'two', 'three']),
  'a holder whose name is wider than its frame': (c) =>
    void (nodesOf(part(c, 'walk', 'build'))[0]!['name'] = 'The whole host'),
  'a track of one point': (c) => void (part(c, 'merge', 'land')['points'] as Json[]).splice(1),
  'a point of a track where a person is not true': (c) =>
    void ((part(c, 'merge', 'land')['points'] as Json[])[1]!['person'] = 'owner'),
  'two points of a track whose words touch': (c) => {
    const points = part(c, 'merge', 'land')['points'] as Json[];
    points[1]!['under'] = 'approves the whole change and then merges';
  },
  'a sheet of seven lines': (c) =>
    void ((part(c, 'walk', 'deliver', 1)['sheets'] as Json[])[0]!['lines'] = [...'abcdefg']),
  'a stop past its line': (c) => void (card(c, 'merge', 'answer')['stop'] = LONG.trim()),
  'explanations numbered with a gap': (c) => void (explanation(c, 'merge')['number'] = 6),
  'an explanation title past its room': (c) => void (explanation(c, 'walk')['title'] = [LONG.trim()]),
  'an explanation title of three lines': (c) =>
    void (explanation(c, 'walk')['title'] = ['one', 'two', 'three']),
  // The files of the tree the views read, and the room of the drawing.
  'the shapes of a credential unreadable': (c) => {
    const read = c.readText;
    c.readText = (path) => (path === CREDENTIAL_SHAPES ? undefined : read(path));
  },
  'a package.json unreadable': (c) => {
    const read = c.readText;
    c.readText = (path) => (path === PACKAGE_FILE ? undefined : read(path));
  },
  'a beyond slot past the capacity of the ledger': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['slot'] = 99),
  // Each id a row of What comes next holds, so the line alone is too long: two gaps of three ids each.
  'the gaps of a card past the line under its row': (c) => {
    brick(c, 'fx-learn-gap')['gap'] = ['Z-1', 'Z-2', 'Z-11'];
    const spare = brick(c, 'fx-learn-spare');
    delete spare['evidence'];
    Object.assign(spare, { status: 'gap', gap: ['Z-11', 'Z-2', 'Z-1'] });
  },
  'a reader label with a character its font does not measure': (c) =>
    void (((c.overview['readers'] as Json)['files'] as Json[])[0]!['label'] = 'run\u{1F512}'),
  'a layout without the point of reflect': (c) => void delete (c.overview['layout'] as Json)['reflect'],
  'a point of reflect that is a sheet': (c) =>
    void ((c.overview['layout'] as Json)['reflect'] = { x: 640, y: 600, w: 260 }),
  'the sheet of reflect typed back into the layout': (c) =>
    void ((c.overview['layout'] as Json)['reflectCard'] = { x: 640, y: 600, w: 260 }),
  'a footer typed back into the overview': (c) => void (c.overview['footer'] = 'A footer.'),
  // Every corner of the sheet outside the zone of GitHub, and the outline of that zone through its right edge.
  'a sheet of the host laid across a bulge of a zone': (c) =>
    Object.assign(layoutCard(c, 4), { x: 900, y: 20, w: 278 }),
  // A corner of the sheet inside the basin, between two points of its outline as the check samples it.
  'a sheet of the host whose corner clips a zone between two points of its outline': (c) =>
    Object.assign(layoutCard(c, 0), { x: 0, y: 540 }),
  'a sheet laid past the right edge of the image': (c) => void (layoutCard(c, 5)['x'] = 1300),
  'the words of reflect laid over a sheet': (c) =>
    void ((c.overview['layout'] as Json)['reflect'] = [664, 300]),
  'the word of the host laid over the title': (c) =>
    void ((c.overview['layout'] as Json)['host'] = [64, 150]),
  'the word the request carries at its start laid over a sheet': (c) =>
    void (((c.overview['layout'] as Json)['nodes'] as unknown[])[0] = [360, 480]),
  'a sheet laid across the outline of its zone': (c) => void (layoutCard(c, 2)['y'] = 650),
  'a sheet of the host laid inside a zone': (c) => Object.assign(layoutCard(c, 0), { x: 560, y: 880 }),
  'a sheet laid outside the zone of its station': (c) => Object.assign(layoutCard(c, 3), { x: 1110, y: 480 }),
  'a sheet laid over the path': (c) => Object.assign(layoutCard(c, 1), { x: 200, y: 250 }),
  'a sheet laid over the return': (c) => Object.assign(layoutCard(c, 4), { x: 640, y: 440 }),
  'the word of a zone laid over a sheet': (c) =>
    void ((((c.overview['layout'] as Json)['terrain'] as Json[])[0] as Json)['word'] = [400, 950]),
  'a sheet narrower than its row of squares': (c) => void (layoutCard(c, 0)['w'] = 200),
  'a frame title past its room': (c) => void (c.frame['title'] = LONG.repeat(2).trim()),
  'components that do not fit beside the badges': (c) => {
    // Three more components of the tree, each a directory of its own, held by the brick alone.
    const wide = [
      'tools/fx-a-component-with-a-long-name',
      'tools/fx-another-long-component',
      'tools/fx-a-third-one',
    ];
    const kind = c.kindOf;
    c.kindOf = (path) => (wide.includes(path) ? 'directory' : kind(path));
    brick(c, 'fx-ship-core')['components'] = ['tools/fx-ship', ...wide];
  },
  'a beyond past its room in the ledger': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['ours'] = LONG.repeat(3).trim()),
  // One unit past the line at the paper scale (journal §270): the four marks and their words reach 1537, 1536 at most.
  'a legend past its line': (c) =>
    void ((c.frame['legend'] as Json)['ready'] = (LONG + LONG.slice(0, 45)).trim()),
  // A character past the measure of its font (paper-kit.ts) is refused by name, never drawn at a guessed width.
  'a brick title with a character its font has no measure for': (c) =>
    void (brick(c, 'fx-ship-core')['title'] = 'The core of sh\u00efp'),
  'a brick text with a character its font has no measure for': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'A caf\u00e9 on the way.'),
  'a practice with a character its font has no measure for': (c) =>
    void ((brick(c, 'fx-serve-one')['practice'] as Json)['reason'] = 'ours, a caf\u00e9'),
  'a beyond with a character its font has no measure for': (c) =>
    void ((brick(c, 'fx-ship-core')['beyond'] as Json)['ours'] = 'a caf\u00e9'),
  'a subtitle with a character its font has no measure for': (c) =>
    void (c.frame['subtitle'] = 'A caf\u00e9 of the scenarios.'),
  'a legend with a character its font has no measure for': (c) =>
    void ((c.frame['legend'] as Json)['next'] = 'a caf\u00e9'),
  'a card name with a character its font has no measure for': (c) =>
    void ((c.frame['anchors'] as Json[])[0]!['name'] = '\u00c0sk'),
  'a subtitle past its two lines': (c) => void (c.frame['subtitle'] = LONG.repeat(4).trim()),
  // 189 characters of the monospace label, 1368 units: two past the room of a line of facts.
  'a frame without its kicker': (c) => void delete c.frame['kicker'],
  // 204 characters of the monospace label, 1477 units: one character past the room of the lockup, 1472; 203 fit.
  'a kicker past its room': (c) => void (c.frame['kicker'] = 'K'.repeat(204)),
  'a kicker with a character its font has no measure for': (c) => void (c.frame['kicker'] = 'A CAF\u00c9'),
  'a kicker that holds the shape of a GitHub token': (c) => void (c.frame['kicker'] = TOKEN),
  'the practices of a card past their line': (c) =>
    void ((c.frame['anchors'] as Json[])[0]!['practices'] = [
      { name: 'none', reason: `${LONG.repeat(2)}end` },
    ]),
};

When(
  'the profile "fx-checker" of the copy reaches {string} and holds {string}',
  function (domains: string, key: string) {
    const list = domains === '' ? [] : domains.split(' ');
    rewrite(copy(this), FX_CHECKER, () => profileOf(list, key === '' ? undefined : key));
  },
);

When('the ruleset of the copy requires {string} and {string}', function (one: string, two: string) {
  const checks = [{ context: one }, { context: two }];
  const rule = { type: 'required_status_checks', parameters: { required_status_checks: checks } };
  rewrite(copy(this), FX_RULESET, () => JSON.stringify({ rules: [{ type: 'deletion' }, rule] }));
});

/** The texts of a card of a view the copy gives, in the order the image draws them. */
function textsOfCard(c: Copy, path: string, id: string): string[] {
  const svg = views(c).get(path);
  assert.ok(svg, `the copy gives no view ${path}`);
  const from = svg.indexOf(`<g id="card-${id}"`);
  assert.ok(from > 0, `no card ${id} in ${path}`);
  return drawnTexts(svg.slice(from, svg.indexOf('\n</g>\n</g>\n', from))).map((t) => t.words);
}

Then(
  'the card {string} of the view {string} the copy gives draws one row: {}',
  function (id: string, path: string, row: string) {
    // The number, the tag and the title of the card, then its one row.
    assert.equal(textsOfCard(copy(this), path, id).slice(3).join(', '), row);
  },
);

Then(
  'the card {string} of the view {string} the copy gives ends with the texts:',
  function (id: string, path: string, table: { raw(): string[][] }) {
    const words = table.raw().map(([word]) => word!);
    assert.deepEqual(textsOfCard(copy(this), path, id).slice(-words.length), words);
  },
);

When('the copy of the files is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no defect named "${defect}"`);
  change(copy(this));
});

Then('the views are refused, including: {}', function (reason: string) {
  const made = generate(copy(this));
  assert.ok('reasons' in made, 'the broken copy was not refused');
  assert.ok(made.reasons.includes(reason), `"${reason}" is not among:\n${made.reasons.join('\n')}`);
});

// Two branches, one base: each regenerates the views, git merges each view.

const CHANGES: Record<string, (c: Copy) => void> = {
  'a new sentence for the brick fx-ship-core': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'The gate refuses a mutant.'),
  'another sentence for the brick fx-ship-core': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'The gate replays verdicts.'),
  'a new title for the brick fx-ship-neighbour, its neighbour': (c) =>
    void (brick(c, 'fx-ship-neighbour')['title'] = 'The neighbour, in lanes'),
  'a new brick in a free slot of a card': (c) =>
    void c.bricks.set('added-brick.json', structuredClone(NEW_BRICK)),
  'a new brick in the next free slot of that card': (c) =>
    void c.bricks.set('other-brick.json', {
      ...structuredClone(NEW_BRICK),
      slot: 11,
      title: 'Another brick',
    }),
  'the ready brick of the base removed': (c) => void c.bricks.delete('base-brick.json'),
  'a ready brick in slot 10 of the card of ship': readyBrick('ship', 10, 'ship-ten'),
  'a ready brick in slot 7 of the card of learn': readyBrick('learn', 7, 'learn-seven'),
  'a ready brick in slot 7 of the card of ground': readyBrick('ground', 7, 'ground-seven'),
  'a ready brick in slot 5 of the card of ship': readyBrick('ship', 5, 'ship-five'),
  'a ready brick in slot 9 of that card, two rows below': readyBrick('ship', 9, 'ship-nine'),
  'a ready brick in slot 3 of the card of learn': readyBrick('learn', 3, 'learn-three'),
  'a ready brick in slot 7 of that card, a row below': readyBrick('learn', 7, 'learn-seven'),
  'a ready brick in slot 2 of the card of ground': readyBrick('ground', 2, 'ground-two'),
  'a ready brick in slot 8 of that card, a row below': readyBrick('ground', 8, 'ground-eight'),
  'the brick fx-learn-spare removed': (c) => void c.bricks.delete('fx-learn-spare.json'),
  'the brick fx-learn-core removed, its neighbour': (c) => {
    c.bricks.delete('fx-learn-core.json');
    (c.overview['reflect'] as Json)['core'] = 'fx-learn-gap';
  },
  'a new sentence for the brick fx-merge-core': (c) =>
    void (brick(c, 'fx-merge-core')['text'] = 'The operator approves the Plan.'),
  'the brick fx-check-na removed': (c) => void c.bricks.delete('fx-check-na.json'),
  'a new sentence for the brick fx-learn-gap': (c) =>
    void (brick(c, 'fx-learn-gap')['text'] = 'No incident channel.'),
  'the brick fx-ask-gap marked ready': (c) => markReady(c, 'fx-ask-gap'),
  'the brick fx-build-second marked ready': (c) => markReady(c, 'fx-build-second'),
  'the brick fx-build-gap marked ready': (c) => markReady(c, 'fx-build-gap'),
  // Z-11, which fx-build-gap leaves, stays named by fx-learn-gap, so the roadmap keeps a brick for each of its rows.
  'the brick fx-build-gap marked gap Z-2, the id of fx-build-second': (c) => {
    brick(c, 'fx-build-gap')['gap'] = ['Z-2'];
    brick(c, 'fx-learn-gap')['gap'] = ['Z-1', 'Z-11'];
  },
  'the brick fx-learn-gap marked ready': (c) => markReady(c, 'fx-learn-gap'),
  'the brick fx-approve-next marked ready': (c) => markReady(c, 'fx-approve-next'),
  'the brick fx-merge-next marked ready': (c) => markReady(c, 'fx-merge-next'),
  'the brick fx-ship-core marked gap Z-1': (c) => {
    const b = brick(c, 'fx-ship-core');
    b['status'] = 'gap';
    b['gap'] = ['Z-1'];
    delete b['evidence'];
    delete b['beyond'];
  },
  'a new text for the card answer of E2': (c) =>
    void (rowsOf(part(c, 'merge', 'answer'))[0]!['to'] = 'The gate runs from main.'),
  'a new text for the card review of E2': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review runs from the files of main.'),
  'a new row in the card answer of E2': (c) =>
    void rowsOf(part(c, 'merge', 'answer')).push({ from: 'a lane', to: 'one more' }),
  'a new line of text at the foot of the card land of E2': (c) =>
    void rowsOf(part(c, 'merge', 'land', 1)).push({ from: 'a tag', to: 'one more' }),
  'a longer question for E2, of one more line': (c) =>
    void (explanation(c, 'merge')['question'] =
      'What runs on the forge of the synthetic model, and what stops it on its way?'),
  'a longer footer for E2, of one more line': (c) =>
    void (explanation(c, 'merge')['footer'] =
      'Drawn from explain/merge.json of the synthetic model, for the scenarios alone.'),
  'a new card at the end of E1': (c) =>
    void (explanation(c, 'walk')['cards'] as Json[]).push({
      id: 'added-card',
      zone: 'operator',
      tag: 'ADDED',
      title: 'One more card',
      parts: [{ kind: 'text', text: 'A card added by a pull request.' }],
      paths: ['plugins/fx/lib/commands.mjs'],
    }),
  'a new text for the card ask of E1': (c) =>
    void (rowsOf(part(c, 'walk', 'ask'))[0]!['to'] = 'The operator writes.'),
};

interface Merge {
  statuses: Map<string, number | null>;
  merged: Map<string, string>;
  both: Copy;
}

Given(
  'the base holds a ready brick in slot {int} of the card of {word}',
  function (slot: number, anchor: string) {
    readyBrick(anchor, slot, 'base-brick')(copy(this));
  },
);

When(
  'one branch makes {} and another makes {}, each regenerating the views',
  function (first: string, second: string) {
    const base = copy(this);
    const [one, two] = [first, second].map((name) => {
      const change = CHANGES[name];
      assert.ok(change, `no change named "${name}"`);
      return change;
    });
    const ours = copyOf(base, base.svgs);
    one!(ours);
    const theirs = copyOf(base, base.svgs);
    two!(theirs);
    const both = copyOf(base, base.svgs);
    one!(both);
    two!(both);
    const dir = mkdtempSync(join(tmpdir(), 'aos-architecture-merge-'));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const [b, o, t] = [views(base), views(ours), views(theirs)];
    const statuses = new Map<string, number | null>();
    const merged = new Map<string, string>();
    for (const path of new Set([...b.keys(), ...o.keys(), ...t.keys()])) {
      writeFileSync(join(dir, 'base.svg'), b.get(path) ?? '');
      writeFileSync(join(dir, 'ours.svg'), o.get(path) ?? '');
      writeFileSync(join(dir, 'theirs.svg'), t.get(path) ?? '');
      const run = spawnSync('git', ['merge-file', '-p', 'ours.svg', 'base.svg', 'theirs.svg'], {
        cwd: dir,
        encoding: 'utf8',
      });
      assert.ifError(run.error);
      statuses.set(path, run.status);
      merged.set(path, run.stdout);
    }
    this.state['architectureMerge'] = { statuses, merged, both } satisfies Merge;
  },
);

Then('git merges each view with no conflict', function () {
  const { statuses } = stored<Merge>(this, 'architectureMerge');
  assert.deepEqual(
    [...statuses].filter(([, status]) => status !== 0),
    [],
  );
});

Then('each merged view is what the merged files give', function () {
  const { merged, both } = stored<Merge>(this, 'architectureMerge');
  const expected = views(both);
  assert.deepEqual([...merged.keys()].sort(), [...expected.keys()].sort());
  for (const [path, svg] of merged) assert.equal(svg, expected.get(path), path);
});

Given('the base makes {}', function (name: string) {
  const change = CHANGES[name];
  assert.ok(change, `no change named "${name}"`);
  change(copy(this));
});

// A line of the overview two pull requests both change is a conflict, which regenerating the views resolves; a merge
// with no conflict into a line the merged files do not give would be a wrong picture no one sees.
Then(
  'git does not merge the view {string}, and merges every other into what the merged files give',
  function (view: string) {
    const { statuses, merged, both } = stored<Merge>(this, 'architectureMerge');
    assert.ok((statuses.get(view) ?? 0) > 0, `git merged ${view}`);
    const expected = views(both);
    for (const [path, status] of statuses) {
      if (path === view) continue;
      assert.equal(status, 0, `git does not merge ${path}`);
      assert.equal(merged.get(path), expected.get(path), path);
    }
  },
);

Then('git does not merge every view', function () {
  const { statuses } = stored<Merge>(this, 'architectureMerge');
  assert.ok(
    [...statuses.values()].some((status) => status !== null && status > 0),
    'git merged every view',
  );
});
