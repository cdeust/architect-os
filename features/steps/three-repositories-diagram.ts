import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ArchitectureRefused, loadSources } from '../support/architecture-files.js';
import { figureDefects } from '../support/figure-check.js';
import { PORTRAIT } from '../support/paper-kit.js';
import { MODELS_FILE } from '../support/three-repositories-file.js';
import {
  TOGETHER_IMAGE,
  loadTogether,
  togetherView,
  writeTogetherImage,
} from '../support/three-repositories-image.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/three-repositories-diagram.feature: the committed view is what its files give, a
// broken file is refused by name, and the reading of a figure refuses each defect a reader would see.

type Files = ReturnType<typeof loadTogether>;
type Json = Record<string, unknown>;

const filesOf = (world: ArchitectWorld) => stored<Files>(world, 'togetherFiles');
const committed = () => readFileSync(join(ROOT, TOGETHER_IMAGE), 'utf8');
const draw = (files: Files) => togetherView(loadSources(ROOT), files.file, files.models);

Given('the files of the view of the three repositories, as committed', function () {
  this.state['togetherFiles'] = loadTogether(ROOT);
});

Then('they give the committed view of the three repositories, twice', function () {
  const files = filesOf(this);
  assert.equal(draw(files), committed(), 'regenerate with: npm run diagram:architecture');
  assert.equal(draw(files), committed());
});

When('the function of the script of the three repositories is run on that copy, twice', function () {
  const root = stored<string>(this, 'scriptRoot');
  mkdirSync(join(root, dirname(MODELS_FILE)), { recursive: true });
  copyFileSync(join(ROOT, MODELS_FILE), join(root, MODELS_FILE));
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

When('its planning reviewer becomes {string}', function (model: string) {
  const { planning } = filesOf(this).models as { planning: { reviewer: Json } };
  planning.reviewer['model'] = model;
});

Then(
  'the view of the three repositories draws {string}, which the committed one does not',
  function (words: string) {
    assert.ok(!committed().includes(`>${words}<`));
    assert.ok(draw(filesOf(this)).includes(`>${words}<`));
  },
);

When(/^its "([^"]+)" becomes (.+)$/, function (path: string, value: string) {
  const keys = path.split('.');
  const last = keys.pop()!;
  const holder = keys.reduce((at, key) => at[key] as Json, filesOf(this).file as Json);
  assert.ok(typeof holder === 'object', `the file has no ${path}`);
  holder[last] = JSON.parse(value) as unknown;
});

// The whole of the reason, quotes included: {string} would stop at the first one.
Then(/^the view of the three repositories is refused, because "(.*)"$/, function (reason: string) {
  const files = filesOf(this);
  assert.throws(
    () => draw(files),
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
