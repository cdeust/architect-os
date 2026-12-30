import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brickFiles, copy, views, wordOf, type Copy, type Json } from '../support/architecture-copy.js';
import { OVERVIEW_IMAGE } from '../support/architecture-image.js';
import { drawnTexts, readingOf, unescaped, wordsOf } from '../support/drawn-image.js';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Then } from './helpers.js';

// The scenarios of features/arch/overview-diagram.feature: what docs/diagrams/overview.svg draws, read from the image
// the copy gives and set against its files, never against the function that produced it.

const overviewOf = (world: ArchitectWorld) => views(copy(world)).get(OVERVIEW_IMAGE)!;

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

/** The cards of an overview, in the order it draws them: the anchor of each, and the piece of the image it is. */
function cardsOf(svg: string): { anchor: string; piece: string }[] {
  return svg
    .split('<g id="card-')
    .slice(1)
    .map((piece) => ({ anchor: piece.slice(0, piece.indexOf('"')), piece }));
}

/** The square of a brick in a piece of an overview. */
interface Square {
  x: number;
  y: number;
  fill: string;
  stroke: string;
  dash: string;
  title: string;
}

function squaresOf(piece: string): Map<string, Square> {
  const groups = piece.matchAll(
    /<g id="chip-([^"]+)" role="group" aria-label="[^"]*">\n<title>([^<]*)<\/title>\n<rect ([^>]*)\/>\n<\/g>/g,
  );
  return new Map(
    [...groups].map(([, id, title, rect]) => {
      const said = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(rect!)?.[1] ?? '';
      const square = {
        x: Number(said('x')),
        y: Number(said('y')),
        fill: said('fill'),
        stroke: said('stroke'),
        dash: said('stroke-dasharray'),
        title: unescaped(title!),
      };
      return [id!, square];
    }),
  );
}

/** The places one row of a card holds. */
const SLOTS_OF_A_ROW = 3;

/** The places of a card: whole rows, down to the one that holds its brick of the highest slot. */
function placesOf(files: readonly (readonly [string, Json])[], anchor: unknown): number {
  const slots = files.filter(([, b]) => b['anchor'] === anchor).map(([, b]) => Number(b['slot']));
  return SLOTS_OF_A_ROW * Math.ceil((Math.max(...slots) + 1) / SLOTS_OF_A_ROW);
}

Then('a card of the overview the copy gives has a free place', function () {
  assert.match(overviewOf(this), /<g id="place-[^"]+">\n<\/g>/);
});

// Every square of every card, whole: a brick drawn twice, on another card, at another place or in another look, and a
// square of no brick, each make the two maps differ.
Then(
  'each card of the overview draws one square per brick of its own and nothing on a free place, {int} from the left edge at slot 0 and {int} further for each slot, {int} to a line and each line {int} under the one above, in the look of its status:',
  function (
    left: number,
    step: number,
    line: number,
    under: number,
    table: { hashes(): Record<string, string>[] },
  ) {
    const looks = new Map(table.hashes().map((row) => [row['status']!, row]));
    const files = brickFiles(copy(this));
    assert.ok(files.length > 0);
    const cards = cardsOf(overviewOf(this));
    // The first line of squares of each card, from the square of its lowest slot.
    const topOf = (anchor: string, piece: string) => {
      const [id, b] = files
        .filter(([, other]) => other['anchor'] === anchor)
        .sort(([, one], [, two]) => Number(one['slot']) - Number(two['slot']))[0]!;
      return squaresOf(piece).get(id)!.y - under * Math.floor(Number(b['slot']) / line);
    };
    const expected = cards.map(({ anchor, piece }) => ({
      anchor,
      squares: Object.fromEntries(
        files
          .filter(([, b]) => b['anchor'] === anchor)
          .map(([id, b]) => {
            const look = looks.get(String(b['status']))!;
            const slot = Number(b['slot']);
            const x = left + step * (slot % line);
            const y = topOf(anchor, piece) + under * Math.floor(slot / line);
            const title = `${String(b['title'])} · ${wordOf(b)}`;
            return [id, { x, y, fill: look['fill'], stroke: look['stroke'], dash: look['dash'], title }];
          }),
      ),
    }));
    assert.deepEqual(
      cards.map(({ anchor, piece }) => ({ anchor, squares: Object.fromEntries(squaresOf(piece)) })),
      expected,
    );
    const drawn = expected.reduce((sum, c) => sum + Object.keys(c.squares).length, 0);
    assert.equal(drawn, files.length, 'a brick on no card');
    assert.equal(overviewOf(this).split('id="chip-').length - 1, drawn, 'a square no card holds');
    // Each place of a card but those its bricks take, down to the last row that holds one: a group that holds nothing.
    const free = [...overviewOf(this).matchAll(/<g id="(place-[^"]+)">\n<\/g>/g)].map((m) => m[1]);
    const places = (copy(this).frame['anchors'] as Json[])
      .filter((a) => a['kind'] !== 'ledger')
      .flatMap((a) =>
        Array.from({ length: placesOf(files, a['id']) }, (_, slot) => ({ anchor: a['id'], slot })),
      )
      .filter(({ anchor, slot }) => !files.some(([, b]) => b['anchor'] === anchor && b['slot'] === slot))
      .map(({ anchor, slot }) => `place-${String(anchor)}-${slot}`);
    assert.deepEqual(free, places, 'the free places');
  },
);

/** What the files say of a card, as a reader reads it: its number, its zone, its name, what happens there, its gaps. */
function saidOf(c: Copy, anchor: Json): string[] {
  const id = String(anchor['id']);
  const file = (c.overview['cards'] as Json[]).find((card) => card['anchor'] === id)!;
  const readers = c.overview['readers'] as Json;
  const labels = (readers['files'] as Json[]).map((f) => String(f['label']));
  const read =
    readers['station'] === id ? ` It is read by ${labels.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : '';
  const gaps = brickFiles(c)
    .filter(([, b]) => b['anchor'] === id && b['status'] === 'gap')
    .sort(([, a], [, b]) => Number(a['slot']) - Number(b['slot']))
    .flatMap(([, b]) => [`badge: ${wordOf(b)}`, `brick-text: ${wordsOf(String(b['title']))}`]);
  return [
    `brick-name: ${String(anchor['number'])}`,
    `badge: ${String((c.overview['zones'] as Json)[String(file['zone'])])}`,
    `section-title: ${wordsOf(String(anchor['name']))}`,
    `brick-text: ${wordsOf(String(file['says']) + read)}`,
    ...(gaps.length > 0 ? gaps : ['legend: No gap']),
  ];
}

Then(
  'the overview the copy gives draws a card for each anchor of the frame but its ledger, which says all its files say of it and each of its gaps by its title',
  function () {
    const c = copy(this);
    const anchors = (c.frame['anchors'] as Json[]).filter((a) => a['kind'] !== 'ledger');
    assert.deepEqual(
      cardsOf(overviewOf(this)).map(({ anchor, piece }) => [anchor, readingOf(drawnTexts(piece))]),
      anchors.map((a) => [a['id'], saidOf(c, a)]),
    );
  },
);

Then(
  'the card of {string} in the overview the copy gives lists {string}',
  function (anchor: string, gaps: string) {
    const card = cardsOf(overviewOf(this)).find((c) => c.anchor === anchor);
    assert.ok(card, `no card of ${anchor}`);
    const texts = readingOf(drawnTexts(card.piece)).slice(4);
    assert.equal(texts.map((t) => t.replace(/^[a-z-]+: /, '')).join(' | '), gaps);
  },
);
