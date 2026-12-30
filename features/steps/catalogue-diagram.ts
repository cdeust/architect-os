import assert from 'node:assert/strict';
import { type Copy, type Json, copy, views, brickFiles, wordOf } from '../support/architecture-copy.js';
import { ARCHITECTURE_IMAGE, CATALOGUE_DIR, CATALOGUE_INDEX } from '../support/architecture-image.js';
import {
  type Box,
  drawnSheets,
  drawnTexts,
  outlinesOf,
  unescaped,
  readingOf,
  wordsOf,
} from '../support/drawn-image.js';
import type { ArchitectWorld } from '../support/world.js';
import { Then } from './helpers.js';

// The scenarios of features/arch/architecture-diagram.feature that read what the catalogue draws: its contents, its
// index and the image of each part, as the files of the copy give them, set against those files and never against the
// functions that drew them (journals §270 and §414).

const anchorsOf = (c: Copy) => c.frame['anchors'] as Json[];

/** The words of a practice as an image says them, from the file: its name and its pages, or none and its reason. */
const practiceSaid = (p: Json) =>
  p['name'] === 'none' ? `none, ${String(p['reason'])}` : `${String(p['name'])}, ${String(p['pages'])}`;

/** The cards of the contents, in their order: the anchor of each, and all it says as a reader reads it. */
function contentsOf(world: ArchitectWorld): { anchor: string; said: string[] }[] {
  return views(copy(world))
    .get(ARCHITECTURE_IMAGE)!
    .split('<g id="card-')
    .slice(1)
    .map((piece) => ({
      anchor: piece.slice(0, piece.indexOf('"')),
      // What follows the group is the foot of the image, not the card.
      said: readingOf(drawnTexts(piece.slice(0, piece.indexOf('</g>')))),
    }));
}

const KINDS: Record<string, string> = {
  'badge: A STATION OF THE LOOP': 'station',
  'badge: UNDER OR BESIDE THE LOOP': 'band',
  'badge: THE LEDGER': 'ledger',
};

Then('the cards of the catalogue are, in order', function (table: { hashes(): Record<string, string>[] }) {
  const cards = contentsOf(this).map(({ said: [number, tag, name] }) => ({
    number: number!.replace(/^[a-z-]+: /, ''),
    name: name!.replace('section-title: ', ''),
    kind: KINDS[tag!],
  }));
  assert.deepEqual(cards, table.hashes());
});

Then(
  'the contents the copy gives say of each card its commands, its owners and its practices, from frame.json',
  function () {
    const fact = (label: string, values: readonly string[]) =>
      values.length === 0 ? [] : [`legend: ${label}`, ...values.map((value) => `label: ${value}`)];
    assert.deepEqual(
      contentsOf(this).map(({ anchor, said }) => ({ anchor, said: said.slice(3) })),
      anchorsOf(copy(this)).map((a) => ({
        anchor: a['id'],
        said: [
          ...fact(
            'Commands',
            (a['commands'] as string[]).map((command) => `npm run ${command}`),
          ),
          ...fact('Held by', a['owners'] as string[]),
          ...fact('Playbook', (a['practices'] as Json[]).map(practiceSaid)),
        ],
      })),
    );
  },
);

/** The image of each part, by the anchor its name says. */
function partsOf(world: ArchitectWorld): Map<string, string> {
  return new Map(
    [...views(copy(world))]
      .filter(([path]) => path.startsWith(`${CATALOGUE_DIR}/`))
      .map(([path, svg]) => [path.slice(CATALOGUE_DIR.length + 1, -'.svg'.length), svg]),
  );
}

