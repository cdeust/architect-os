import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ARCHITECTURE_DIR } from '../support/architecture-files.js';
import {
  type Copy,
  FX_CHECKER,
  FX_RULESET,
  card,
  copy,
  part,
  profileOf,
  rewrite,
  rowsOf,
  views,
} from '../support/architecture-copy.js';
import { drawnTexts } from '../support/drawn-image.js';
import { FACTS_FILE } from '../support/view-facts.js';
import { ROOT, Then, When } from './helpers.js';

When(
  'the profile "fx-checker" of the copy reaches {string} and holds {string}',
  function (domains: string, key: string) {
    const list = domains === '' ? [] : domains.split(' ');
    rewrite(copy(this), FX_CHECKER, () => profileOf(list, key === '' ? undefined : key));
  },
);

When(
  'the file {string} of the copy has {string} for {string}',
  function (path: string, now: string, was: string) {
    const c = copy(this);
    assert.ok(c.readText(path)?.includes(was), `${path} does not hold ${was}`);
    rewrite(c, path, (text) => text.replace(was, now));
  },
);

When('the ruleset of the copy requires {string} and {string}', function (one: string, two: string) {
  const checks = [{ context: one }, { context: two }];
  const rule = { type: 'required_status_checks', parameters: { required_status_checks: checks } };
  rewrite(copy(this), FX_RULESET, () => JSON.stringify({ rules: [{ type: 'deletion' }, rule] }));
});

When(
  'the last text of the card {string} of the copy is true while {string} is owed',
  function (name: string, id: string) {
    (card(copy(this), 'nightly', name)['parts'] as Record<string, unknown>[]).at(-1)!['while'] = id;
  },
);

When('the copy proves {string} too, each on a row of its own', function (names: string) {
  const c = copy(this);
  const { kindOf, listFiles } = c;
  const tables = names.split(' ').map((name) => `rattle/tables/${name}.tsv`);
  c.kindOf = (path) => (tables.includes(path) ? 'file' : kindOf(path));
  c.listFiles = (path) => [...listFiles(path), ...(path === 'rattle/tables' ? tables : [])];
  const rows = names.split(' ').map((program) => ({ program, to: 'proved too' }));
  rowsOf(part(c, 'nightly', 'clock', 1)).push(...rows);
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

Then(
  'the text of the card {string} of the view {string} the copy gives is {string}',
  function (id: string, path: string, words: string) {
    // The number, the tag and the title of the card, then the lines of its one text.
    assert.equal(textsOfCard(copy(this), path, id).slice(3).join(' '), words);
  },
);

Then(
  'the view {string} the copy gives explains under its cards {string}',
  function (path: string, signs: string) {
    const svg = views(copy(this)).get(path)!;
    const texts = drawnTexts(svg.slice(svg.lastIndexOf('\n</g>\n</g>\n<'))).map((t) => t.words);
    // Under the cards: each sign and what it means, then the footer, which names the file of the model.
    const legend = texts.slice(
      0,
      texts.findIndex((t) => t.startsWith('Drawn from')),
    );
    const said = legend.flatMap((word, i) => (i % 2 === 0 ? [`${word}: ${legend[i + 1]}`] : []));
    assert.equal(said.join('. '), signs);
  },
);

Then('each fact of the copy is named by a text of a view', function () {
  const { facts } = copy(this);
  const folder = join(ROOT, ARCHITECTURE_DIR);
  const texts = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json') && name !== basename(FACTS_FILE))
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('');
  assert.ok(Object.keys(facts).length > 0);
  assert.deepEqual(
    Object.keys(facts).filter((name) => !texts.includes(`{${name}}`)),
    [],
  );
});
