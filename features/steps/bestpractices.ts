import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import { CRITERIA, bestPracticesRefusals } from '../support/bestpractices.js';
import type { ArchitectWorld } from '../support/world.js';

// The scenarios of features/repository/bestpractices.feature: the committed answers, and copies broken one way each.

const ANSWERS = '.bestpractices.json';

function tracked(): string[] {
  const env = { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, env, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path !== '');
}

function refusals(world: ArchitectWorld): string[] {
  return bestPracticesRefusals(stored<string>(world, 'answers'), tracked());
}

function edit(world: ArchitectWorld, change: (answers: Record<string, unknown>) => void): void {
  const answers = JSON.parse(stored<string>(world, 'answers')) as Record<string, unknown>;
  change(answers);
  world.state['answers'] = JSON.stringify(answers);
}

Given('the committed .bestpractices.json', function () {
  this.state['answers'] = readFileSync(join(ROOT, ANSWERS), 'utf8');
});

When('the answer {string} is set to {string}', function (key: string, value: string) {
  edit(this, (answers) => {
    answers[key] = value;
  });
});

When('the answer {string} is removed', function (key: string) {
  edit(this, (answers) => {
    assert.ok(key in answers, `${key} is answered`);
    delete answers[key];
  });
});

When('the answers are cut after their first {int} characters', function (length: number) {
  this.state['answers'] = stored<string>(this, 'answers').slice(0, length);
});

Then('the .bestpractices.json is accepted', function () {
  assert.deepEqual(refusals(this), []);
});

Then('it answers {int} criteria', function (count: number) {
  assert.equal(CRITERIA.length, count);
});

Then('the .bestpractices.json is refused: {string}', function (refusal: string) {
  assert.deepEqual(refusals(this), [refusal]);
});
