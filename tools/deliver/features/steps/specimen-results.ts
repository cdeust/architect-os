import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { onlyAppended } from '../../src/domain/append-only.js';
import type { Repository } from '../../src/domain/ports.js';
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

function appendOnlyHeld(repository: Repository, base: string, head: string, path: string): boolean {
  if (repository.committedEntries(head, path).some((found) => !found.regular)) return false;
  return repository
    .committedEntries(base, path)
    .every((found) =>
      onlyAppended(repository.committedFile(base, found.path), repository.committedFile(head, found.path)),
    );
}

function commit(fixture: GitFixture, text: string, message: string): string {
  const path = join(fixture.work, RESULTS);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  fixture.git(fixture.work, 'add', RESULTS);
  fixture.git(fixture.work, 'commit', '--quiet', '--message', message);
  return fixture.git(fixture.work, 'rev-parse', 'HEAD').trim();
}

Then('the committed target description keeps append-only exactly {string}', function (paths: string) {
  const raw = (this.state['targetDescription'] as { raw: { appendOnly: string[] } }).raw;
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
  'inserts a line before the replay': () => HEADER + replay('inserted') + replay('refuse'),
};

When(
  /^a commit (appends .+|rewrites .+|removes .+|inserts .+)$/,
  function (this: DeliverWorld, change: string) {
    const { fixture } = scene(this);
    const before = readFileSync(join(fixture.work, RESULTS), 'utf8');
    scene(this).head = commit(fixture, CHANGES[change]!(before), 'h1');
  },
);

Then(
  /^the append-only check over the git adapter judges the replays (accepted|refused)$/,
  function (this: DeliverWorld, outcome: string) {
    const { fixture, parent, head } = scene(this);
    assert.equal(appendOnlyHeld(fixture.repository, parent, head!, RESULTS), outcome === 'accepted');
  },
);

const EVIDENCE = 'packages/sandbox/specimens/evidence';

function commitFiles(
  fixture: GitFixture,
  files: Record<string, string | Buffer | null>,
  message: string,
): string {
  for (const [name, content] of Object.entries(files)) {
    const path = join(fixture.work, EVIDENCE, name);
    if (content === null) {
      fixture.git(fixture.work, 'rm', '--quiet', join(EVIDENCE, name));
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    fixture.git(fixture.work, 'add', join(EVIDENCE, name));
  }
  fixture.git(fixture.work, 'commit', '--quiet', '--message', message);
  return fixture.git(fixture.work, 'rev-parse', 'HEAD').trim();
}

Given('a git repository whose evidence folder holds two evidence files', function () {
  const fixture = gitFixture(this);
  fixture.git(fixture.work, 'switch', '--quiet', '--orphan', 'evidence');
  const parent = commitFiles(fixture, { 'r1.a.m.json': '{"a":1}\n', 'r2.a.m.json': '{"a":2}\n' }, 'p0');
  this.state['specimenResults'] = { fixture, parent } satisfies Scene;
});

const EVIDENCE_CHANGES: Record<string, Record<string, string | Buffer | null>> = {
  'adds a third file': { 'r3.a.m.json': '{"a":3}\n' },
  'rewrites the first file': { 'r1.a.m.json': '{"a":9}\n' },
  'rewrites the second file': { 'r2.a.m.json': '{"a":9}\n' },
  'rewrites both files': { 'r1.a.m.json': '{"a":8}\n', 'r2.a.m.json': '{"a":9}\n' },
  'removes the second file': { 'r2.a.m.json': null },
  'replaces the first file by a binary': {
    'r1.a.m.json': Buffer.from([0, 1, 2]),
    'r2.a.m.json': '{"a":9}\n',
  },
};

When(/^a commit to the evidence (.+)$/, function (this: DeliverWorld, change: string) {
  const { fixture } = scene(this);
  scene(this).head = commitFiles(fixture, EVIDENCE_CHANGES[change]!, 'h1');
});

Then(
  /^the append-only check over the git adapter judges the evidence folder (accepted|refused)$/,
  function (this: DeliverWorld, outcome: string) {
    const { fixture, parent, head } = scene(this);
    assert.equal(appendOnlyHeld(fixture.repository, parent, head!, EVIDENCE), outcome === 'accepted');
  },
);
