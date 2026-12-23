// Where the host finds a line a review cites (review-citation-trees.feature; journal, §287): in the worktree the build
// left, or at the commit the build started from, read from the object store of a real repository.
import assert from 'node:assert/strict';
import { rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { citedPlaces, textFiles, type CitedTrees, type SourceFiles } from '../../src/cited-trees.js';
import { committedFiles } from '../../src/committed-source.js';
import type { CodeProcess } from '../../src/code-tool.js';
import { stepDependencies } from '../../src/step-tool.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';
import { fixtureGit, throwawayRepository } from './pass-repository.js';
import {
  playedStep,
  startingCommit,
  startingCommitUnreadable,
  stepsPrepared,
  stepStderr,
} from './step-tool.js';

Given('the commit the build started from holds the file {string}:', function (path: string, text: string) {
  startingCommit(this).files.set(path, text + '\n');
});

/** A text of the scenarios: `{lf}` a line feed, `{esc}` an escape, `{<n> x}` the letter x n times. */
const spelled = (text: string): string =>
  text
    .replaceAll('{lf}', '\n')
    .replaceAll('{esc}', '\u001b')
    .replace(/\{(\d+) x\}/g, (_mark, count: string) => 'x'.repeat(Number(count)));

Given('git cannot list the commit the build started from, saying {string}', function (said: string) {
  startingCommitUnreadable(this, spelled(said));
});

Then('the step stderr refuses the starting commit with {string}', function (said: string) {
  assert.equal(stepStderr(this), `architect-os step: STEP_START_COMMIT_UNREADABLE: "${spelled(said)}"\n`);
});

Then('the folder of the steps was not prepared', function () {
  assert.equal(stepsPrepared(this), false);
});

Then('the step read the cited lines at the commit of its fingerprint, and at no other', function () {
  const { asked, fingerprint } = startingCommit(this);
  assert.ok(asked.length > 0, 'the step never read the commit the build started from');
  assert.deepEqual([...new Set(asked)], [fingerprint]);
});

Then('the published report holds the line {string}', function (line: string) {
  const report = [...playedStep(this).published.values()][0]!['report.md']!;
  assert.ok(report.split('\n').includes(line), report);
});

Then('the published report shows {string} under {string}', function (cited: string, label: string) {
  const report = [...playedStep(this).published.values()][0]!['report.md']!;
  const lines = report.split('\n');
  const at = lines.findIndex((line) => line.trim() === cited);
  assert.ok(at > 0, report);
  // The label of a finding stands on the last line of the host before its block, an empty line between.
  assert.equal(
    lines
      .slice(0, at)
      .filter((line) => line !== '')
      .at(-1),
    label,
    report,
  );
});

/** A throwaway repository, and the commit whose files the worktree then changes. */
interface Committed {
  readonly root: string;
  readonly commit: string;
}

const committed = (world: SandboxWorld) => stored<Committed>(world, 'committedSource');

/** A throwaway repository whose second commit holds `write`'s file at `path`, which the worktree then changes. */
function commitFile(world: SandboxWorld, path: string, write: (file: string) => void): void {
  const root = throwawayRepository(world, 'step/demo', ['a.txt']);
  write(join(root, path));
  fixtureGit(root, 'add', '-A');
  fixtureGit(root, 'commit', '-q', '-m', 'second');
  const commit = fixtureGit(root, 'rev-parse', 'HEAD');
  rmSync(join(root, path));
  writeFileSync(join(root, path), 'changed in the worktree\n');
  world.state['committedSource'] = { root, commit } satisfies Committed;
}

Given(
  'a repository whose commit holds {string} with the text {string}, which the worktree then changes',
  function (path: string, text: string) {
    commitFile(this, path, (file) => writeFileSync(file, text.replaceAll('\\n', '\n')));
  },
);

Given(
  'a repository whose commit holds {string} with the bytes {string}',
  function (path: string, hex: string) {
    commitFile(this, path, (file) => writeFileSync(file, Buffer.from(hex, 'hex')));
  },
);

Given('a repository whose commit holds {string} as a submodule', function (path: string) {
  commitFile(this, 'a.txt', (file) => writeFileSync(file, 'kept\n'));
  const { root } = committed(this);
  // A submodule is a tree entry of mode 160000 that names a commit of another repository.
  const commit = fixtureGit(root, 'rev-parse', 'HEAD');
  fixtureGit(root, 'update-index', '--add', '--cacheinfo', `160000,${commit},${path}`);
  fixtureGit(root, 'commit', '-q', '-m', 'submodule');
  this.state['committedSource'] = { root, commit: fixtureGit(root, 'rev-parse', 'HEAD') } satisfies Committed;
});

Given(
  'a repository whose commit holds {string} as a link to {string}',
  function (path: string, target: string) {
    commitFile(this, path, (file) => symlinkSync(target, file));
  },
);

/** The text a citation reads of a file, `undefined` when it leads to none, or to one that is not text. */
const textOf = (files: SourceFiles, path: string): string | undefined => {
  const file = files.file(path);
  const pieces = file === undefined ? undefined : files.pieces(file);
  return pieces && Buffer.concat([...pieces]).toString();
};

When(
  'the host reads {string} at that commit, with a bound of {int} bytes',
  function (path: string, max: number) {
    const { root, commit } = committed(this);
    this.state['committedText'] = textOf(committedFiles(root, commit, max), path);
  },
);

Then('it reads the text {string}', function (text: string) {
  assert.equal(this.state['committedText'], text.replaceAll('\\n', '\n').replaceAll('{bom}', '\ufeff'));
});

Then('it reads nothing', function () {
  assert.equal(this.state['committedText'], undefined);
});

When(
  'the real step dependencies of a process running in that repository read {string} at that commit',
  function (path: string) {
    const { root, commit } = committed(this);
    // Step runs in a worktree linked to the repository (`rootOf`), whose objects it shares.
    const linked = join(root, '.claude', 'worktrees', 'step');
    fixtureGit(root, 'worktree', 'add', '-q', '--detach', linked, 'HEAD');
    writeFileSync(join(linked, path), 'changed in the linked worktree\n');
    // The worktree then moves on: its `HEAD` is no longer the commit asked for.
    fixtureGit(linked, 'commit', '-q', '-a', '-m', 'third');
    const proc = {
      argv: ['node', 'step.ts', '/a/b'],
      env: {},
      cwd: () => linked,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    } as unknown as CodeProcess;
    this.state['committedText'] = textOf(stepDependencies(proc).committedFiles(commit), path);
  },
);

/** The two trees of one file, for the reading of a single quoted line. */
Given(
  'the worktree holds {string} and the starting commit holds {string} at the line 1 of {string}',
  function (this: SandboxWorld, built: string, base: string, path: string) {
    const trees: CitedTrees = {
      built: textFiles((asked) => (asked === path ? built + '\n' : undefined)),
      base: textFiles((asked) => (asked === path ? base + '\n' : undefined)),
    };
    this.state['citedTrees'] = trees;
  },
);

When(
  'the host looks for the line {int} of {string} quoting {string}',
  function (this: SandboxWorld, line: number, file: string, quote: string) {
    const cited = { file, line, quote };
    this.state['citedFound'] = citedPlaces([cited], [], stored<CitedTrees>(this, 'citedTrees')).line(cited);
  },
);

/** What `citedPlaces` answers, in the words of the scenarios. */
const TREES: Readonly<Record<string, (found: unknown) => boolean>> = {
  'the worktree': (found) => found === 'built',
  'the starting commit': (found) => found === 'base',
  'neither tree': (found) => typeof found === 'object' && found !== null && 'refused' in found,
};

for (const [tree, holds] of Object.entries(TREES))
  Then(`it finds it in ${tree}`, function (this: SandboxWorld) {
    const found = stored<unknown>(this, 'citedFound');
    assert.ok(holds(found), JSON.stringify(found));
  });
