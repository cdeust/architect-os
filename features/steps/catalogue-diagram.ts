import assert from 'node:assert/strict';
import {
  type Copy,
  type Json,
  brick,
  card,
  copy,
  views,
  brickFiles,
  wordOf,
} from '../support/architecture-copy.js';
import { ARCHITECTURE_IMAGE } from '../support/architecture-image.js';
import {
  type Box,
  type DrawnText,
  drawnSheets,
  drawnTexts,
  textsIn,
  unescaped,
  readingOf,
  wordsOf,
} from '../support/drawn-image.js';
import type { ArchitectWorld } from '../support/world.js';
import { Then } from './helpers.js';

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
