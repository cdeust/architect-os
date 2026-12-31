import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DeclaredCheck, ReplayedCheck } from '../../src/domain/upstream-ports.js';
import { InMemoryReplay } from '../../src/infrastructure/in-memory-replay.js';
import { InMemoryPull } from '../../src/infrastructure/in-memory-upstream.js';
import { runToEndBytes } from '../../src/infrastructure/host-process.js';
import { scene, type Scene } from './propose-upstream.js';
import { temporaryDirectory } from './fixtures.js';
import { Given, Then, When, type DeliverWorld } from './support.js';
import {
  double,
  history,
  list,
  real,
  startHistory,
  type Content,
  type Contents,
} from './upstream-history.js';

// What the reviewed change does to the version of the maintainer (features/their-version.feature), over a target and a
// maintainer of real repositories, or their doubles.

const FILE = 'src/file.ts';
const OTHER = 'src/other.ts';
const CONFLICT =
  "le mainteneur a changé les mêmes lignes ou les mêmes fichiers que l'étape : voir docs/target.md, When the maintainer has moved";

/** The words of the features for a content; `~` is the missing end of the last line, `%` a return, `0` a zero byte. */
export function content(words: string): Content | undefined {
  if (words === 'nothing') return undefined;
  if (words.startsWith('x: ')) return { text: content(words.slice(3)) as string, executable: true };
  if (words.startsWith('link: ')) return { link: words.slice(6) };
  if (words.startsWith('bytes: ')) return `\0\u00ff\n${words.slice(7)}\n`;
  const lines = words.split(' ').map((word) => `${word}\n`);
  return lines.join('').replaceAll('0', '\0').replaceAll('%', '\r').replace(/~\n$/, '');
}

interface Commits {
  /** What the maintainer and the target share. */
  readonly start?: Contents;
  readonly theirs: Contents;
  /** What the target had before the merge of the Build, over the start. */
  readonly before?: Contents;
  readonly after: Contents;
}

function startScene(world: DeliverWorld, adapter: string, { start, theirs, before, after }: Commits): void {
  startHistory(world, adapter);
  const { put, setUpstream, journal } = history(world);
  world.state['scene'] = {
    changes: [],
    first: [],
    theirs: [],
    twoParents: false,
    built: false,
    replay: new InMemoryReplay(journal),
    pull: new InMemoryPull(),
    commits: () => {
      const { attributes } = scene(world);
      const chosen = attributes === undefined ? {} : { '.gitattributes': attributes };
      put('start', [], { 'README.md': 'project\n', ...chosen, ...start });
      put('theirs', ['start'], { ...theirs, ...scene(world).alsoTheirs });
      setUpstream('theirs');
      put('before', ['start'], { '.aos/target.json': '{}\n', ...before });
      put('after', ['before'], { 'steps/step/report.md': 'report\n', ...after });
    },
  } satisfies Scene;
}

