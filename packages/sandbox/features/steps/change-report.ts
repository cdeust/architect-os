import assert from 'node:assert/strict';
import { page } from '../../src/change-check.js';
import { Given, Then, When } from './helpers.js';

const summary = ['Observed results.'];
type Part = Parameters<typeof page>[2][number];
const report = (parts: readonly Part[], outputBytes: number) => page({ outputBytes }, summary, parts);

Given('a report with six named observations', function () {
  this.state['reportParts'] = [
    {
      what: 'Observations:',
      places: ['a short place', 'un lieu é', 'a longer place', '四', 'place 5', 'place 6'],
    },
  ];
});

When('its byte budget varies over every report length', function () {
  const parts = this.state['reportParts'] as Part[];
  const full = report(parts, Infinity);
  const smallest = Buffer.byteLength('Observed results.\nObservations:\n    and 6 more, not named here\n');
  this.state['reports'] = Array.from({ length: Buffer.byteLength(full) - smallest + 1 }, (_, i) => {
    const budget = smallest + i;
    return { budget, value: report(parts, budget) };
  });
});

Then(
  'every budget that can hold the summary and omission count accounts for all six observations',
  function () {
    const parts = this.state['reportParts'] as Part[];
    const places = parts[0]!.places;
    const reports = this.state['reports'] as { budget: number; value: string }[];
    assert.ok(reports.length > 1);
    let previous = 0;
    for (const { budget, value } of reports) {
      assert.ok(Buffer.byteLength(value) <= budget);
      assert.ok(value.startsWith('Observed results.\nObservations:\n'));
      const shown = value.split('\n').filter((line) => places.includes(line.slice(4)));
      const omitted = Number(/and (\d+) more, not named here/.exec(value)?.[1] ?? 0);
      assert.equal(shown.length + omitted, places.length);
      // A smaller prefix must not be used when another complete name would still fit.
      const fitting = Array.from({ length: places.length + 1 }, (_, named) => {
        const lines = [
          'Observed results.',
          'Observations:',
          ...places.slice(0, named).map((place) => '    ' + place),
        ];
        if (named !== places.length) lines.push(`    and ${places.length - named} more, not named here`);
        return Buffer.byteLength(lines.join('\n') + '\n') <= budget ? named : -1;
      });
      assert.equal(shown.length, Math.max(...fitting));
      assert.ok(shown.length >= previous);
      assert.deepEqual(
        shown,
        places.slice(0, shown.length).map((place) => '    ' + place),
      );
      previous = shown.length;
    }
    assert.equal(previous, places.length);
  },
);

Given('a report with different reasons, an empty reason, and a list', function () {
  this.state['reportParts'] = [
    { what: 'Failed:', places: ['first'], why: 'first diagnostic' },
    { what: 'Failed:', places: ['second'], why: 'longer diagnostic two '.repeat(30) },
    { what: 'Failed:', places: ['third'], why: 'longer diagnostic three '.repeat(30) },
    { what: 'Failed:', places: ['fourth'], why: '' },
    { what: 'Not played:', places: ['fifth'] },
  ];
});

When('its byte budget can hold all of it', function () {
  this.state['reportValue'] = report(this.state['reportParts'] as Part[], Infinity);
});

Then('the report distinguishes the reasonless observation from an empty diagnostic', function () {
  const value = this.state['reportValue'] as string;
  assert.match(value, /Failed: fourth\n    \| \n/);
  assert.match(value, /Not played:\n    fifth\n/);
  assert.doesNotMatch(value, /For other reasons:/);
});

When('its byte budget holds the first reason but not the longer reasons', function () {
  this.state['reportValue'] = report(this.state['reportParts'] as Part[], 230);
});

Then('the first diagnostic is retained and the other failed observations are accounted for', function () {
  const value = this.state['reportValue'] as string;
  assert.ok(Buffer.byteLength(value) <= 230);
  assert.match(value, /Failed: first\n    \| first diagnostic/);
  assert.match(value, /For other reasons:\n    Failed: second\n    Failed: third\n    Failed: fourth/);
  assert.match(value, /Not played:\n    fifth/);
  assert.doesNotMatch(value, /longer diagnostic/);
});
