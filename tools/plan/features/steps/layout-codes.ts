// The codes and the durations of the shared layout of the host's pages (readable-documents.feature; journal, §287):
// `packages/contracts/src/markdown.ts`, which the Plan and the report of a Step lay out with.
import { Then } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { codeSpan, duration, textBlock } from '@architect-os/contracts';

/** A text of the layout scenarios: `{bs}` a backslash, `{zwsp}` a zero-width space. */
const spelled = (text: string): string => text.replaceAll('{bs}', '\\').replaceAll('{zwsp}', '\u200b');

Then(
  'the text {string} is shown as {string} in a code span and in a block',
  function (text: string, shown: string) {
    assert.equal(codeSpan(spelled(text)), '`' + spelled(shown) + '`');
    assert.deepEqual(textBlock(spelled(text)), [{ quoted: true, text: '    ' + spelled(shown) }]);
  },
);

Then('a duration of {int} seconds is said {string}', function (seconds: number, words: string) {
  assert.equal(duration(seconds), words);
});
