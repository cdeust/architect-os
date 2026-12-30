import assert from 'node:assert/strict';
import { STEP_REPORT_PATH } from './record-fixture.js';
import { at, entryOf, scene, WORK, written } from './fork-sequence.js';
import { InMemoryLog } from '../../src/infrastructure/in-memory-log.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

// What a scenario of fork-sequence.feature changes in the world of the delivery, and what it then finds.

Given('the destination remote is read from {string}', function (address: string) {
  scene(this).repository.reading = [address];
});

Given('the forge names the destination {string}', function (name: string) {
  scene(this).forge.canonical = name;
});

Given('the fork remote is pushed to {string}', function (address: string) {
  scene(this).head.addresses = [address];
});

Given('the forge knows no fork', function () {
  scene(this).forge.facts = undefined;
});

Given('the forge says the fork is {string} of {string}', function (name: string, parent: string) {
  scene(this).forge.facts = { name, forkOf: [parent], push: true };
});

Given('the account cannot push to the fork', function () {
  const { forge } = scene(this);
  forge.facts = { ...forge.facts!, push: false };
});

Given('git reaches no fork that authenticates it', function () {
  scene(this).head.unreachable = true;
});

Given('the destination has no branch {string}', function (branch: string) {
  scene(this).repository.remotes.delete(branch);
});

Given('the branch {string} of the fork is at another commit', function (branch: string) {
  scene(this).head.remotes.set(branch, at('other'));
});

Given("the maintainer's commit holds {string}", function (path: string) {
  const { repository } = scene(this);
  for (const name of ['base', 'ledger', 'reviewed'])
    repository.files.set(`${at(name)} ${path}`, Buffer.from('theirs'));
});

Given('the assembly adds {string}', function (path: string) {
  scene(this).assembly.adding = path;
});

Given('the assembly also follows {string}', function (name: string) {
  scene(this).assembly.following = at(name);
});

Given('the step also wrote {string}', function (path: string) {
  scene(this).repository.files.set(`${at('reviewed')} ${path}`, Buffer.from('x'));
});

Given('the step changed nothing outside our folders', function () {
  const { files } = scene(this).repository;
  files.set(`${at('reviewed')} src/fix.ts`, files.get(`${at('base')} src/fix.ts`)!);
  files.delete(`${at('reviewed')} test/fix.test.ts`);
});

Given('the ledger commit also changes {string}', function (path: string) {
  scene(this).repository.files.set(`${at('ledger')} ${path}`, Buffer.from('x'));
});

Given('the ledger commit also follows {string}', function (name: string) {
  scene(this).repository.link(at(name), at('ledger'));
});

Given("the destination does not hold the maintainer's commit", function () {
  scene(this).repository.remotes.set('main', at('other'));
});

Given('the start of the step is not found', function () {
  scene(this).origin = undefined;
});

Given('the report of the step was changed', function () {
  scene(this).repository.files.set(`${at('reviewed')} ${STEP_REPORT_PATH}`, Buffer.from('other'));
});

Given('the worktree of the step changed', function () {
  scene(this).repository.touch();
});

Given('the check {string} fails on the published commit', function (name: string) {
  scene(this).replay.failing.add(name);
});

Then('the operator was asked nothing', function () {
  assert.deepEqual(scene(this).operator.pages, []);
});

Given('the operator does not confirm', function () {
  scene(this).operator.agrees = false;
});

Given('the fork remote is pushed to {string} once the operator confirms', function (address: string) {
  const s = scene(this);
  s.operator.reading = () => void (s.head.addresses = [address]);
});

Given(
  'the branch {string} of the fork is created at another commit once the operator confirms',
  function (branch: string) {
    const s = scene(this);
    s.operator.reading = () => void s.head.remotes.set(branch, at('other'));
  },
);

Then('the branch {string} of the fork is still at that commit', function (branch: string) {
  const { head, forge } = scene(this);
  assert.equal(head.remotes.get(branch), at('other'));
  assert.deepEqual(forge.requests, []);
});

Given('the forge of the destination refuses every new pull request', function () {
  scene(this).forge.refusing = 'refused';
});

Given(
  /^the delivery from the fork is interrupted (before|after) the (push|pull request)$/,
  function (this: DeliverWorld, when: 'before' | 'after', act: string) {
    const { head, forge } = scene(this);
    if (act === 'push') head.interrupting = { act: 'push', branch: WORK, when };
    else forge.interrupting = when;
  },
);

Then('the delivery from the fork ends "delivered", having resumed {int} effects', function (count: number) {
  const entry = entryOf(this);
  assert.equal(entry.outcome, 'delivered', String(entry.reason));
  assert.equal(entry.resumed, count);
});

When('the interrupted delivery was of another admission of the step', function () {
  const s = scene(this);
  const [left] = s.log.intents;
  s.log = new InMemoryLog(s.journal);
  s.log.intend({ ...left!, admission: '7'.repeat(64) });
});

Then(
  'the delivery from the fork ends "delivered", having superseded {int} effects',
  function (count: number) {
    const entry = entryOf(this);
    assert.equal(entry.outcome, 'delivered', String(entry.reason));
    assert.deepEqual([entry.resumed, entry.superseded], [undefined, count]);
  },
);

Then('the destination has 1 pull request, from the published commit', function () {
  const s = scene(this);
  assert.equal(s.forge.pulls.length, 1);
  assert.equal(s.head.remotes.get(WORK), written(s).at(-1));
  assert.equal(written(s).length, 1);
});
