import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { answerOf, isEntry, outcomeOf, readAnswer, run, verdictOf } from '../../src/change-check.js';
import type { ChangeFacts } from '../../src/step-change.js';
import { Given, ROOT, Then, When } from './helpers.js';

const facts: ChangeFacts = {
  start: '',
  tree: '',
  files: [],
  deadline: 0,
  modules: join(ROOT, 'node_modules'),
  outputBytes: 0,
};
Given('the committed table of the checks', function () {
  this.state['checkTable'] = readFileSync(join(ROOT, 'rattle/tables/change_check.tsv'), 'utf8').split('\n');
});

Then('every scenario row is returned for the observations it names', function () {
  const rows = this.state['checkTable'] as string[];
  const [header, ...data] = rows
    .filter((line) => line.startsWith('scenario\t'))
    .map((row) => row.split('\t'));
  const keys = header!.slice(1, -1);
  assert.equal(data.length, 128);
  const found = new Set<string>();
  for (const row of data) {
    const cells = row.slice(1, -1);
    found.add(cells.join(''));
    // The minimal facts are supplied in reverse order. Construction order must not affect the result.
    const observed = Object.fromEntries(
      keys
        .map((name, index) => [name, cells[index] === '1'] as const)
        .filter(([, yes]) => yes)
        .reverse(),
    );
    assert.equal(verdictOf(facts, observed), row.at(-1), cells.join(''));
  }
  assert.equal(found.size, data.length);
});

Then('every check row is returned for the outcomes it names', function () {
  const rows = this.state['checkTable'] as string[];
  const data = rows.filter((line) => /^check\t[01]\t/.test(line));
  assert.equal(data.length, 4);
  for (const line of data) {
    const [, refuses, unseen, expected] = line.split('\t');
    const observed: Parameters<typeof outcomeOf>[1] = [
      ...(refuses === '1' ? ['refuses' as const] : []),
      ...(unseen === '1' ? ['not_established' as const] : []),
      'holds',
      'told',
    ];
    assert.equal(outcomeOf(facts, observed), expected);
  }
});

Then('the reader refuses an unknown section of the table', function () {
  assert.throws(() => answerOf(facts, 'absent', { passes: false }));
});

Then('the reader refuses a question with an incompatible column', function () {
  assert.throws(() => answerOf(facts, 'check', { unrelated: false, one_is_unseen: false }));
});

Then('the reader refuses a question naming otherwise valid columns in the wrong order', function () {
  assert.throws(() => answerOf(facts, 'check', { one_is_unseen: false, one_refuses: false }));
});

Given('the check entry file {string}', function (file: string) {
  this.state['checkEntryFile'] = file;
});

Then('the check identifies the file as {string}', function (kind: string) {
  assert.equal(isEntry(this.state['checkEntryFile'] as string), kind === 'entry');
});

Given('a temporary folder reserved for a recorded command', function () {
  const folder = mkdtempSync(join(tmpdir(), 'check-fact-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  this.state['checkFactFolder'] = folder;
});

When('a benign command prints its message and exits', function () {
  const folder = this.state['checkFactFolder'] as string;
  this.state['checkFactRun'] = run(
    { folder, worktree: folder, now: Date.now, start: spawnSync },
    folder,
    [process.execPath, '-e', 'console.log("fixture finished")'],
    Date.now() + 30_000,
  );
});

Then('the check records a successful command, the printed message and a nonempty disk probe', function () {
  const result = this.state['checkFactRun'] as ReturnType<typeof run>;
  assert.equal(result.code, 0);
  assert.equal(result.said, 'fixture finished\n');
  const folder = this.state['checkFactFolder'] as string;
  const [written] = readdirSync(folder);
  assert.equal(readdirSync(folder).length, 1);
  assert.ok(statSync(join(folder, written!, 'room')).size > 0);
});

Given(
  'an ordinary two-column observation table that records only the outcome of both facts false',
  function () {
    this.state['sampleObservations'] = 'sample\tleft\tright\tanswer\nsample\t0\t0\tnot observed\n';
  },
);

Then('the reader can retrieve that recorded observation', function () {
  const table = this.state['sampleObservations'] as string;
  assert.equal(readAnswer(table, 'sample', { left: false, right: false }), 'not observed');
});

Then('the reader refuses a different combination with the same valid columns', function () {
  const table = this.state['sampleObservations'] as string;
  assert.throws(() => readAnswer(table, 'sample', { left: true, right: false }));
});
