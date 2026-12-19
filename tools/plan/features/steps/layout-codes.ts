// The shared layout of the host's pages, function by function (readable-documents.feature; journal, §282): a value in a
// code span, a text in a block, a command, a duration, the words of the host, a list in words, the glossary and the
// exact settings.
import { Then } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import {
  codeSpan,
  commandLine,
  duration,
  host,
  hostWords,
  textBlock,
} from '../../src/application/markdown.js';
import { glossary, inWords } from '../../src/application/readable.js';
import { settingLines } from '../../src/application/summary.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';

/** A text of the layout scenarios: `{zwsp}` a zero-width space. */
const spelled = (text: string): string => text.replaceAll('{zwsp}', '​');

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
  assert.equal(commandLine(JSON.parse(argv) as string[]), shown.replaceAll('{bs}', '\\'));
});

Then('a duration of {int} seconds is said {string}', function (seconds: number, words: string) {
  assert.equal(duration(seconds), words);
});

Then('the words of the host on the lines {string} are {string}', function (lines: string, words: string) {
  assert.equal(hostWords(host(JSON.parse(lines) as string[])), JSON.parse(words));
});

Then('the values {string} are said {string}', function (values: string, words: string) {
  assert.equal(inWords(JSON.parse(values) as string[]), words);
});

Then('a page whose host lines are {string} defines {string}', function (lines: string, terms: string) {
  const page = glossary(loadPlanForm(), host(JSON.parse(lines) as string[]));
  // A page that says no term has no glossary at all, not even its heading.
  if (terms === 'nothing') return assert.deepEqual(page, []);
  const defined = page
    .filter((line) => line.startsWith('- **'))
    .map((line) => line.slice(4, line.indexOf('**:')));
  assert.deepEqual(defined, terms.split(', '));
});

Then('the setting {string} is laid out as {string}', function (value: string, lines: string) {
  assert.deepEqual(settingLines(JSON.parse(value) as object, ''), JSON.parse(lines));
});
