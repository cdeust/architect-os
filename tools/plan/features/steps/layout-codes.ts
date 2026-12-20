// The shared layout of the host's pages, function by function (readable-documents.feature; journals, §282 and §287):
// `packages/contracts/src/markdown.ts`, which the Plan and the report of a Step lay out with: a value in a code span, a
// text in a block, a command, a duration, the words of the host, a list in words and the glossary; and the exact
// settings of the Plan.
import { Then } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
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
