import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { DataTable } from '@cucumber/cucumber';
import { allSelectedPassed, featureOf, pairScenarios, readRecord } from '../../src/change-check.js';
import { Given, Then, ROOT, type SandboxWorld } from './helpers.js';

const parse = (path: string, text: string) => featureOf({ modules: join(ROOT, 'node_modules') }, path, text);
const parsed = (world: SandboxWorld) => world.state['parsedChange'] as ReturnType<typeof parse>;
const stepTexts = (encoded: string) =>
  (JSON.parse(encoded) as [string, unknown][]).map(([text]) => text).join(', ');

Then(
  'the summary must match the selected scenarios and steps even with colours and Windows line endings',
  function () {
    const duration = '0m00.001s (executing steps: 0m00.001s)';
    const one = ['1 scenario (1 passed)', '1 step (1 passed)', duration].join('\n');
    assert.equal(allSelectedPassed(one + '\n', 1, 1), true);
    assert.equal(allSelectedPassed('Preparing 1 scenario and 1 step.\n' + one, 1, 1), true);
    const many = ['2 scenarios (\x1b[32m2 passed\x1b[39m)', '12 steps (12 passed)', duration].join('\r\n');
    assert.equal(allSelectedPassed(many + '\r\n', 2, 12), true);
    assert.equal(allSelectedPassed(one, 2, 1), false);
    assert.equal(allSelectedPassed(one, 1, 2), false);
    for (const extra of ['1 scenario (1 failed)', '1 step (1 skipped)', '10 steps (10 failed)'])
      assert.equal(allSelectedPassed(extra + '\n' + one, 1, 1), false, extra);
    assert.equal(allSelectedPassed(one.replace(duration, 'interrupted'), 1, 1), false);
    assert.equal(allSelectedPassed(one.replace('1 step (1 passed)', '1 step (1 pending)'), 1, 1), false);
    assert.equal(allSelectedPassed(one + '\nmore output', 1, 1), false);
  },
);

Given('this ordinary feature for the change reader:', function (text: string) {
  this.state['parsedChange'] = parse('features/ordinary.feature', text);
});

Then('the parsed cases and their own step texts are:', function (table: DataTable) {
  assert.equal(parsed(this).fault, undefined);
  assert.deepEqual(
    parsed(this).scenarios.map(({ title, steps, own }) => ({
      title,
      all: stepTexts(steps),
      own: stepTexts(own),
    })),
    table.hashes(),
  );
});

Then('the two example cases have different line identities and arguments', function () {
  const [, one, two] = parsed(this).scenarios;
  assert.ok(one && two);
  assert.notEqual(one.line, two.line);
  assert.notEqual(one.own, two.own);
  assert.ok(one.own.includes('"one"'));
  assert.ok(two.own.includes('"two"'));
});

Given('the ordinary feature is at {string} with tag {string}', function (path: string, tag: string) {
  const tags = tag === 'none' ? '' : tag + '\n';
  this.state['parsedChange'] = parse(
    path,
    tags + 'Feature: Example\n  Scenario: one\n    Given ordinary setup\n',
  );
});

Then(
  'its one case has status {string} with a reason containing {string}',
  function (status: string, reason: string) {
    const cases = parsed(this).scenarios;
    assert.equal(cases.length, 1);
    assert.equal(cases[0]?.result?.status, status);
    assert.ok(cases[0]?.result?.why.includes(reason));
  },
);

Given('prior and current scenarios with changes to a title, a file and a background', function () {
  const specimen = (path: string, title: string, own: string, steps = own) => ({
    path,
    title,
    line: 1,
    steps,
    own,
  });
  const previous = [
    specimen('features/local.feature', 'same-file', 'ordinary', 'old background; ordinary'),
    specimen('features/old.feature', 'moved', 'hello'),
    specimen('features/edited.feature', 'edited', 'old'),
    specimen('features/elsewhere.feature', 'edited', 'different'),
    specimen('features/edited.feature', 'other-title', 'different'),
    specimen('features/wrong-name.feature', 'unrelated', 'hello'),
    specimen('features/other-content.feature', 'moved', 'wrong content'),
  ];
  const current = [
    specimen('features/local.feature', 'same-file', 'ordinary', 'new background; ordinary'),
    specimen('features/new.feature', 'moved', 'hello'),
    specimen('features/other.feature', 'moved', 'hello'),
    specimen('features/edited.feature', 'edited', 'new'),
  ];
  this.state['matchedChange'] = pairScenarios(previous, current);
});

const matched = (world: SandboxWorld) => world.state['matchedChange'] as ReturnType<typeof pairScenarios>;
const named = ({ path, title }: { path: string; title: string }) => [path, title];

Then('the matcher keeps the moved and background-only cases without reusing a prior case', function () {
  assert.deepEqual(
    matched(this).kept.map(({ now, then }) => [named(now), named(then)]),
    [
      [
        ['features/local.feature', 'same-file'],
        ['features/local.feature', 'same-file'],
      ],
      [
        ['features/new.feature', 'moved'],
        ['features/old.feature', 'moved'],
      ],
    ],
  );
  assert.ok(matched(this).added.some(({ path }) => path === 'features/other.feature'));
});

Then('the edited case is an addition but not a removal', function () {
  assert.ok(
    matched(this).added.some(({ path, title }) => path === 'features/edited.feature' && title === 'edited'),
  );
  assert.ok(
    !matched(this).removed.some(
      ({ path, title }) => path === 'features/edited.feature' && title === 'edited',
    ),
  );
});

Then('cases with only the title or only the file in common remain removals', function () {
  assert.deepEqual(matched(this).removed.map(named), [
    ['features/elsewhere.feature', 'edited'],
    ['features/edited.feature', 'other-title'],
    ['features/wrong-name.feature', 'unrelated'],
    ['features/other-content.feature', 'moved'],
  ]);
});

Given('a recording of two successful steps in two different cases with one active', function () {
  const folder = mkdtempSync(join(tmpdir(), 'change-reader-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'observed.ndjson');
  const scenario = (id: string, line: number) => [
    { pickle: { id, uri: 'features/demo.feature', location: { line } } },
    { testCase: { id: id + '-case', pickleId: id } },
    {
      testCaseStarted: {
        testCaseId: id + '-case',
        timestamp: { seconds: 43, nanos: line * 1000000 },
      },
    },
    { testStepFinished: { testStepResult: { status: 'PASSED' } } },
  ];
  const messages = [
    { testRunStarted: { id: 'run' } },
    ...scenario('a', 2),
    { testCaseFinished: {} },
    ...scenario('b', 4),
  ];
  writeFileSync(file, messages.map((message) => JSON.stringify(message) + '\n').join(''));
  this.state['parsedRecord'] = readRecord(file, folder);
});

const record = (world: SandboxWorld) => world.state['parsedRecord'] as ReturnType<typeof readRecord>;

Then('the reader retains the completed case and the active case with its start time', function () {
  const observed = record(this);
  assert.equal(observed.results.size, 1);
  const [key, result] = [...observed.results.entries()][0]!;
  assert.deepEqual(JSON.parse(key), ['features/demo.feature', 2]);
  assert.equal(result.status, 'passed');
  assert.ok(result.why.includes('observed'));
  assert.deepEqual(JSON.parse(observed.current!.key), ['features/demo.feature', 4]);
  assert.equal(observed.current!.startedAt, 43004);
  assert.equal(observed.current!.result.status, 'passed');
});

Then('neither case establishes an overall successful run without a terminal result', function () {
  assert.equal(record(this).success, undefined);
});
