import { interpretBatch } from '../../src/change-check.js';
import { assertBatch, assertUnlistedFile } from '../change-run-cases.js';
import { Then } from './helpers.js';

Then(
  'the run observations {string} with active case {string}, terminal {string}, process {string}, duration {int} and hooks {string} establish {string} across {int} files',
  function (
    seen: string,
    active: string,
    terminal: string,
    process: string,
    duration: number,
    hooks: string,
    expected: string,
    reached: number,
  ) {
    assertBatch(interpretBatch, seen, active, terminal, process, duration, hooks, expected, reached);
  },
);

Then('a runner observation referring to an unlisted active file establishes no progress', function () {
  assertUnlistedFile(interpretBatch);
});
