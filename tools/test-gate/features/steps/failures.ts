import type { DataTable } from '@cucumber/cucumber';
import { IdGenerator, TestStepResultStatus, type Pickle, type TestStepResult } from '@cucumber/messages';
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { tellFailures, tellFailuresOf } from '../../src/infrastructure/failures.js';
import { FIXTURES, Given, Then, When, repository, type GateWorld } from './repository.js';

// Steps of features/failures.feature: tools/test-gate/src/failures.ts on a Cucumber report, a fixture or one written here.

const CUCUMBER = 'reports/cucumber.ndjson';
const FAILURES = 'reports/suite-failures.md';
const MANY = 'specs/many.feature';
const MIB = 1024 * 1024;

/** How each step of a scenario ended: `FAILED: no` threw « no ». */
type Ended = readonly (readonly [status: string, message?: string])[];

const resultOf = ([status, message]: Ended[number]): TestStepResult => ({
  duration: { seconds: 0, nanos: 0 },
  status: status as TestStepResultStatus,
  ...(message === undefined ? {} : { message }),
});

/** A report of cucumber-js on a feature of `scenarios`, one to a line from the second. */
function reportOf(uri: string, scenarios: readonly (readonly [name: string, ended: Ended])[]): string {
  const newId = IdGenerator.incrementing();
  const text = ['Feature: Many', ...scenarios.map(([name]) => `Scenario: ${name}`)].join('\n');
  const document = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text);
  const pickles = compile(document, uri, newId);
  const rows: unknown[] = [{ gherkinDocument: { ...document, uri } }, { testRunStarted: { id: 'run' } }];
  for (const [index, compiled] of pickles.entries()) {
    const [, ended] = scenarios[index] as (typeof scenarios)[number];
    const steps = ended.map((_, at) => ({ id: newId(), text: `step ${at + 1}`, astNodeIds: [] }));
    const pickle: Pickle = { ...compiled, steps };
    const testSteps = steps.map(({ id: pickleStepId }) => ({ id: newId(), pickleStepId }));
    const [testCaseId, id] = [newId(), newId()];
    rows.push(
      { pickle },
      { testCase: { id: testCaseId, pickleId: pickle.id, testSteps } },
      { testCaseStarted: { id, testCaseId, attempt: 0 } },
      ...testSteps.map(({ id: testStepId }, at) => ({
        testStepFinished: {
          testCaseStartedId: id,
          testStepId,
          testStepResult: resultOf(ended[at] as Ended[number]),
        },
      })),
      { testCaseFinished: { testCaseStartedId: id, willBeRetried: false } },
    );
  }
  rows.push({ testRunFinished: { testRunStartedId: 'run', success: false } });
  return rows.map((row) => JSON.stringify(row)).join('\n');
}

/** The control characters a table cannot hold: `\r`, `\t` and `\uXXXX`. */
const typed = (text: string): string =>
  text
    .replaceAll('\\r', '\r')
    .replaceAll('\\t', '\t')
    .replace(/\\u([0-9a-f]{4})/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));

const annotationsIn = (world: GateWorld): string[] => {
  const { output } = repository(world);
  assert.ok(output === '' || output.endsWith('\n'), 'the last annotation does not end its line');
  return output.split('\n').slice(0, -1);
};

/** What the runner makes of the message of an annotation. */
const messageOf = (command: string): string =>
  command
    .slice(command.indexOf('::', 2) + 2)
    .replaceAll('%0A', '\n')
    .replaceAll('%25', '%');

Given('the gate cucumber report is absent', function () {
  repository(this).remove(CUCUMBER);
});

Given('the gate cucumber report is the fixture {string} without its end', function (name: string) {
  const text = readFileSync(join(FIXTURES, 'reports', `${name}.ndjson`), 'utf8');
  repository(this).write(CUCUMBER, text.trimEnd().split('\n').slice(0, -1).join('\n'));
});

