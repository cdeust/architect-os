import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gitFixture, type GitFixture } from './git-fixture.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

const RESULTS = 'packages/sandbox/specimens/results.jsonl';

/** A replay line as the command writes it: one JSON object, then a line feed. The fields matter not here. */
const replay = (observed: string) =>
  JSON.stringify({ specimen: 'review-anchor', state: 'replayed', observed: { verdict: observed } }) + '\n';
const HEADER = JSON.stringify({ description: 'replays' }) + '\n';

interface Scene {
  fixture: GitFixture;
  parent: string;
  head?: string;
}

const scene = (world: DeliverWorld) => world.state['specimenResults'] as Scene;

function commit(fixture: GitFixture, text: string, message: string): string {
  const path = join(fixture.work, RESULTS);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  fixture.git(fixture.work, 'add', RESULTS);
  fixture.git(fixture.work, 'commit', '--quiet', '--message', message);
  return fixture.git(fixture.work, 'rev-parse', 'HEAD').trim();
}

Then('the committed deliver config keeps append-only exactly {string}', function (paths: string) {
  const raw = (this.state['deliverConfig'] as { raw: { appendOnly: string[] } }).raw;
  assert.deepEqual(raw.appendOnly, paths.split(', '));
});

Given('a git repository whose replays of the specimens hold a header and one replay', function () {
  const fixture = gitFixture(this);
  fixture.git(fixture.work, 'switch', '--quiet', '--orphan', 'replays');
  const parent = commit(fixture, HEADER + replay('refuse'), 'p0');
  this.state['specimenResults'] = { fixture, parent } satisfies Scene;
});

const CHANGES: Record<string, (text: string) => string> = {
  'appends a replay': (text) => text + replay('pass'),
  'appends two replays': (text) => text + replay('pass') + replay('refuse'),
  'rewrites the observation of the replay': () => HEADER + replay('pass'),
  'removes the replay': () => HEADER,
  'rewrites the replay and appends another': () => HEADER + replay('pass') + replay('accept'),
};

When(/^a commit (appends .+|rewrites .+|removes .+)$/, function (this: DeliverWorld, change: string) {
  const { fixture } = scene(this);
  const before = readFileSync(join(fixture.work, RESULTS), 'utf8');
  scene(this).head = commit(fixture, CHANGES[change]!(before), 'h1');
});

Then(
  'the git adapter counts {int} line removed from the replays between the two commits',
  function (deleted: number) {
    const { fixture, parent, head } = scene(this);
    assert.equal(fixture.repository.deletedLines(parent, head!, RESULTS), deleted);
  },
);
