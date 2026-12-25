import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ArchitectureRefused, loadSources, type Sources } from '../support/architecture-files.js';
import { figureDefects } from '../support/figure-check.js';
import { PORTRAIT } from '../support/paper-kit.js';
import {
  TOGETHER_IMAGE,
  loadTogether,
  togetherView,
  writeTogetherImage,
} from '../support/three-repositories-image.js';
import { putAt } from '../support/json-path.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/three-repositories-diagram.feature: the committed view is what its files give, a
// broken file is refused by name, and the reading of a figure refuses each defect a reader would see.

type Files = ReturnType<typeof loadTogether>;

const filesOf = (world: ArchitectWorld) => stored<Files>(world, 'togetherFiles');
const committed = () => readFileSync(join(ROOT, TOGETHER_IMAGE), 'utf8');
/** The view the files give, over the tree of the repository or what a scenario changed of it. */
const drawn = (world: ArchitectWorld) => {
  const { file, example } = filesOf(world);
  const sources = (world.state['togetherSources'] as Sources | undefined) ?? loadSources(ROOT);
  return togetherView(sources, file, example);
};

Given('the files of the view of the three repositories, as committed', function () {
  this.state['togetherFiles'] = loadTogether(ROOT);
});

Then('they give the committed view of the three repositories, twice', function () {
  assert.equal(drawn(this), committed(), 'regenerate with: npm run diagram:architecture');
  assert.equal(drawn(this), committed());
});

When('the function of the script of the three repositories is run on that copy, twice', function () {
  const root = stored<string>(this, 'scriptRoot');
  this.state['togetherWrote'] = [writeTogetherImage(root), writeTogetherImage(root)];
  this.state['togetherWritten'] = readFileSync(join(root, TOGETHER_IMAGE), 'utf8');
});

Then(
  'the first run wrote the view of the three repositories alone, as committed, and the second nothing',
  function () {
    assert.deepEqual(stored<string[][]>(this, 'togetherWrote'), [[TOGETHER_IMAGE], []]);
    assert.equal(stored<string>(this, 'togetherWritten'), committed());
  },
);

/** The files of the tree, with the text of one of them changed: what the picture reads of the code. */
function changed(path: string, change: (text: string) => string): Sources {
  const sources = loadSources(ROOT);
  const read = sources.readText;
  return { ...sources, readText: (p) => (p === path ? change(read(p) ?? '') : read(p)) };
}

When('the file {string} has {string} for {string}', function (path: string, now: string, was: string) {
  assert.ok(loadSources(ROOT).readText(path)?.includes(was), `${path} does not hold ${was}`);
  this.state['togetherSources'] = changed(path, (text) => text.replace(was, now));
});

Then(
  'the view of the three repositories draws {string}, which the committed one does not',
  function (words: string) {
    assert.ok(!committed().includes(`>${words}<`));
    assert.ok(drawn(this).includes(`>${words}<`));
  },
);

When(/^the "([^"]+)" of its run becomes (.+)$/, function (path: string, value: string) {
  putAt(filesOf(this).example, path, value);
});

When(/^its "([^"]+)" becomes (.+)$/, function (path: string, value: string) {
  putAt(filesOf(this).file, path, value);
});

// The whole of the reason, quotes included: {string} would stop at the first one.
Then(/^the view of the three repositories is refused, because "(.*)"$/, function (reason: string) {
  assert.throws(
    () => drawn(this),
    (error) => {
      assert.ok(error instanceof ArchitectureRefused, String(error));
      assert.ok(error.reasons.includes(reason), `expected "${reason}" in:\n${error.reasons.join('\n')}`);
      return true;
    },
  );
});

/** A figure around `held`: a text gets the size of its role when the scenario gives none. */
const figure = (held: string, width = 720) =>
  `<svg viewBox="0 0 ${width} 400">${held.replace(
    /<text (?![^>]*font-size)([^>]*data-type-role="(\w+)")/g,
    (_, attributes: string, role: 'legend' | 'badge') =>
      `<text font-size="${PORTRAIT[role].size}" ${attributes}`,
  )}</svg>`;

Then(/^a figure that holds '([^']*)' has no defect$/, function (held: string) {
  assert.deepEqual(figureDefects(figure(held), PORTRAIT), []);
});

Then(/^a figure that holds '([^']*)' is refused, because '(.*)'$/, function (held: string, defect: string) {
  assert.ok(
    figureDefects(figure(held), PORTRAIT).includes(defect),
    figureDefects(figure(held), PORTRAIT).join('\n'),
  );
});

Then('a figure {int} units wide is refused, because {string}', function (width: number, defect: string) {
  assert.deepEqual(figureDefects(figure('', width), PORTRAIT), [defect]);
});

Then('a figure with no viewBox is refused, because {string}', function (defect: string) {
  assert.deepEqual(figureDefects('<svg width="720" height="400"></svg>', PORTRAIT), [defect]);
});