Given(
  /^an? (in-memory|git) target whose merged Build changes a file from "([^"]*)" to "([^"]*)", at the maintainer's "([^"]*)"$/,
  function (this: DeliverWorld, adapter: string, before: string, after: string, theirs: string) {
    startScene(this, adapter, {
      start: { [OTHER]: 'other\n' },
      theirs: { [FILE]: content(theirs) },
      before: { [FILE]: content(before) },
      after: { [FILE]: content(after), [OTHER]: 'changed\n' },
    });
  },
);

Given(
  'an in-memory target whose merged Build changes {string} alone, which the maintainer already has',
  function (path: string) {
    const after = { [path]: 'b\n' };
    startScene(this, 'in-memory', { start: { [path]: 'a\n' }, theirs: after, after });
  },
);

Given(
  /^an? (in-memory|git) target whose merged Build turns the folder "([^"]*)" into a file and the file "([^"]*)" into a folder$/,
  function (this: DeliverWorld, adapter: string, folder: string, file: string) {
    startScene(this, adapter, {
      start: { [`${folder}/a.ts`]: 'a\n', [file]: 'b\n' },
      theirs: { 'docs/theirs.md': 'theirs\n' },
      after: { [`${folder}/a.ts`]: undefined, [folder]: 'a\n', [file]: undefined, [`${file}/b.ts`]: 'b\n' },
    });
  },
);

Given(
  /^a git target whose merged Build renames "old\.ts" to "new\.ts", and a maintainer who (.+)$/,
  function (this: DeliverWorld, moved: string) {
    const [act, ...names] = moved.replaceAll('"', '').split(' ') as [string, ...string[]];
    const theirs: Record<string, Contents> = {
      changed: { [names[0]!]: 'a b\n' },
      added: { [names[0]!]: 'theirs\n' },
      renamed: { [names[0]!]: undefined, [names[1] ?? '']: 'a\n' },
    };
    startScene(this, 'git', {
      start: { 'old.ts': 'a\n' },
      theirs: theirs[act]!,
      after: { 'old.ts': undefined, 'new.ts': 'a\n' },
    });
  },
);

Given(
  /^an? (in-memory|git) target whose merged Build adds "([^"]*)", and a maintainer who added "([^"]*)"$/,
  function (this: DeliverWorld, adapter: string, added: string, theirs: string) {
    startScene(this, adapter, { theirs: { [theirs]: 'theirs\n' }, after: { [added]: 'a\n' } });
  },
);

Given(
  /^an? (in-memory|git) target whose merged Build removes "([^"]*)", of which the maintainer made a folder$/,
  function (this: DeliverWorld, adapter: string, path: string) {
    startScene(this, adapter, {
      start: { [path]: 'a\n', [OTHER]: 'other\n' },
      theirs: { [path]: undefined, [`${path}/a.ts`]: 'theirs\n' },
      after: { [path]: undefined, [OTHER]: 'changed\n' },
    });
  },
);

Given('the maintainer changed the other file as the Build did', function () {
  scene(this).alsoTheirs = { [OTHER]: 'changed\n' };
});

Given('the merge of the assembly gives {string}', function (words: string) {
  double(this).assembly.merging = content(words) as string;
});

When('the maintainer now has {string} in the file', function (words: string) {
  const { put, setUpstream } = history(this);
  put('next', ['theirs'], { [FILE]: content(words) });
  setUpstream('next');
});

/** What a commit holds at a path, as the words of the feature say it: its mode, and its bytes. */
function heldAt(world: DeliverWorld, commit: string, path: string): string {
  const { assembly, hashOf } = history(world);
  // The first commit does not hold the file: the difference from it names all of it.
  const held = assembly.changes(hashOf('start'), commit).find((change) => change.path === path)?.after;
  return held === undefined ? 'nothing' : `${held.mode} ${assembly.text(held.object)}`;
}

function expectedHeld(words: string): string {
  const wanted = content(words)!;
  if (typeof wanted === 'string') return `100644 ${wanted}`;
  return 'link' in wanted ? `120000 ${wanted.link}` : `100755 ${wanted.text}`;
}

const proposedPaths = (world: DeliverWorld): string[] => {
  const { assembly } = history(world);
  const { base, commit } = scene(world).tested!;
  return assembly.changes(base, commit).map(({ path }) => path);
};

Then(
  'the file is proposed as {string}, and nothing else is but the other file of the change',
  function (words: string) {
    const { refused, tested } = scene(this);
    assert.equal(refused, undefined);
    assert.equal(heldAt(this, tested!.commit, FILE), expectedHeld(words));
    assert.deepEqual(proposedPaths(this), [FILE, OTHER]);
    assert.equal(heldAt(this, tested!.commit, OTHER), '100644 changed\n');
  },
);

Then('only the other file of the change is proposed', function () {
  assert.equal(scene(this).refused, undefined);
  assert.deepEqual(proposedPaths(this), [OTHER]);
});

Then('the proposal changes {string} alone', function (paths: string) {
  assert.equal(scene(this).refused, undefined);
  assert.deepEqual(proposedPaths(this), list(paths));
});

Then('the proposal says that the maintainer has another version of the file', function () {
  assert.deepEqual(scene(this).moved, [FILE]);
});

Then('the proposal says that the maintainer has another version of {string}', function (path: string) {
  assert.deepEqual(scene(this).moved, [path]);
});

Then('the proposal says nothing of the versions of the maintainer', function () {
  assert.deepEqual(scene(this).moved, []);
});

