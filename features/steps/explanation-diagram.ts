import assert from 'node:assert/strict';
import {
  type Copy,
  FX_CHECKER,
  FX_RULESET,
  card,
  copy,
  profileOf,
  rewrite,
  views,
} from '../support/architecture-copy.js';
import { drawnTexts } from '../support/drawn-image.js';
import { Then, When } from './helpers.js';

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