Given('a report of the scenarios:', function (table: DataTable) {
  const scenarios = table.hashes().map(({ name, steps }): [string, Ended] => {
    const words = (steps as string).match(/[A-Z]+(?:: [a-z]+)?/g) ?? [];
    return [typed(name as string), words.map((word) => word.split(': ') as [string, string?])];
  });
  repository(this).write(CUCUMBER, reportOf(MANY, scenarios));
});

Given('a hook of that run that FAILED with {string}', function (message: string) {
  const rows = repository(this).read(CUCUMBER).split('\n');
  const hook = { id: 'hook', sourceReference: { uri: 'support/hooks.ts', location: { line: 4 } } };
  const run = { testRunStartedId: 'run', id: 'ran', hookId: 'hook' };
  const result = resultOf([TestStepResultStatus.FAILED, message]);
  rows.splice(
    -1,
    0,
    JSON.stringify({ hook }),
    JSON.stringify({ testRunHookStarted: run }),
    JSON.stringify({ testRunHookFinished: { testRunHookStartedId: 'ran', result } }),
  );
  repository(this).write(CUCUMBER, rows.join('\n'));
});

function failed(world: GateWorld, uri: string, errors: readonly string[]): void {
  const scenarios = errors.map((error, index): [string, Ended] => [
    `scenario ${index + 1}`,
    [[TestStepResultStatus.FAILED, error]],
  ]);
  repository(world).write(CUCUMBER, reportOf(uri, scenarios));
  world.state['errors'] = errors;
}

Given('a scenario of the file {string} that failed with {string}', function (uri: string, error: string) {
  failed(this, typed(uri), [typed(error)]);
});

Given(
  'a scenario of the file {string} that failed with lines of {string} letters',
  function (uri: string, list: string) {
    const lines = list.split(', ').flatMap((entry) => {
      const [letters, times = '1'] = entry.split('x').reverse();
      return Array.from({ length: Number(times) }, () => 'z'.repeat(Number(letters)));
    });
    failed(this, uri, [lines.join('\n')]);
  },
);

Given('a report of {int} scenarios that failed', function (count: number) {
  failed(this, MANY, Array<string>(count).fill('no'));
});

Given(
  'a report of {int} scenarios that failed, each with an error of {int} letters',
  function (count: number, letters: number) {
    failed(this, MANY, Array<string>(count).fill('z'.repeat(letters)));
  },
);

Given('the gate repository holds a scenario whose name has {int} letters', function (letters: number) {
  const name = 'z'.repeat(letters);
  repository(this).write('specs/sandbox/long.feature', `Feature: Long\n  Scenario: ${name}\n    Given it\n`);
});

function tell(world: GateWorld, env: NodeJS.ProcessEnv): void {
  const own = repository(world);
  own.output = '';
  tellFailures(own.workspace(), env, { write: (text) => (own.output += text) });
}

When('the failures of this part of the suite are told', function () {
  tell(this, { GITHUB_STEP_SUMMARY: repository(this).path('summary.md') });
});

When('the command that tells them runs in the admitted process of the job', function () {
  const own = repository(this);
  const env: NodeJS.ProcessEnv = {
    ...own.admittedEnvironment(),
    GITHUB_STEP_SUMMARY: own.path('summary.md'),
  };
  own.output = '';
  const stdout = { write: (text: string) => (own.output += text) };
  const report = join(env.ARCHITECT_OS_RUN_DIR as string, CUCUMBER);
  mkdirSync(join(report, '..'), { recursive: true, mode: 0o700 });
  renameSync(own.path(CUCUMBER), report);
  assert.equal(tellFailuresOf({ cwd: () => own.dir, env, stdout }), 0);
  own.write(FAILURES, readFileSync(join(env.ARCHITECT_OS_RUN_DIR as string, FAILURES), 'utf8'));
});