Then('the proposal is refused for the file, which the maintainer changed too', function () {
  assert.deepEqual([scene(this).refused, scene(this).files], [CONFLICT, [FILE]]);
});

Then('the proposal is refused for {string}, which the maintainer changed too', function (files: string) {
  assert.deepEqual([scene(this).refused, scene(this).files], [CONFLICT, list(files)]);
});

// A list the project generates: a line by source, with the value of the source it uses.

const sources = (extra: Record<string, string>): Record<string, string> => ({
  'src/a': 'a',
  'src/k': '1',
  'src/m': 'm',
  'src/z': 'z',
  ...extra,
});
const generated = (held: Record<string, string>): string =>
  Object.keys(held)
    .sort()
    .map((path) => `${path} ${held[path] === 'uses k' ? held['src/k'] : held[path]}\n`)
    .join('');
const withList = (held: Record<string, string>): Contents => ({ ...held, 'list.txt': generated(held) });

const MOVES: Readonly<Record<string, Record<string, string>>> = {
  'added another source and its line': { 'src/b': 'b' },
  'changed the source the new line was made from': { 'src/k': '2' },
};

Given(
  /^a git target whose merged Build adds a source and generates the list again, and a maintainer who (.+)$/,
  function (this: DeliverWorld, moved: string) {
    startScene(this, 'git', {
      start: withList(sources({})),
      theirs: withList(sources(MOVES[moved]!)),
      after: withList(sources({ 'src/new': 'uses k' })),
    });
  },
);

/** The check `test` reads the commit it is played on. */
class GeneratingReplay extends InMemoryReplay {
  constructor(private readonly world: DeliverWorld) {
    super(history(world).journal);
  }

  override play(commit: string, checks: readonly DeclaredCheck[]): Promise<readonly ReplayedCheck[]> {
    const { git, work, assembly } = real(this.world);
    const read = (path: string): string => git(work, 'show', `${commit}:${path}`);
    const paths = assembly.paths(commit).filter((path) => path.startsWith('src/'));
    const held = Object.fromEntries(paths.map((path) => [path, read(path)]));
    if (read('list.txt') !== generated(held)) this.failing.add('test');
    return super.play(commit, checks);
  }
}

Given('the check "test" of the target generates the list again and compares it', function () {
  scene(this).replay = new GeneratingReplay(this);
});

// What the target chooses for its files, in every place where git reads it.

Given(
  'every commit and the checkout choose {string} for every file, by a program that leaves a trace',
  function (attributes: string) {
    const { git, work } = real(this);
    const trace = join(temporaryDirectory(this), 'ran');
    this.state['trace'] = trace;
    const program = `touch '${trace}'; false`;
    git(work, 'config', 'merge.chosen.driver', program);
    git(work, 'config', 'merge.default', 'chosen');
    git(work, 'config', 'filter.chosen.clean', program);
    git(work, 'config', 'filter.chosen.smudge', program);
    git(work, 'config', 'diff.chosen.textconv', program);
    git(work, 'config', 'diff.chosen.command', program);
    for (const file of ['.gitattributes', '.git/info/attributes']) {
      mkdirSync(join(work, dirname(file)), { recursive: true });
      writeFileSync(join(work, file), `${attributes}\n`);
    }
    scene(this).attributes = `${attributes}\n`;
  },
);

Then('the program of the target never ran', function () {
  const { git, work } = real(this);
  assert.ok(!existsSync(this.state['trace'] as string));
});

Then(
  /^a git that reads the choice of the target (runs it|has no program to run)$/,
  function (this: DeliverWorld, runs: string) {
    const { git, work, hashOf } = real(this);
    git(work, 'checkout', '--quiet', '--force', '--detach', hashOf('after'));
    for (const act of [
      ['merge-tree', '--write-tree', hashOf('theirs'), hashOf('after')],
      ['hash-object', '--path=README.md', 'README.md'],
      ['diff', hashOf('theirs'), hashOf('after')],
    ])
      runToEndBytes('git', act, work, { PATH: process.env['PATH'] ?? '' });
    assert.equal(existsSync(this.state['trace'] as string), runs === 'runs it');
  },
);
