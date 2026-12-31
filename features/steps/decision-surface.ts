import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path/posix';
import type { DataTable } from '@cucumber/cucumber';
import ts from 'typescript';
import { ROOT, Then, When, stored } from './helpers.js';
import { commit, git, put } from './rattle-proof.js';
import { surfaceOf } from './rattle-surface.js';

/** The programs and their tables, by their folder; their proof; and the reader in TypeScript, by the names that its package gives its files. */
const NAMES = /rattle\/|['"]rattle['"]|\bgate-proof\.yml\b|#workflow-programs\//;
const SETTINGS = '.claude/settings.json';
/**
 * The settings of Claude Code without the rules `Edit(...)` of their permissions: such a rule says who may write a file,
 * and reads none. The rules alone, as JSON gives them: the same text in a command of the settings, or in a script, can run.
 */
function withoutEdits(text: string): string {
  const { permissions = {}, ...others } = JSON.parse(text) as { permissions?: Record<string, unknown> };
  const rules = Object.values(permissions)
    .flat()
    .filter((rule) => !/^Edit\(.*\)$/.test(String(rule)));
  return JSON.stringify([others, rules]);
}
/** A script that opens a table: who asks it applies what it answers, whatever that one is written in. */
const OPENS = /\.(?:py|sh)$/;
const TABLES = /\brattle(?:\/|['"] \/ ['"])tables\b/;
/** A script by its name, as a file that starts it writes it. */
const SCRIPTS = /([\w-]+\.(?:py|sh|mjs))\b/g;
/** The workflow of this repository that a job calls: that of its own commit, or of a branch. */
const CALLS = /^\s+uses: ['"]?(?:\.|cdeust\/architect-os)\/(\.github\/workflows\/[\w.-]+)/gm;
/** The workflow whose run a program of the list takes as evidence, by its path: the gate, the review, the approval of the owner. */
const BELIEVES = /['"](\.github\/workflows\/[\w.-]+)['"]/g;
/** A file that a workflow of the list names in its steps, or that the last command of an `npm run` names: it starts it, or reads it. Those before that command say whether it may start. */
const FILES = /((?:\.github|packages|plugins|rattle|scripts|tools)\/[\w./-]+\.\w+)/g;
const COMMENTS = /^\s*#.*$/gm;
const NPM = /\bnpm run (?:--silent )?([\w:-]+)/g;
/** What a program in Python loads or reads beside it, below the folder above, or from the root: the names of a path, as `HERE.parent / "folder" / "file.py"` writes them, and the modules that it imports. */
const NAMED = /["'][\w./-]+["'](?:\s*\/\s*["'][\w./-]+["'])*/g;
const IMPORTS = /^\s*(?:from|import) (\w+)/gm;
/** What a file of TypeScript or a script of Node loads, a type included: by a relative path, by the name of a package, or by the address of a module that it starts in a process of its own. */
const MODULE = /\.(?:ts|mjs)$/;
const LOADS = /\b(?:(?:from|import)\s*\(?|new URL\()\s*['"]((?:\.{1,2}|@architect-os\/\w+)\/[^'"]+)['"]/g;
/** The source of a module that a package gives by its name, where the `exports` of `packages/sandbox/package.json` find it. */
const PACKAGE = /^@architect-os\/(\w+)\/(.+)$/;
/** A program that a module starts by its file name, below the folder of its own package or from the root, or a script that it imports; and data that it reads. */
const STARTED = /['"]([\w./-]+\.(?:py|sh|mjs))['"]/g;
const READ = /['"]([\w./-]+\.(?:json|ya?ml|dockerfile))['"]/g;
const DATA = /\.(?:json|ya?ml)$/;
/** The gate, which decides as a whole. Its configuration names two files of its own: the mutants that are accepted alive, and the canary. */
const GATE = 'tools/test-gate/';
const CONFIGURATION = `${GATE}gate.json`;
/** What starts cucumber-js from its library names no file: cucumber-js finds its profiles by itself, and the profiles load the paths of the steps and the source of each package. */
const PROFILED = /\bloadConfiguration\b/;
const PROFILES = 'cucumber.mjs';
/** The change check receives its tree from this host adapter, not from an assertion of the builder. */
const CHANGE_FACTS = 'packages/sandbox/src/tree-fingerprint.ts';
const PACKAGES = 'package.json';
/** A program that a workflow starts, in Python or in Node. */
const RUNS = /\b(?:python3 -I|node(?: --import tsx)?) (?:judge\/|review-config\/)?([\w./-]+\.(?:py|ts|mjs))/g;
/** Python runs a compiled file of this folder in place of the source beside it. */
const COMPILED = /(?:^|\/)__pycache__\//;
const WORKFLOWS = '.github/workflows/';
const DOCUMENT = 'docs/engineering.md';
/** The documents, the documents of a delivery (its reviewed Plan and its policy name the checks that the host plays) and the features. */
const DESCRIBES = /^docs\/|^steps\/.+\.json$|\.md$|(?:^|\/)features\/|^tools\/watch\/scans\.json$/;

type Files = Readonly<Record<string, string>>;
let read: Files | undefined;
/** The files of the commit, read once: no scenario changes one of them. */
const committed = (): Files =>
  (read ??= Object.fromEntries(
    git(ROOT, 'ls-files', '-z')
      .split('\0')
      .filter((file) => file !== '')
      .map((file) => [file, readFileSync(join(ROOT, file), 'latin1')]),
  ));
const all = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].map(([, found]) => found!);

/**
 * What an import can name: TypeScript writes `.js` for its `.ts`, and a script loads what `dist` has compiled of it. The
 * address of a module is written without its extension, which is that of the file that starts it.
 */
function loadedBy(file: string, text: string): string[] {
  const paths = all(text, LOADS).map((path) =>
    PACKAGE.test(path)
      ? path.replace(PACKAGE, 'packages/$1/src/$2.ts')
      : join(dirname(file), path).replace('/dist/', '/'),
  );
  return paths.flatMap((path) => [path, path.replace(/\.js$/, '.ts'), `${path}.ts`]);
}
/** What a program in Python can load or read. */
function namedBy(file: string, text: string): string[] {
  const named = [...text.matchAll(NAMED)].map(([names]) =>
    names.replace(/["']\s*\/\s*["']/g, '/').slice(1, -1),
  );
  const folder = dirname(file);
  return [...named, ...all(text, IMPORTS).map((module) => `${module}.py`)].flatMap((name) => [
    join(folder, name),
    join(dirname(folder), name),
    name,
  ]);
}
/** What a workflow starts or reads, with the file that holds the commands of `npm run`. */
function namedInSteps(text: string, { [PACKAGES]: scripts }: Files): string[] {
  const steps = text.replace(COMMENTS, '');
  const commands = (JSON.parse(scripts!) as { scripts: Readonly<Record<string, string>> }).scripts;
  const names = all(steps, NPM);
  const run = names.map((name) => commands[name]?.split('&&').at(-1) ?? '');
  const named = [steps, ...run].flatMap((said) => all(said, FILES));
  return names.length > 0 ? [PACKAGES, ...named] : named;
}
/** What a module starts by its file name, or has cucumber-js read; and the data that one reads for a decision. */
function startedBy(file: string, text: string, decides: boolean): string[] {
  const own = file.split('/').slice(0, 2).join('/');
  const names = [...all(text, STARTED), ...(decides ? all(text, READ) : [])];
  const started = names.flatMap((name) => [name, join(own, name)]);
  return PROFILED.test(text) ? [...started, PROFILES] : started;
}
const identifiers = (node: ts.Node): string[] =>
  ts.isIdentifier(node) ? [node.text] : node.getChildren().flatMap(identifiers);

/** A guarded launcher binds its dependencies with `const { ... } = await import(...)` after admission.
 * Keep each binding separate so using one import does not implicate an unrelated declaration. */
function importBindings(statement: ts.Statement): ts.Node[] {
  if (ts.isImportDeclaration(statement)) return [statement];
  if (!ts.isVariableStatement(statement)) return [];
  return statement.declarationList.declarations.filter(({ initializer }) => {
    if (!initializer || !ts.isAwaitExpression(initializer)) return false;
    const call = initializer.expression;
    return ts.isCallExpression(call) && call.expression.kind === ts.SyntaxKind.ImportKeyword;
  });
}

/**
 * What the function or the class that asks takes from other files, for its types too: it gives the facts of the question,
 * or follows the answer. `isReader` says whether a file reads a table. The others of the same file have no part in the
 * decision.
 */
function takenToAsk(file: string, text: string, isReader: (file: string) => boolean): string[] {
  const { statements } = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports = statements
    .flatMap(importBindings)
    .map((it) => ({ names: identifiers(it), files: loadedBy(file, it.getText()) }));
  const readers = imports.filter((it) => it.files.some(isReader)).flatMap(({ names }) => names);
  const asking = statements
    .filter((it) => !ts.isImportDeclaration(it))
    .map(identifiers)
    .filter((names) => names.some((name) => readers.includes(name)))
    .flat();
  return imports.filter(({ names }) => names.some((name) => asking.includes(name))).flatMap((it) => it.files);
}

/** What the files of a commit are to the decisions, and to each other. */
class Commit {
  private readonly paths: readonly string[];
  /** The files that name the programs or their tables, what describes them left out. */
  private readonly readers: ReadonlySet<string>;
  /** The scripts that others start by their name, and that open a table or ask what does. */
  private readonly scripts: ReadonlySet<string>;

  constructor(
    private readonly files: Files,
    private readonly isHeld: (file: string) => boolean,
  ) {
    this.paths = Object.keys(files).filter((file) => !DESCRIBES.test(file));
    const said = (file: string) => (file === SETTINGS ? withoutEdits(files[file]!) : files[file]!);
    this.readers = new Set(this.paths.filter((file) => NAMES.test(said(file))));
    const opens = this.paths.filter((file) => OPENS.test(file) && TABLES.test(files[file]!));
    const asks = this.paths.filter((file) => file.endsWith('.mjs') && this.asks(file));
    this.scripts = new Set([...opens, ...asks].map((file) => basename(file)));
  }

  private loads = (file: string): string[] =>
    MODULE.test(file) ? loadedBy(file, this.files[file]!).filter((found) => found in this.files) : [];

  /** Whether a file loads one that names the programs or their tables: it asks a question, or names its facts or its answer. */
  private asks = (file: string): boolean => this.loads(file).some((found) => this.readers.has(found));

  /** The tree supplied to the change check is a fact of the decision, including its Git and input adapters. */
  private factDependencies(file: string): string[] {
    const found = new Set([file]);
    for (const path of found) for (const loaded of this.loads(path)) found.add(loaded);
    found.delete(file);
    return [...found];
  }

  /** Whether a program comes to a table by what it loads, from file to file. */
  private decides(program: string): boolean {
    const loaded = new Set([program]);
    // The walk ends: a set holds a file once, and gives the ones that are added while it is read.
    for (const file of loaded) for (const found of this.loads(file)) loaded.add(found);
    return [...loaded].some((file) => this.readers.has(file));
  }

  /** Whether a workflow starts a program that has a part in a decision and comes to a table: it applies what this one answers. */
  private starts = (file: string): boolean =>
    file.startsWith(WORKFLOWS) &&
    all(this.files[file]!, RUNS).some(
      (program) => program in this.files && this.isPart(program) && this.decides(program),
    );

  /** The files that one with a part in a decision takes, itself. */
  private takenBy(file: string): string[] {
    const text = this.files[file]!;
    if (file.startsWith(WORKFLOWS)) return [...namedInSteps(text, this.files), ...all(text, CALLS)];
    // Data decides nothing by what it names, except what the gate is told to read.
    if (DATA.test(file)) return file === CONFIGURATION ? all(text, FILES) : [];
    // What a tool of the gate in Python reads says whether it may start: a gate that does not start gives no verdict.
    if (file.endsWith('.py')) return file.startsWith('tools/') ? [] : namedBy(file, text);
    const asks = this.asks(file);
    const facts =
      file === CHANGE_FACTS
        ? this.factDependencies(file)
        : this.readers.has(file) || file === PROFILES
          ? this.loads(file)
          : [];
    const asking = asks ? takenToAsk(file, text, (it) => this.readers.has(it)) : [];
    const started = MODULE.test(file) ? startedBy(file, text, asks || file.startsWith(GATE)) : [];
    return [...all(text, BELIEVES), ...facts, ...asking, ...started];
  }

  private isPart = (file: string): boolean =>
    this.isHeld(file) ||
    COMPILED.test(file) ||
    this.readers.has(file) ||
    this.asks(file) ||
    this.starts(file) ||
    all(this.files[file]!, SCRIPTS).some((name) => this.scripts.has(name)) ||
    all(this.files[file]!, CALLS).some(this.isHeld);

  /** The files with a part in a decision that no path of the list holds. */
  leftOut(): string[] {
    const parts = new Set(this.paths.filter(this.isPart));
    // The walk ends too: there are as many files as the commit has.
    for (const file of parts)
      for (const found of this.takenBy(file)) if (found in this.files) parts.add(found);
    return Object.keys(this.files).filter((file) => parts.has(file) && !this.isHeld(file));
  }
}
const leftOut = (list: readonly string[], files: Files): string[] =>
  new Commit(files, (file) => list.some((path) => file === path || file.startsWith(`${path}/`))).leftOut();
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
When('a commit replaces {string} with:', function (file: string, text: string) {
  this.state['left out'] = leftOut(listed(), { ...committed(), [file]: text });
});
/** What this commit adds, and those before it. */
When('a commit adds {string} with the line {string}', function (file: string, line: string) {
  const files = { ...((this.state['files'] as Files | undefined) ?? committed()), [file]: `  ${line}\n` };
  this.state['files'] = files;
  this.state['left out'] = leftOut(listed(), files);
});
When('rattle\\/surface.json has no path {string}', function (path: string) {
  const list = listed();
  assert.ok(list.includes(path), path);
  this.state['left out'] = leftOut(
    list.filter((held) => held !== path),
    committed(),
  );
});
Then('it leaves out these files, among others:', function (table: DataTable) {
  const found = stored<string[]>(this, 'left out');
  assert.deepEqual(
    table
      .hashes()
      .map(({ file }) => file!)
      .filter((file) => !found.includes(file)),
    [],
  );
});
/** A commit with the files of this repository that decide, and one document; then a revision of one of them. */
When('a commit revises {string}', function (file: string) {
  const folder = mkdtempSync(join(tmpdir(), 'aos-surface-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  git(folder, 'init', '--quiet', '-b', 'main');
  // The expanded decision surface can trigger a detached repack during fixture cleanup (§470).
  git(folder, 'config', 'maintenance.auto', 'false');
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
