import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ArchitectureRefused, loadSources } from '../support/architecture-files.js';
import { drawnTexts, outlinesOf } from '../support/drawn-image.js';
import { HERO_IMAGE, heroView, loadHero, writeHeroImage } from '../support/hero-image.js';
import { putAt } from '../support/json-path.js';
import type { ArchitectWorld } from '../support/world.js';
import type { DataTable } from '@cucumber/cucumber';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/hero-diagram.feature: the committed hero is what its files give, what it says of the
// loop is read from the view it shortens, and a broken file is refused by name.

type Files = ReturnType<typeof loadHero>;

const filesOf = (world: ArchitectWorld) => stored<Files>(world, 'heroFiles');
const committed = () => readFileSync(join(ROOT, HERO_IMAGE), 'utf8');
const drawn = (world: ArchitectWorld) => heroView(loadSources(ROOT), filesOf(world));
/** What a reader reads, one text after the other: a sentence may take several lines. */
const wordsOf = (svg: string) =>
  drawnTexts(svg)
    .map((text) => text.words)
    .join(' ');

Given('the files of the hero, as committed', function () {
  this.state['heroFiles'] = loadHero(ROOT);
});

Then('they give the committed hero, twice', function () {
  assert.equal(drawn(this), committed(), 'regenerate with: npm run diagram:architecture');
  assert.equal(drawn(this), committed());
});

When('the function of the script of the hero is run on that copy, twice', function () {
  const root = stored<string>(this, 'scriptRoot');
  this.state['heroWrote'] = [writeHeroImage(root), writeHeroImage(root)];
  this.state['heroWritten'] = readFileSync(join(root, HERO_IMAGE), 'utf8');
});

Then('the first run wrote the hero alone, as committed, and the second nothing', function () {
  assert.deepEqual(stored<string[][]>(this, 'heroWrote'), [[HERO_IMAGE], []]);
  assert.equal(stored<string>(this, 'heroWritten'), committed());
});

/** What a banner shows of its frame, read from the image alone: its size, its top line, its title, its type and its cards. */
function frameOf(svg: string): Record<string, string> {
  const [, viewBox, width, height] =
    /^<svg [^>]*viewBox="([^"]+)" width="(\d+)" height="(\d+)"/.exec(svg) ?? [];
  const place = (role: string) => {
    const text = drawnTexts(svg).find((each) => each.role === role);
    return `${text?.x}, ${text?.y}`;
  };
  const [, rule, paint] = /<path d="(M[\d.]+ [\d.]+H[\d.]+)"([^>]*)>/.exec(svg) ?? [];
  const [, cx, cy] = /<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(svg) ?? [];
  const type = [...svg.matchAll(/data-type-role="([\w-]+)"[^>]*? font-size="(\d+)"/g)];
  const cards = [...svg.matchAll(/<g id="([^"]+)"[^>]*>([\s\S]*?)\n<\/g>/g)].map(([, id, piece]) => {
    const { x, y, w, h } = outlinesOf(piece!)[0]!.box;
    return [`card ${id}`, `${x}, ${y}, ${w} × ${h}`] as const;
  });
  return {
    viewBox: String(viewBox),
    size: `${width} × ${height}`,
    kicker: place('label'),
    title: place('diagram-title'),
    rule: String(rule),
    'rule ends': /stroke-linecap="(\w+)"/.exec(paint ?? '')?.[1] ?? 'butt',
    dot: `${cx}, ${cy}`,
    ...Object.fromEntries(type.map(([, role, size]) => [role!, size!])),
    ...Object.fromEntries(cards),
  };
}

Then('the frame of the committed hero is:', function (frame: DataTable) {
  assert.deepEqual(frameOf(committed()), frame.rowsHash());
});

Then('the README shows the hero with no size of its own', function () {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /^!\[[^\]]+\]\(docs\/diagrams\/hero\.svg\)$/m);
  assert.doesNotMatch(readme, /<img/);
});

Then(
  /^the committed hero with '(.+)' replaced by '(.+)' has another frame, by its "(.+)"$/,
  function (said: string, edited: string, what: string) {
    const [frame, svg] = [frameOf(committed()), committed()];
    assert.ok(svg.includes(said), said);
    const other = frameOf(svg.replace(said, edited));
    assert.deepEqual(
      Object.keys(frame).filter((key) => frame[key] !== other[key]),
      [what],
    );
  },
);

Then(
  'a card of the hero holds {int} lines of title and {int} of text, the last at {int}, and no line more',
  function (titles: number, texts: number, last: number) {
    // Each word takes a line of its own: two of them do not fit in the room of a card.
    const lines = (count: number) => JSON.stringify(Array(count).fill('Unmistakable').join(' '));
    const { hero } = filesOf(this);
    putAt(hero, 'cards.2.title', lines(titles));
    putAt(hero, 'cards.2.text', lines(texts));
    const card = drawnTexts(drawn(this)).filter((text) => text.words === 'Unmistakable');
    assert.equal(card.length, titles + texts);
    assert.equal(card.at(-1)?.y, last);
    putAt(hero, 'cards.2.text', lines(texts + 1));
    assert.throws(() => drawn(this), /is too full, its last line stands at/);
  },
);

When(
  /^the "([^"]+)" of the file "(hero|shared|example)" of the hero becomes (.+)$/,
  function (path: string, file: 'hero' | 'shared' | 'example', value: string) {
    const files = filesOf(this);
    putAt({ hero: files.hero, shared: files.file, example: files.example }[file], path, value);
  },
);

When('the file of the hero is not JSON', function () {
  filesOf(this).hero = 'not JSON';
});

When('a text of the hero holds the shape of a GitHub token', function () {
  putAt(filesOf(this).hero, 'kicker', JSON.stringify(`ghp_${'A'.repeat(24)}`));
});

Then('the hero draws {string}, which the committed one does not', function (words: string) {
  assert.ok(!wordsOf(committed()).includes(words));
  const said = wordsOf(drawn(this));
  assert.ok(said.includes(words), `expected "${words}" in: ${said}`);
});

// The whole of the reason, quotes included: {string} would stop at the first one.
Then(/^the hero is refused, because "(.*)"$/, function (reason: string) {
  assert.throws(
    () => drawn(this),
    (error) => {
      assert.ok(error instanceof ArchitectureRefused, String(error));
      assert.ok(error.reasons.includes(reason), `expected "${reason}" in:\n${error.reasons.join('\n')}`);
      return true;
    },
  );
});