Then(
  'the index the copy gives opens the image of each part by its name, and each image says its part and its name',
  function () {
    const anchors = anchorsOf(copy(this));
    const links = [
      ...views(copy(this))
        .get(CATALOGUE_INDEX)!
        .matchAll(/^(\d+)\. \[([^\]]+)\]\(([^)]+)\)$/gm),
    ];
    assert.deepEqual(
      links.map(([, number, name, target]) => ({ number, name, target })),
      anchors.map((a) => ({
        number: String(a['number']),
        name: a['name'],
        target: `diagrams/catalogue/${String(a['id'])}.svg?raw=true`,
      })),
    );
    assert.deepEqual(
      [...partsOf(this)].map(([anchor, svg]) => {
        const texts = drawnTexts(svg);
        const title = texts.filter((t) => t.role === 'diagram-title').map((t) => t.words);
        return { anchor, kicker: texts[0]?.words, title: title.join(' ') };
      }),
      anchors.map((a) => ({
        anchor: a['id'],
        kicker: `THE CATALOGUE · PART ${String(a['number'])} OF ${anchors.length}`,
        title: a['name'],
      })),
    );
  },
);

/** A group of the images of the parts: the part that draws it, its opening tag and what it holds. */
interface Drawn {
  part: string;
  open: string;
  piece: string;
}

/** Every group of the images whose id starts with `prefix`, by the rest of its id: a brick drawn twice has two. */
function groupsOf(parts: Map<string, string>, prefix: 'brick' | 'beyond'): Map<string, Drawn[]> {
  const found = new Map<string, Drawn[]>();
  for (const [part, svg] of parts)
    for (const m of svg.matchAll(new RegExp(`(<g id="${prefix}-([^"]+)"[^>]*>)([\\s\\S]*?)</g>`, 'g')))
      found.set(m[2]!, [...(found.get(m[2]!) ?? []), { part, open: m[1]!, piece: m[3]! }]);
  return found;
}

