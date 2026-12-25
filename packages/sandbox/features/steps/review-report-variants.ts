// The report of a step from a source a scenario changed (review-report.feature): how its build session ended, how a
// check ended. What the page then says is read from its lines. And the production host, which reads what the admitted
// target asks of the delivery only once the admission has bound it.
import assert from 'node:assert/strict';
import { editedSource } from './review-report.js';
import { Given, Then } from './helpers.js';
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
  /^the report source "(\w+)", whose check "(\w+)" could not judge the change and (ended|was stopped at its time limit)$/,
  function (name: string, check: string, ended: string) {
    editedSource(this, name, (raw) => {
      raw.record.outcome = 'not_established';
      Object.assign(
        raw.record.checks.find((played) => played.name === check)!,
        { established: false, stopped: ended !== 'ended' },
      );
    });
  },
);

Then('the production host of a Step reads no delivery demands before its admission', function () {
  assert.throws(() => unadmittedHost(this).deliveryDemands(), { message: 'STEP_ADMISSION_REQUIRED' });
});