When(
  /^the failures of this part of the suite are told with the step summary (unset|empty)$/,
  function (summary: string) {
    tell(this, summary === 'empty' ? { GITHUB_STEP_SUMMARY: '' } : {});
  },
);

Then('the summary of the step is the file {string}', function (file: string) {
  assert.equal(repository(this).read('summary.md'), repository(this).read(file));
});

Then('the summary of the step is the file {string}, which reads:', function (file: string, text: string) {
  assert.equal(repository(this).read(file), `${text}\n`);
  assert.equal(repository(this).read('summary.md'), `${text}\n`);
});

Then(
  'the summary of the step stops at a line before 1 MiB and says that the rest is in {string}',
  function (file: string) {
    const summary = repository(this).read('summary.md');
    const rest = `\nUn résumé contient 1 Mio : la suite est dans ${file}, dans l’artefact de ce job.\n`;
    assert.ok(Buffer.byteLength(summary) <= MIB, String(Buffer.byteLength(summary)));
    assert.ok(summary.endsWith(`\n${rest}`), summary.slice(-200));
    const kept = summary.slice(0, -rest.length);
    const whole = repository(this).read(file);
    assert.ok(whole.startsWith(kept));
    const next = whole.slice(kept.length).split('\n')[0] as string;
    assert.ok(Buffer.byteLength(kept + next + '\n' + rest) > MIB, 'another line had room');
  },
);

Then('the file {string} names each of the {int} scenarios twice, with its error', function (file, count) {
  const lines = repository(this)
    .read(file as string)
    .split('\n');
  const errors = this.state['errors'] as string[];
  const place = (index: number) => `    ${MANY}:${index + 2} scenario ${index + 1}`;
  assert.equal(errors.length, count);
  assert.deepEqual(
    lines.filter((line) => line.startsWith(`    ${MANY}`)),
    [...errors.map((_, index) => place(index)), ...errors.map((_, index) => place(index))],
  );
  assert.equal(lines.filter((line) => line === `      ${errors[0]}`).length, count);
});

Then('the text of the failures holds the lines {string}', function (text: string) {
  const lines = typed(text)
    .split('\n')
    .map((line) => `      ${line}`);
  assert.ok(
    repository(this)
      .read(FAILURES)
      .includes(`\n${lines.join('\n')}\n`),
    repository(this).read(FAILURES),
  );
});

Then('the text of the failures holds each line of the error', function () {
  const [error] = this.state['errors'] as [string];
  const lines = error.split('\n').map((line) => `      ${line}`);
  assert.ok(
    repository(this)
      .read(FAILURES)
      .endsWith(`\n${lines.join('\n')}\n`),
  );
});

Then('no annotation is written', function () {
  assert.equal(repository(this).output, '');
});

Then('the annotations are:', function (text: string) {
  assert.deepEqual(annotationsIn(this), text.split('\n'));
});

Then('{int} annotations are written', function (count: number) {
  assert.equal(annotationsIn(this).length, count);
});

Then('the last annotation is {string}', function (text: string) {
  assert.equal(annotationsIn(this).at(-1), text);
});

Then('the annotation {int} is {string}', function (number: number, text: string) {
  assert.equal(annotationsIn(this)[number - 1], text);
});

Then('the annotation {int} starts with {string}', function (number: number, text: string) {
  const found = String(annotationsIn(this)[number - 1]);
  assert.ok(found.startsWith(text), found);
});

Then('the annotation {int} ends with {string}', function (number: number, text: string) {
  const found = String(annotationsIn(this)[number - 1]);
  assert.ok(found.endsWith(` : FAILED%0A${typed(text)}`), found);
});

Then(
  'the message of the annotation {int} is {int} bytes long and ends with {string}',
  function (number: number, bytes: number, end: string) {
    const message = messageOf(annotationsIn(this)[number - 1] as string);
    assert.equal(Buffer.byteLength(message), bytes);
    assert.ok(message.endsWith(end), message.slice(-80));
  },
);