// The look of each mark is said in the feature in literal colours: never read from the kit the generator draws with.
Then(
  'the catalogue the copy gives draws one sheet for every brick file, in the look of its status',
  function (table: { hashes(): Record<string, string>[] }) {
    const drawn = groupsOf(partsOf(this), 'brick');
    const looks = new Map(table.hashes().map((row) => [row['status']!, row]));
    const all = brickFiles(copy(this));
    assert.ok(all.some(([, b]) => b['status'] === 'ready'));
    assert.deepEqual([...drawn.keys()].sort(), all.map(([id]) => id).sort(), 'one group per brick file');
    for (const [id, b] of all) {
      const look = looks.get(String(b['status']));
      assert.ok(look, `no look for ${String(b['status'])}`);
      const groups = drawn.get(id)!;
      const { sheets } = drawnSheets(groups[0]!.piece);
      const word = sheets[0]?.texts.find((t) => t.role === 'badge');
      assert.deepEqual(
        {
          groups: groups.length,
          sheets: sheets.length,
          mark: /data-status="([^"]+)"/.exec(groups[0]!.open)?.[1],
          sheet: sheets[0]?.fill,
          dash: sheets[0]?.dash,
          word: word?.words,
          ink: word?.ink,
        },
        {
          groups: 1,
          sheets: 1,
          mark: look['mark'],
          sheet: look['sheet'],
          dash: look['dash'],
          word: wordOf(b),
          ink: look['ink'],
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

// The whole of each brick: where its sheet stands, and every text drawn on it, in the order a reader reads them. The
// slot of a sheet is read on the grid the feature states in literal numbers, from the foot of the image, where the last
// place of every part ends.

interface Grid {
  places: number;
  left: number;
  width: number;
  height: number;
  gap: number;
  below: number;
  desk: string;
  hairline: string;
  ledger: string;
}

function gridOf(table: { rowsHash(): Record<string, string> }): Grid {
  const row = table.rowsHash();
  const number = (key: string) => {
    const n = Number(row[key]);
    assert.ok(Number.isInteger(n) && n > 0, `the grid says no number for "${key}"`);
    return n;
  };
  return {
    places: number('places of one row'),
    left: number('left edge of a sheet'),
    width: number('width of a sheet'),
    height: number('height of a sheet'),
    gap: number('gap between two sheets'),
    below: number('from the last place to the foot of the image'),
    desk: row['fill under a sheet'] ?? '',
    hairline: row['outline under a sheet'] ?? '',
    ledger: row['wash of a sheet of the ledger'] ?? '',
  };
}

/** The slot of a box in the image of a part of `count` places. */
function slotOf(svg: string, count: number, box: Box, grid: Grid): number {
  const foot = Number(/<svg [^>]*height="(\d+)"/.exec(svg)?.[1]);
  return count - 1 - (foot - grid.below - (box.y + box.h)) / (grid.height + grid.gap);
}

interface Whole {
  part: string;
  slot: number;
  box: string;
  fill?: string;
  heard: string[];
  said: string[];
  outside: number;
}

/** The places of a part: whole rows, down to the one that holds its brick of the highest slot. */
function placesOf(c: Copy, part: string, grid: Grid): number {
  const ledger = anchorsOf(c).find((a) => a['kind'] === 'ledger')?.['id'];
  const slots = brickFiles(c).flatMap(([, b]) =>
    part === ledger
      ? b['beyond'] === undefined
        ? []
        : [Number((b['beyond'] as Json)['slot'])]
      : b['anchor'] === part
        ? [Number(b['slot'])]
        : [],
  );
  return grid.places * Math.ceil((Math.max(...slots) + 1) / grid.places);
}

const SHAPE = (grid: Grid) => `${grid.left}, ${grid.width} × ${grid.height}`;

function drawnWhole(parts: Map<string, string>, c: Copy, grid: Grid, drawn: Drawn): Whole {
  const { part, open, piece } = drawn;
  const { sheets, outside } = drawnSheets(piece);
  const sheet = sheets[0]!;
  const count = placesOf(c, part, grid);
  const heard = [
    / aria-label="([^"]*)"/.exec(open),
    /<title>([^<]*)<\/title>/.exec(piece),
    /<desc>([^<]*)<\/desc>/.exec(piece),
  ];
  return {
    part,
    slot: slotOf(parts.get(part)!, count, sheet.box, grid),
    box: `${sheet.box.x}, ${sheet.box.w} × ${sheet.box.h}`,
    heard: heard.map((m) => unescaped(m?.[1] ?? '')),
    said: readingOf(sheet.texts),
    outside: outside.length,
  };
}

/** The badge of a brick that holds more than the practice it cites. */
const BEYOND_BADGE = '▲ beyond';

function brickWhole(b: Json, grid: Grid): Whole {
  const word = wordOf(b);
  const title = String(b['title']);
  const components = (b['components'] as string[] | undefined) ?? [];
  const sentence =
    b['status'] === 'n/a' ? `${String(b['text'])} Not applicable: ${String(b['reason'])}` : String(b['text']);
  return {
    part: String(b['anchor']),
    slot: Number(b['slot']),
    box: SHAPE(grid),
    heard: [`${title} · ${word}`, `${title} · ${word}`, sentence],
    said: [
      `badge: ${word}`,
      ...(b['beyond'] ? [`badge: ${BEYOND_BADGE}`] : []),
      ...(components.length > 0 ? [`label: ${components.join(' ')}`] : []),
      `brick-name: ${wordsOf(title)}`,
      `brick-text: ${wordsOf(sentence)}`,
      `label: Playbook: ${practiceSaid(b['practice'] as Json)}`,
    ],
    outside: 0,
  };
}

function ledgerWhole(b: Json, ledger: string, grid: Grid): Whole {
  const beyond = b['beyond'] as Json;
  const title = String(b['title']);
  const sentence = `architect-os: ${String(beyond['ours'])}.`;
  return {
    part: ledger,
    slot: Number(beyond['slot']),
    box: SHAPE(grid),
    fill: grid.ledger,
    heard: [`${title} · beyond the playbook`, `${title} · beyond the playbook`, sentence],
    said: [
      `badge: ${BEYOND_BADGE}`,
      `brick-name: ${wordsOf(title)}`,
      `brick-text: ${wordsOf(sentence)}`,
      `label: Playbook: ${practiceSaid(beyond['playbook'] as Json)}`,
    ],
    outside: 0,
  };
}

Then(
  'the catalogue the copy gives draws each brick file whole, at its slot in the image of its part',
  function (table: { rowsHash(): Record<string, string> }) {
    const parts = partsOf(this);
    const c = copy(this);
    const grid = gridOf(table);
    const anchors = anchorsOf(c);
    const bricks = groupsOf(parts, 'brick');
    for (const [id, b] of brickFiles(c))
      assert.deepEqual(
        (bricks.get(id) ?? []).map((g) => drawnWhole(parts, c, grid, g)),
        [brickWhole(b, grid)],
        id,
      );
    const ledger = String(anchors.find((a) => a['kind'] === 'ledger')?.['id']);
    const entries = groupsOf(parts, 'beyond');
    const held = brickFiles(c).filter(([, b]) => b['beyond'] !== undefined);
    assert.deepEqual([...entries.keys()].sort(), held.map(([id]) => id).sort(), 'the entries of the ledger');
    for (const [id, b] of held)
      assert.deepEqual(
        entries.get(id)!.map((g) => ({
          ...drawnWhole(parts, c, grid, g),
          fill: drawnSheets(g.piece).sheets[0]!.fill,
        })),
        [ledgerWhole(b, ledger, grid)],
        `${id}, in the ledger`,
      );
    // Every place of a part has its comment; outside the group of its brick a taken one draws its frame, a free one nothing.
    for (const [part, svg] of parts) {
      const count = placesOf(c, part, grid);
      const slots = Array.from({ length: count }, (_, slot) => slot);
      assert.deepEqual(
        [...svg.matchAll(/<!-- place (.+) -->/g)].map((m) => m[1]),
        slots.map((slot) => `${part} ${slot}`),
        `the comments of ${part}`,
      );
      const taken = new Set(
        part === ledger
          ? held.map(([, b]) => (b['beyond'] as Json)['slot'])
          : brickFiles(c).flatMap(([, b]) => (b['anchor'] === part ? [b['slot']] : [])),
      );
      assert.deepEqual(
        outlinesOf(svg.replace(/<g [\s\S]*?<\/g>/g, '')).map((o) => ({
          slot: slotOf(svg, count, o.box, grid),
          box: `${o.box.x}, ${o.box.w} × ${o.box.h}`,
          fill: o.fill,
          stroke: o.stroke,
        })),
        slots
          .filter((slot) => taken.has(slot))
          .map((slot) => ({ slot, box: SHAPE(grid), fill: grid.desk, stroke: grid.hairline })),
        `the places of ${part}`,
      );
    }
  },
);

// The scenarios that read the whole of each brick would hold nothing of what the copy lacks: the copy must hold a brick
// with components, one with an entry in the ledger, one n/a, and a text the catalogue draws on two lines at least.
Then(
  'the copy holds a brick with components, one beyond the playbook, one n\\/a and a text drawn on two lines',
  function () {
    const all = brickFiles(copy(this));
    const drawn = groupsOf(partsOf(this), 'brick');
    const lines = (id: string) =>
      drawnTexts(drawn.get(id)![0]!.piece).filter((t) => t.role === 'brick-text').length;
    assert.deepEqual(
      {
        components: all.some(([, b]) => ((b['components'] as string[] | undefined) ?? []).length > 0),
        beyond: all.some(([, b]) => b['beyond'] !== undefined),
        na: all.some(([, b]) => b['status'] === 'n/a'),
        lines: all.some(([id]) => lines(id) >= 2),
      },
      { components: true, beyond: true, na: true, lines: true },
    );
  },
);

Then('the catalogue the copy gives lays its sheets on the desk {string}', function (desk: string) {
  const ground = new RegExp(`<rect x="0" y="0" width="\\d+" height="\\d+" fill="${desk}"/>`);
  for (const svg of partsOf(this).values()) assert.match(svg, ground);
});
