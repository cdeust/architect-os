// The report of a step from a source a scenario changed (review-report.feature): how its build session ended, how a
// check ended. What the page then says is read from its lines.
import { editedSource } from './review-report.js';
import { Given } from './helpers.js';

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
