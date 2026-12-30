import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ArchitectureRefused, loadSources } from '../support/architecture-files.js';
import { drawnTexts } from '../support/drawn-image.js';
import { PHONE } from '../support/figure-check.js';
import { HERO_IMAGE, heroView, loadHero, writeHeroImage } from '../support/hero-image.js';
import { putAt } from '../support/json-path.js';
import type { ArchitectWorld } from '../support/world.js';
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

Then(
  'the smallest text of the committed hero is {int} units, {int} px on a phone of {int} px',
  function (units: number, seen: number, phone: number) {
    const svg = committed();
    const sizes = [...svg.matchAll(/<text [^>]*font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
    assert.equal(Math.min(...sizes), units);
    assert.equal(phone, PHONE.width);
    assert.equal((units * phone) / Number(/ width="(\d+)"/.exec(svg)?.[1]), seen);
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
  putAt(filesOf(this).hero, 'cards.2.text', JSON.stringify(`ghp_${'A'.repeat(24)}`));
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
