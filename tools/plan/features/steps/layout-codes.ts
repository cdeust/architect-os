// The shared layout of the host's pages, function by function (readable-documents.feature; journals, §282 and §287):
// `packages/contracts/src/markdown.ts`, which the Plan and the report of a Step lay out with: a value in a code span, a
// text in a block, a command, a duration, the words of the host, a list in words and the glossary; and the exact
// settings of the Plan.
import { Then } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  codeSpan,
  commandLine,
  duration,
  glossary,
  host,
  hostWords,
  inWords,
  quotedLine,
  textBlock,
  type Said,
} from '@architect-os/contracts';
import { settingLines } from '../../src/application/summary.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { hostWordsEscapes, ROOT } from './host-words-check.js';

/** A text of the layout scenarios: `{bs}` a backslash, `{zwsp}` a zero-width space. */
const spelled = (text: string): string => text.replaceAll('{bs}', '\\').replaceAll('{zwsp}', '​');

Then(
  'the text {string} is shown as {string} in a code span and in a block',
  function (text: string, shown: string) {
    assert.equal(codeSpan(spelled(text)), '`' + spelled(shown) + '`');
    assert.deepEqual(textBlock(spelled(text)), [{ quoted: true, text: '    ' + spelled(shown) }]);
  },
);

Then('the value {string} is the code span {string}', function (value: string, span: string) {
  assert.equal(codeSpan(value), span);
});

Then('the command {} is shown as {string}', function (argv: string, shown: string) {
  assert.equal(commandLine(JSON.parse(argv) as string[]), spelled(shown));
});

Then('a duration of {int} seconds is said {string}', function (seconds: number, words: string) {
  assert.equal(duration(seconds), words);
});

Then('the words of the host on the lines {string} are {string}', function (lines: string, words: string) {
  assert.equal(hostWords(host(JSON.parse(lines) as Said[])), JSON.parse(words));
});

Then('the line {string} is read as {}', function (line: string, whose: string) {
  const spaced = line.replace(/\{sp(\d)\}/g, (_mark, count: string) => ' '.repeat(Number(count)));
  assert.equal(quotedLine(spaced), whose === 'a line a session wrote');
});

Then('the values {string} are said {string}', function (values: string, words: string) {
  assert.equal(inWords(JSON.parse(values) as string[]), words);
});

Then('a page whose host lines are {string} defines {string}', function (lines: string, terms: string) {
  const form = loadPlanForm();
  const page = glossary(form.glossary.title, form.glossary.terms, host(JSON.parse(lines) as Said[]));
  // A page that says no term has no glossary at all, not even its heading.
  if (terms === 'nothing') return assert.deepEqual(page, []);
  const defined = page
    .map(({ text }) => text)
    .filter((text) => text.startsWith('- **'))
    .map((text) => text.slice(4, text.indexOf('**:')));
  assert.deepEqual(defined, terms.split(', '));
});

Then('the setting {string} is laid out as {string}', function (value: string, lines: string) {
  assert.deepEqual(settingLines(JSON.parse(value) as object, '' as Said), JSON.parse(lines));
});

/** Each TypeScript file under a directory, its own `node_modules` and builds left out. */
function typescript(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'dist'].includes(entry.name) ? [] : typescript(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** The production sources of each component the suite names (`cucumber-paths.mjs`): the `src` of each. */
async function sources(): Promise<string[]> {
  const { COMPONENTS } = (await import(pathToFileURL(join(ROOT, 'cucumber-paths.mjs')).href)) as {
    COMPONENTS: readonly string[];
  };
  const components = COMPONENTS.flatMap((component) =>
    component.endsWith('/*')
      ? readdirSync(join(ROOT, component.slice(0, -2)), { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => join(component.slice(0, -2), entry.name))
      : [component],
  );
  return components
    .map((component) => join(ROOT, component, 'src'))
    .filter((directory) => existsSync(directory))
    .flatMap(typescript);
}

Then(
  'the check of the words of the host finds nothing in the production sources, but in {string}',
  async function (allowed: string) {
    assert.deepEqual(hostWordsEscapes(await sources(), allowed.split(', ')), []);
  },
);

/** A source of the fixtures of the check of the words of the host. */
const fixture = (name: string) => join(ROOT, 'tools/plan/features/fixtures/host-words', name);

Then('the check of the words of the host refuses the source {string}', function (name: string) {
  assert.notDeepEqual(hostWordsEscapes([fixture(name)], []), []);
});

Then('the check of the words of the host finds nothing in the sources {string}', function (names: string) {
  assert.deepEqual(hostWordsEscapes(names.split(', ').map(fixture), []), []);
});
