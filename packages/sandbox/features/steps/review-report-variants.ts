// The report of a step from a source a scenario changed (review-report.feature): how its build session ended, how a
// check ended. What the page then says is read from its lines. And the production host, which reads what the admitted
// target asks of the delivery only once the admission has bound it.
import assert from 'node:assert/strict';
import { editedSource } from './review-report.js';
import { Given, Then } from './helpers.js';
import { publishedReport } from './step-record.js';
import { unadmittedHost } from './unadmitted-host.js';

Given(
  'the report source {string}, whose build session ended completed {word}, stopped {word}, with the exit code {int}',
  function (name: string, completed: string, stopped: string, exitCode: number) {
    editedSource(this, name, (raw) => {
      const build = raw.record.sessions.find(({ role }) => role === 'build')!;
      Object.assign(build, { completed: completed === 'true', stopped: stopped === 'true', exitCode });
    });
  },
);

Given(
  'the report source {string}, whose check {string} was stopped at its time limit',
  function (name: string, check: string) {
    editedSource(this, name, (raw) => {
      Object.assign(
        raw.record.checks.find((played) => played.name === check)!,
        { stopped: true },
      );
    });
  },
);

Given(
  'the report source {string}, whose review {string} cites {int} scenarios, {int} of them not replayed',
  function (name: string, review: string, cited: number, left: number) {
    editedSource(this, name, (raw) => {
      const kept = raw.verdicts[review]!;
      assert.ok('findings' in kept);
      const [defect, proposal] = kept.findings as [
        (typeof kept.findings)[number],
        (typeof kept.findings)[number],
      ];
      // The proposal cites no scenario: it stands between the last two, and is no part of the count.
      const defects = Array.from({ length: cited }, (_, index) => ({
        ...defect,
        scenario: { ...defect.scenario!, line: index + 1 },
      }));
      kept.findings = [...defects.slice(0, -1), proposal, ...defects.slice(-1)];
      const recorded = raw.record.reviews.find((entry) => entry.name === review)!;
      Object.assign(recorded, { findings: cited + 1, ...(left === 0 ? {} : { unplayed: left }) });
    });
  },
);

const REPLAYED = '  The scenario it says fails, which the host replayed and saw fail:';
const LEFT =
  '  The scenario it says fails, which the host did not replay, past the replays the step allows a review:';

/** Each scenario a report shows, in its order, by the line that introduces it and by its number. */
const cited = (report: string) => {
  const lines = report.split('\n');
  return lines.flatMap((line, index) =>
    line === REPLAYED || line === LEFT
      ? [{ said: line, at: Number(/:(\d+)/.exec(lines.slice(index + 1, index + 5).join(' '))?.[1]) }]
      : [],
  );
};

Then(
  'the report says of the first {int} scenarios that the host saw them fail, and of the last {int} that it did not replay them',
  function (replayed: number, left: number) {
    assert.deepEqual(
      cited((this.state['report'] as { report: string }).report),
      Array.from({ length: replayed + left }, (_, index) => ({
        said: index < replayed ? REPLAYED : LEFT,
        at: index + 1,
      })),
    );
  },
);

Then(
  'the published report shows the scenario {string} replayed once and left once',
  function (scenario: string) {
    const report = publishedReport(this);
    assert.ok(report.includes(scenario), scenario);
    assert.deepEqual(
      cited(report).map(({ said }) => said),
      [REPLAYED, LEFT],
    );
  },
);

Then('the production host of a Step reads no delivery demands before its admission', function () {
  assert.throws(() => unadmittedHost(this).deliveryDemands(), { message: 'STEP_ADMISSION_REQUIRED' });
});
