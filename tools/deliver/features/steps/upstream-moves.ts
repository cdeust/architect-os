import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Given, Then, type DeliverWorld } from './support.js';
import { content } from './their-version.js';
import { build, scene } from './upstream-command.js';
import { real, shareEntries } from './upstream-history.js';

// The two commands of upstream-branch.yml when the maintainer changed a file of the change too
// (features/upstream-command.feature).

const lines = (words: string): string => content(words) as string;

Given(
  'the merge of the Build changes {string} from {string} to {string}, and the maintainer to {string}',
  function (path: string, before: string, after: string, theirs: string) {
    const { shared, merged, moved } = scene(this);
    shared[path] = lines(before);
    merged[path] = lines(after);
    moved[path] = lines(theirs);
  },
);

Given('the maintainer now has {string} in {string}', function (words: string, path: string) {
  const { git, writer, hashOf, record, setUpstream } = real(this);
  git(writer, 'checkout', '--quiet', '--detach', hashOf('theirs'));
  writeFileSync(join(writer, path), lines(words));
  // The target does not hold it: the job asks the maintainer.
  record('next', 'alone');
  setUpstream('next');
});

Given('the maintainer now has a file whose name is written in latin1, {string}', function (name: string) {
  const h = build(this);
  const blob = h.git(h.writer, 'rev-parse', `${h.hashOf('theirs')}:theirs.md`).trim();
  shareEntries(h, 'odd', 'theirs', `100644 blob ${blob}\t${name}\0`, 'alone');
  h.setUpstream('odd');
});

Then(
  'the commit follows {string} of the maintainer, and holds {string} in {string}',
  function (label: string, words: string, path: string) {
    const { git, work, hashOf } = real(this);
    const commit = scene(this).tested['<commit>']!;
    assert.equal(git(work, 'rev-parse', `${commit}^`).trim(), hashOf(label));
    assert.equal(git(work, 'show', `${commit}:${path}`), lines(words));
  },
);

const summaryOf = (world: DeliverWorld): string =>
  scene(world).summary.replace(scene(world).tested['<commit>']!, '<commit>');

Then('the summary of the job is:', function (expected: string) {
  assert.equal(summaryOf(this), `${expected}\n`);
});

Then('the pull request 7 received a text that says {string}', function (text: string) {
  const calls = readFileSync(`${scene(this).answers}.argv`, 'utf8')
    .trimEnd()
    .split('\n');
  const written = calls.map((line) => JSON.parse(line) as string[]).filter((argv) => argv.includes('POST'));
  assert.equal(written.length, 1);
  const said = written[0]!.at(-1)!;
  assert.ok(said.includes(text), said);
});
