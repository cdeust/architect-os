import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path/posix';
import { ROOT, Then, When, stored } from './helpers.js';
import { commit, git, put } from './rattle-proof.js';
import { surfaceOf } from './rattle-surface.js';

/** The programs and their tables, by their folder; their proof; and the reader in TypeScript, by the names that its package gives its files. */
const NAMES = /rattle\/|['"]rattle['"]|\bgate-proof\.yml\b|#workflow-programs\//;
/** A script that opens a table: who asks it applies what it answers, whatever that one is written in. */
const OPENS = /\.(?:py|sh)$/;
const TABLES = /\brattle(?:\/|['"] \/ ['"])tables\b/;
/** The workflow of this repository that a job calls: that of its own commit, or of a branch. */
const CALLS = /^\s+uses: ['"]?(?:\.|cdeust\/architect-os)\/(\.github\/workflows\/[\w.-]+)/gm;
/** The workflow whose run a program of the list takes as evidence, by its path: the gate, the review, the approval of the owner. */
const BELIEVES = /['"](\.github\/workflows\/[\w.-]+)['"]/g;
/** A program that a workflow of the list starts from the files of main. The tools of the gate, under `tools/`, are those of the commit that it judges, and are judged with it. */
const STARTS = /python3 -I (?:judge\/|review-config\/)?((?:\.github|scripts|rattle)\/[\w./-]+)/g;
/** What a program in Python loads or reads beside it, below the folder above, or from the root: the names of a path, as `HERE.parent / "folder" / "file.py"` writes them, and the modules that it imports. */
const NAMED = /["'][\w./-]+["'](?:\s*\/\s*["'][\w./-]+["'])*/g;
const IMPORTS = /^\s*(?:from|import) (\w+)/gm;
/** Python runs a compiled file of this folder in place of the source beside it. */
const COMPILED = /(?:^|\/)__pycache__\//;
const DOCUMENT = 'docs/engineering.md';
const DESCRIBES = /^docs\/|\.md$|(?:^|\/)features\/|^tools\/watch\/scans\.json$/;

type Files = Readonly<Record<string, string>>;
const committed = (): Files =>
  Object.fromEntries(
    git(ROOT, 'ls-files', '-z')
      .split('\0')
      .filter((file) => file !== '')
      .map((file) => [file, readFileSync(join(ROOT, file), 'latin1')]),
  );

/** The files that a program or a workflow with a part in a decision takes, itself. */
function takenBy(file: string, text: string): string[] {
  const all = (pattern: RegExp): string[] => [...text.matchAll(pattern)].map(([, found]) => found!);
  if (file.startsWith('.github/workflows/')) return [...all(STARTS), ...all(CALLS)];
  if (!file.endsWith('.py')) return all(BELIEVES);
  const named = [...text.matchAll(NAMED)].map(([names]) =>
    names.replace(/["']\s*\/\s*["']/g, '/').slice(1, -1),
  );
  const folder = dirname(file);
  return [...named, ...all(IMPORTS).map((module) => `${module}.py`)].flatMap((name) => [
    join(folder, name),
    join(dirname(folder), name),
    name,
  ]);
}
/** The files with a part in a decision that no path of the list holds. */
function leftOut(list: readonly string[], files: Files): string[] {
  const isHeld = (file: string): boolean => list.some((path) => file === path || file.startsWith(`${path}/`));
  const calls = (text: string): boolean => [...text.matchAll(CALLS)].some(([, called]) => isHeld(called!));
  const parts = Object.keys(files).filter((file) => isHeld(file) && !DESCRIBES.test(file));
  const readers = Object.keys(files)
    .filter((file) => OPENS.test(file) && !DESCRIBES.test(file) && TABLES.test(files[file]!))
    .map((file) => basename(file));
  const asks = (text: string): boolean =>
    (text.match(/[\w-]+\.(?:py|sh)\b/g) ?? []).some((name) => readers.includes(name));
  const taken = new Set<string>();
  // The walk ends: a file is added once, and there are as many as the commit has.
  for (const file of parts)
    for (const found of takenBy(file, files[file]!))
      if (found in files && !isHeld(found) && !taken.has(found)) {
        taken.add(found);
        parts.push(found);
      }
  return Object.entries(files)
    .filter(
      ([file, text]) =>
        taken.has(file) ||
        (!DESCRIBES.test(file) &&
          !isHeld(file) &&
          (COMPILED.test(file) || NAMES.test(text) || asks(text) || calls(text))),
    )
    .map(([file]) => file);
}
const listed = (): string[] =>
  JSON.parse(readFileSync(join(ROOT, 'rattle/surface.json'), 'utf8')) as string[];

Then('each committed file that has a part in a decision is under a path of rattle\\/surface.json', () => {
  assert.deepEqual(leftOut(listed(), committed()), []);
});
Then(
  'a copy of rattle\\/surface.json without {string} leaves out a file that has a part in a decision',
  (path: string) => {
    const list = listed();
    assert.ok(list.includes(path), path);
    assert.notDeepEqual(
      leftOut(
        list.filter((held) => held !== path),
        committed(),
      ),
      [],
    );
  },
);
When('a commit adds {string} with the line {string}', function (file: string, line: string) {
  this.state['left out'] = leftOut(listed(), { ...committed(), [file]: `  ${line}\n` });
});
/** A commit with the files of this repository that decide, and one document; then a revision of one of them. */
When('a commit revises {string}', function (file: string) {
  const folder = mkdtempSync(join(tmpdir(), 'aos-surface-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  git(folder, 'init', '--quiet', '-b', 'main');
  const files = committed();
  const list = listed();
  for (const [path, text] of Object.entries(files))
    if (path === DOCUMENT || list.some((held) => path === held || path.startsWith(`${held}/`)))
      put(folder, path, text);
  commit(folder, 'What this repository has');
  put(folder, file, `${files[file]!}# A revision\n`);
  commit(folder, 'A revision');
  this.state['surfaces'] = [surfaceOf(folder, 'HEAD~1'), surfaceOf(folder, 'HEAD')];
});
Then(/^what decides is (the same|another)$/, function (is: string) {
  const [before, after] = stored<string[]>(this, 'surfaces');
  assert.equal(before === after, is === 'the same');
});
Then('rattle\\/surface.json leaves out {string}', function (files: string) {
  assert.deepEqual(stored<string[]>(this, 'left out'), files === 'nothing' ? [] : files.split(', '));
});
