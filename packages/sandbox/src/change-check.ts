// The checks the host plays on a change of this repository before it pays for a review (docs/design/journal/451.md).
// `tools/deliver/targets/architect-os.json` names their entry, `change-check.mjs`, and one of them each time.
//
// They run in the sandbox of a check (profiles/checker.json): no network, the worktree read-only, `$TMPDIR` its own. The
// step could write anything in the worktree, so nothing there says what is played: this program is the copy of the
// launcher the admission froze, the packages are those of the launcher, and the host gives on the standard input the
// starting commit and each file that differs in the tree the pass commits. Node reads this file as it is, from a copy
// that holds git-closed.json and the entry beside it: it imports nothing else at run time.
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { ChangeFacts } from './step-change.js';
import type { ChangedFile } from './tree-fingerprint.js';

/** The clock of the host, and how a program is started: a scenario gives its own to stop one at a point it chose. */
interface Host {
  readonly now: () => number;
  readonly start: typeof spawnSync;
}
/** Where a check plays: the worktree of the step, and a folder of its own. */
interface Place extends Host {
  readonly worktree: string;
  readonly folder: string;
}

/** The exit code of a check, and what it prints. */
export interface Played {
  readonly code: 0 | 1;
  readonly output: string;
}

/** `missed`: not played to its end for want of time. `database`: its tag asks for PostgreSQL. */
type Status = 'passed' | 'failed' | 'skipped' | 'missed' | 'database';
interface Scenario {
  readonly path: string;
  readonly line: number;
  readonly title: string;
  /** What makes it the same scenario at two commits: its file, its title and its steps. */
  readonly id: string;
  status: Status;
  error?: string;
}
interface Run {
  readonly code: number | null;
  readonly stopped: boolean;
  readonly said: string;
}
/** A compiled tree, and how long it took to make: what the program keeps to end in time is measured, not chosen. */
interface Copy {
  readonly root: string;
  readonly compiled: Run;
  readonly tookMs: number;
}

// Built when they are called: a literal of the module would make the mutation tool play every scenario for it.
/** The component a path is in, of those whose feature files the default profile of cucumber.mjs plays. */
const componentOf = (path: string): string | undefined =>
  /^(?:(?:packages|services|modules|tools)\/[^/]+|data|gateway)(?=\/)/.exec(path)?.[0];
/** What is known of a scenario: a fact that is left out was not seen. */
interface Known {
  /** Played to its end with the change, it passed. */
  readonly passes?: boolean;
  /** What it needs is not in the sandbox of a check. */
  readonly unplayable?: boolean;
  /** The change adds or edits it. */
  readonly added?: boolean;
  /** Its file played once more, alone, with the change, it failed. */
  readonly fails_again?: boolean;
  /** Its file played alone on the starting commit, it passed. */
  readonly passes_at_start?: boolean;
}
type Verdict = 'holds' | 'told' | 'refuses';

/**
 * What a scenario says of the change: the decision proved for every combination (rattle/change_check), read from the
 * table of the launcher, beside its packages.
 */
function verdictOf(facts: ChangeFacts, known: Known): Verdict {
  const lines = readFileSync(join(facts.modules, '..', 'rattle/tables/change_check.tsv'), 'utf8').split('\n');
  const after = (start: string) => lines.find((line) => line.startsWith(start))?.slice(start.length);
  const order = ['passes', 'unplayable', 'added', 'fails_again', 'passes_at_start'] as const;
  const cells = order.map((fact) => `${Number(Boolean(known[fact]))}\t`);
  const answer = after(`scenario\t${cells.join('')}`);
  if (after('scenario\t') !== [...order, 'answer'].join('\t') || answer === undefined)
    throw Error('rattle/tables/change_check.tsv does not answer what this check asks');
  return answer as Verdict;
}

/** A path from the root of its component: `features/…` for a file of the tests. */
const inside = (path: string) => path.slice((componentOf(path) ?? '').length).replace(/^\//, '');
const isTest = (path: string) => inside(path).startsWith('features/');
const isFeature = (path: string) => isTest(path) && path.endsWith('.feature');
/** The scenarios that start sandboxes: none starts inside another one. */
const startsSandboxes = (path: string) => path.startsWith('features/sandbox/');
const database = () => '@postgres';

/** What a program left in `file`, the paths of the copy it ran in written from its root. */
const told = (file: string, root: string) => readFileSync(file, 'utf8').replaceAll(root + '/', '');

/** A program in `cwd`, stopped at `until`; what it prints goes to a file, which no process it leaves can hold open. */
function run(place: Place, cwd: string, command: readonly string[], until: number): Run {
  const log = join(mkdtempSync(join(place.folder, 'run-')), 'log');
  const output = openSync(log, 'w');
  try {
    const { status, error } = place.start(command[0]!, command.slice(1), {
      cwd,
      env: { ...process.env, ARCHITECT_OS_RUNTIME_ROOT: join(place.folder, 'root') },
      stdio: ['ignore', output, output],
      timeout: Math.max(1, until - place.now()),
      killSignal: 'SIGKILL',
    });
    const stopped = (error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
    if (error && !stopped) throw error;
    return { code: status, stopped, said: told(log, cwd) };
  } finally {
    closeSync(output);
  }
}

/** Git as the host starts it: the same closed options, and no configuration of the machine nor of the account. */
function git(place: Place, cwd: string, ...call: readonly string[]): string {
  const closed = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'git-closed.json'), 'utf8')) as {
    options: string[];
    environment: Record<string, string>;
    machineIndependent: Record<string, string>;
  };
  const identity = 'check';
  const { status, stdout, stderr, error } = spawnSync('git', [...closed.options, ...call], {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'],
      HOME: place.folder,
      ...closed.environment,
      ...closed.machineIndependent,
      GIT_AUTHOR_NAME: identity,
      GIT_AUTHOR_EMAIL: identity,
      GIT_COMMITTER_NAME: identity,
      GIT_COMMITTER_EMAIL: identity,
    },
  });
  if (status !== 0) throw Error(`git ${call.join(' ')}: ${error ?? stderr}`);
  return stdout.trimEnd();
}

/**
 * The packages of the launcher, each by a link, and the workspaces of the copy by links into the copy: a specifier such
 * as `@architect-os/sandbox` must reach the code that is judged, and never what the step left in its own node_modules.
 */
function linkPackages(root: string, modules: string): void {
  const packages = join(root, 'node_modules');
  mkdirSync(packages);
  const link = (folder: string) => {
    for (const entry of readdirSync(join(modules, folder), { withFileTypes: true })) {
      const name = join(folder, entry.name);
      // The workspaces of the launcher.
      if (entry.isSymbolicLink()) continue;
      // A scope, whose packages have no `@` of their own.
      if (entry.name.startsWith('@')) {
        mkdirSync(join(packages, name));
        link(name);
      } else symlinkSync(join(modules, name), join(packages, name));
    }
  };
  link('');
  const read = (folder: string) =>
    JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as {
      name: string;
      workspaces: string[];
    };
  for (const workspace of read('').workspaces) {
    const place = join(packages, read(workspace).name);
    mkdirSync(dirname(place), { recursive: true });
    symlinkSync(join(root, workspace), place);
  }
}

/**
 * The starting commit with the files `taken` from the worktree, committed as the pass will commit them, then compiled.
 * The objects are those of the repository, read where they are. Throws when the whole change was taken and the tree is
 * not the one the host read. The compiler is stopped with as much time left as the copy took: the page is still to write.
 */
function copyOf(place: Place, facts: ChangeFacts, taken: readonly ChangedFile[]): Copy {
  const began = place.now();
  const root = mkdtempSync(join(place.folder, 'copy-'));
  const objects = ['rev-parse', '--path-format=absolute', '--git-path', 'objects'];
  const stored = git(place, place.worktree, ...objects);
  git(place, place.folder, 'init', '-q', root);
  writeFileSync(join(root, '.git', 'objects', 'info', 'alternates'), stored);
  git(place, root, 'checkout', '-q', '--detach', facts.start);
  // What is removed first: a folder can take the name of a file.
  for (const { path } of taken) rmSync(join(root, path), { recursive: true, force: true });
  for (const { path } of taken.filter(({ status }) => status !== 'D')) {
    const [here, there] = [join(place.worktree, path), join(root, path)];
    mkdirSync(dirname(there), { recursive: true });
    if (lstatSync(here).isSymbolicLink()) symlinkSync(readlinkSync(here), there);
    else copyFileSync(here, there);
  }
  git(place, root, 'add', '-A');
  git(place, root, 'commit', '-q', '--allow-empty', '-m', 'The change');
  const tree = git(place, root, 'rev-parse', 'HEAD^{tree}');
  if (taken === facts.files && tree !== facts.tree)
    throw Error(`the copy holds the tree ${tree}, and the host read ${facts.tree}`);
  linkPackages(root, facts.modules);
  const command = [process.execPath, 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'];
  const compiled = run(place, root, command, facts.deadline - (place.now() - began));
  return { root, compiled, tookMs: place.now() - began };
}

/** What tells a scenario of a feature file from another, whatever its line. */
const idOf = (path: string, title: string, steps: readonly { text: string; argument?: unknown }[]) =>
  JSON.stringify([path, title, steps.map(({ text, argument }) => [text, argument])]);

interface Pickle {
  readonly id: string;
  readonly name: string;
  readonly location: { readonly line: number };
  readonly steps: readonly { text: string; argument?: unknown }[];
  readonly tags: readonly { name: string }[];
}

/** The scenarios of the feature files `paths` at the starting commit, as the parser of the runner reads them. */
function idsAtStart(place: Place, facts: ChangeFacts, paths: readonly string[]): Set<string> {
  const added = facts.files.filter(({ status }) => status === 'A').map(({ path }) => path);
  const { generateMessages } = createRequire(join(facts.modules, 'check.js'))('@cucumber/gherkin') as {
    generateMessages: (...given: unknown[]) => { pickle?: Pickle }[];
  };
  // No scenario is told from another by the identifier `newId` makes.
  const options = { defaultDialect: 'en', includePickles: true, newId: String };
  const read = (path: string) =>
    generateMessages(
      git(place, place.worktree, 'cat-file', 'blob', `${facts.start}:${path}`),
      path,
      'text/x.cucumber.gherkin+plain',
      options,
    )
      .filter(({ pickle }) => pickle !== undefined)
      .map(({ pickle }) => idOf(path, pickle!.name, pickle!.steps));
  return new Set(paths.filter((path) => !added.includes(path)).flatMap(read));
}

/** What the runner wrote of its run, message by message: whole for a run that ended, up to its stop for another. */
function readRun(
  file: string,
  root: string,
): { scenarios: Scenario[]; current?: Scenario; unread: Map<string, string> } {
  const byPickle = new Map<string, Scenario>();
  const byCase = new Map<string, Scenario>();
  const byStart = new Map<string, Scenario>();
  const unread = new Map<string, string>();
  let current: Scenario | undefined;
  for (const line of told(file, root).split('\n')) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      // The line after the last one, or the one a stop cut.
      continue;
    }
    const { pickle, testCase, testCaseStarted, testStepFinished, testCaseFinished, parseError } = message;
    if (parseError) unread.set(parseError.source.uri, parseError.message);
    if (pickle) {
      const { uri, name, steps, tags, location } = pickle as Pickle & { uri: string };
      byPickle.set(pickle.id, {
        path: uri,
        line: location.line,
        title: name,
        id: idOf(uri, name, steps),
        status: tags.some((tag) => tag.name === database()) ? 'database' : 'missed',
      });
    }
    if (testCase) byCase.set(testCase.id, byPickle.get(testCase.pickleId)!);
    if (testCaseStarted) {
      current = byCase.get(testCaseStarted.testCaseId)!;
      byStart.set(testCaseStarted.id, current);
    }
    if (testStepFinished) {
      const scenario = byStart.get(testStepFinished.testCaseStartedId)!;
      const { status, message: error } = testStepFinished.testStepResult;
      if (status === 'SKIPPED') {
        if (scenario.status !== 'failed') scenario.status = 'skipped';
      } else if (status !== 'PASSED') {
        scenario.status = 'failed';
        // What failed first: a hook can fail after a step.
        scenario.error ??= error ?? status;
      }
    }
    if (testCaseFinished) {
      if (current!.status === 'missed') current!.status = 'passed';
      current = undefined;
    }
  }
  return { scenarios: [...byPickle.values()], unread, ...(current && { current }) };
}

/** The path of a feature file as Cucumber reads it literally: a glob, whose signs are each put in a class. */
function literal(path: string): string {
  const escaped = path.replace(/[?*()[\]{}]/g, '[$&]');
  const at = escaped.lastIndexOf('/') + 1;
  return escaped[at] === '@' ? escaped.slice(0, at) + '[@]' + escaped.slice(at + 1) : escaped;
}

/** What a run of feature files gave: their scenarios, the files that could not be played, those no time was left for. */
interface Playing {
  readonly scenarios: Scenario[];
  readonly unread: Map<string, string>;
  readonly late: string[];
}

/**
 * The scenarios of `paths`, played by the entry of the repository until `until`. A runner that ends before it has
 * played every scenario fails those it left; when it ended in the middle of one, another starts with the files after it.
 */
function play(place: Place, copy: Copy, paths: readonly string[], until: number): Playing {
  const scenarios: Scenario[] = [];
  const unread = new Map<string, string>();
  const late: string[] = [];
  let left = paths;
  while (left.length > 0) {
    const messages = join(mkdtempSync(join(place.folder, 'played-')), 'messages.ndjson');
    // Empty until the runner writes in it, which it may never do.
    closeSync(openSync(messages, 'w'));
    const runner = ['node', 'node_modules/@cucumber/cucumber/bin/cucumber.js', '--profile', 'replay'];
    const asked = ['--tags', 'not ' + database(), '--format', 'message:' + messages];
    const command = ['./aos', '--', ...runner, ...asked, ...left.map(literal)];
    const { stopped, code, said } = run(place, copy.root, command, until);
    const read = readRun(messages, copy.root);
    const ended = `the runner ended with ${code}\n${said}`;
    // Up to the file of the scenario it ended in, when it ended in one; all of them otherwise.
    const reached = read.current && !stopped ? left.indexOf(read.current.path) + 1 : 0;
    const done = left.slice(0, reached || left.length);
    for (const path of done) {
      const own = read.scenarios.filter((scenario) => scenario.path === path);
      if (stopped && (own.length === 0 || count(own, 'missed') > 0)) late.push(path);
      for (const scenario of own)
        if (!stopped && scenario.status === 'missed')
          Object.assign(scenario, { status: 'failed', error: ended });
      const none = own.length === 0 && !stopped ? `the runner finds no scenario in it: ${ended}` : undefined;
      const reason = read.unread.get(path) ?? none;
      if (reason !== undefined) unread.set(path, reason);
      scenarios.push(...own);
    }
    left = left.slice(done.length);
  }
  return { scenarios, unread, late };
}

const size = (text: string) => Buffer.byteLength(text);
/** The start of a text in at most `bytes` bytes, no character cut. */
function head(text: string, bytes: number): string {
  if (size(text) <= bytes) return text;
  const kept = Buffer.from(text).subarray(0, Math.max(0, bytes - size('…')));
  return new TextDecoder().decode(kept, { stream: true }) + '…';
}

/** What failed, by its place, with the text of the failure under it. */
interface Fault {
  readonly what: string;
  readonly text: string;
}

/**
 * The page of a check, within the bytes the host keeps of its output, so that it cuts none itself: the summary, then
 * each fault by its place, its text in an equal share of what is left, then the other lines as far as they go. What
 * does not fit is cut, and shown as cut.
 */
function page(facts: ChangeFacts, summary: readonly string[], faults: readonly Fault[], others: string[]) {
  const top = summary.join('\n') + '\n';
  // A text that is cut still ends its line: the place of the next fault begins one.
  const shows = (what: string, kept: string) => `${what}\n${kept}\n`;
  let left = facts.outputBytes - size(top) - size(faults.map(({ what }) => shows(what, '')).join(''));
  const shown = faults.map(({ what, text }, at) => {
    const said = text.trimEnd().split('\n');
    const kept = head(
      said.map((line) => `    | ${line}`).join('\n'),
      Math.floor(left / (faults.length - at)),
    );
    left -= size(kept);
    return shows(what, kept);
  });
  return head(top + shown.join('') + others.map((line) => line + '\n').join(''), facts.outputBytes);
}

const at = ({ path, line, title }: Scenario) =>
  `${JSON.stringify(path)} line ${line} ${JSON.stringify(title)}`;
const count = (scenarios: readonly Scenario[], ...statuses: Status[]) =>
  scenarios.filter(({ status }) => statuses.includes(status)).length;
const list = (paths: Iterable<string>) => [...new Set(paths)].map((path) => JSON.stringify(path)).join(', ');

/** The line that names what was not played for one reason, when something was not. */
const unplayed = (why: string, paths: readonly string[]): string[] =>
  paths.length > 0 ? [`Not played, wholly or in part, since ${why}: ${list(paths)}`] : [];
const sandboxed = (asked: readonly string[]) =>
  unplayed('they start sandboxes, and this check is one', asked.filter(startsSandboxes));

/** The lines that name what was not played, and why. */
function notPlayed(
  asked: readonly string[],
  scenarios: readonly Scenario[],
  late: readonly string[],
): string[] {
  const of = (wanted: Status) => scenarios.filter(({ status }) => status === wanted).map(({ path }) => path);
  return [
    ...sandboxed(asked),
    ...unplayed(`their tag ${database()} asks for a database this check does not have`, of('database')),
    ...unplayed('they skip themselves', of('skipped')),
    ...unplayed('no time was left', late),
  ];
}

/** What every page says of the change and of its packages. */
function heading({ files, start, tree }: ChangeFacts): string[] {
  const lock = files.some(({ path }) => path === 'package-lock.json');
  return [
    `${files.length} files differ between the starting commit ${start} and the tree ${tree}, which this pass commits.`,
    `The packages are those the launcher installed.${lock ? ' The change edits package-lock.json: the Gate alone installs what it names.' : ''}`,
  ];
}

const compiledLine = ({ compiled: { code, stopped } }: Copy) =>
  `tsc -b: ${stopped ? 'stopped, no time was left' : `exit ${code}`}.`;

/** The refusal of a change that does not compile. */
const uncompiled = (facts: ChangeFacts, copy: Copy): Played => ({
  code: 1,
  output: page(
    facts,
    ['Refused: the change does not compile.', compiledLine(copy), ...heading(facts)],
    [{ what: 'What tsc says:', text: copy.compiled.said }],
    [],
  ),
});

/** The change compiles. */
function compile(facts: ChangeFacts, place: Place): Played {
  const copy = copyOf(place, facts, facts.files);
  if (copy.compiled.code !== 0) return uncompiled(facts, copy);
  return {
    code: 0,
    output: page(facts, ['The change compiles.', compiledLine(copy), ...heading(facts)], [], []),
  };
}

/** The feature files of the change the check can play. */
const ownFeatures = ({ files }: ChangeFacts) =>
  files.flatMap(({ status, path }) => (status !== 'D' && isFeature(path) ? [path] : []));

/**
 * The feature files of the components the change touches otherwise than by a feature or a document: those that name a
 * changed file first, since the time of the check may not reach the last ones.
 */
function neighbours(facts: ChangeFacts, copy: Copy): { components: string[]; paths: string[] } {
  const touched = facts.files.filter(({ path }) => !isFeature(path) && !path.endsWith('.md'));
  const components = [...new Set(touched.flatMap(({ path }) => componentOf(path) ?? []))];
  const stems = touched.map(({ path }) => basename(path).split('.')[0]!);
  const near = (path: string) => stems.some((stem) => basename(path).startsWith(stem));
  const own = new Set(ownFeatures(facts));
  const paths = components
    .map((component) => `${component}/features/`)
    .filter((folder) => existsSync(join(copy.root, folder)))
    .flatMap((folder) =>
      (readdirSync(join(copy.root, folder), { recursive: true }) as string[]).map((path) => folder + path),
    )
    .filter((path) => isFeature(path) && !own.has(path))
    .sort();
  return { components, paths: [...paths.filter(near), ...paths.filter((path) => !near(path))] };
}

/** The scenarios of the starting commit the change makes fail, those that fail there too, and those nothing settles. */
interface Compared {
  readonly broken: Fault[];
  readonly already: Scenario[];
  readonly open: Fault[];
}

/**
 * Each file where a scenario of the starting commit failed is played once more, alone, then in a copy of the starting
 * commit: the check has no database, no network and no socket, and a scenario can fail for want of them. Only one that
 * fails with the change and passes without it, in the same conditions, is a fault of the change.
 */
function compare(
  facts: ChangeFacts,
  place: Place,
  copy: Copy,
  failures: readonly Scenario[],
  unread: ReadonlyMap<string, string>,
  until: number,
): Compared {
  const paths = [...new Set([...unread.keys(), ...failures.map(({ path }) => path)])];
  const broken: Fault[] = [];
  const already: Scenario[] = [];
  const settled = new Set<string>();
  if (paths.length > 0) {
    const now = play(place, copy, paths, until);
    const start = play(place, copyOf(place, facts, []), paths, until);
    const after = new Map(now.scenarios.map((scenario) => [scenario.id, scenario]));
    for (const before of start.scenarios) {
      const { id, path, status } = before;
      const scenario = after.get(id) ?? before;
      const text = now.unread.get(path) ?? after.get(id)?.error;
      const verdict = verdictOf(facts, {
        fails_again: text !== undefined,
        passes_at_start: status === 'passed',
      });
      const what = `Passes on the starting commit, fails with the change: ${at(scenario)}`;
      if (verdict === 'refuses') broken.push({ what, text: text! });
      else if (text !== undefined && status === 'failed') already.push(scenario);
      else continue;
      settled.add(id).add(path);
    }
  }
  const open = [
    ...failures
      .filter(({ id }) => !settled.has(id))
      .map((scenario) => ({ what: `Failed, not settled: ${at(scenario)}`, text: scenario.error! })),
    ...[...unread]
      .filter(([path]) => !settled.has(path))
      .map(([path, text]) => ({ what: `Not loaded, not settled: ${JSON.stringify(path)}`, text })),
  ];
  return { broken, already, open };
}

/**
 * The scenarios the change adds or edits pass, and those the starting commit already has still do. `verdictOf` says what
 * refuses: of the first, one that is not seen to pass, whether it fails, skips itself, cannot be loaded or is not
 * reached; of the others, only one the change makes fail.
 */
function scenarios(facts: ChangeFacts, place: Place): Played {
  const asked = ownFeatures(facts);
  const own = asked.filter((path) => !startsSandboxes(path));
  const copy = copyOf(place, facts, facts.files);
  if (copy.compiled.code !== 0) return uncompiled(facts, copy);
  const top = [compiledLine(copy), ...heading(facts)];
  // To end takes no more than to begin did: what was measured is kept for it.
  const until = facts.deadline - copy.tookMs;
  const first = play(place, copy, own, until);
  const known = idsAtStart(place, facts, own);
  const added = first.scenarios.filter(({ id }) => !known.has(id));
  const unreached = first.late.filter((late) => !first.scenarios.some(({ path }) => path === late));
  const refuses = (status: Status) =>
    verdictOf(facts, {
      passes: status === 'passed',
      unplayable: status === 'database',
      added: true,
    }) === 'refuses';
  const failed = added.filter(({ status }) => refuses(status));
  const refused: Fault[] = [
    ...[...first.unread].map(([path, text]) => ({ what: `Not played: ${JSON.stringify(path)}`, text })),
    ...unreached.map((path) => ({ what: `Not played: ${JSON.stringify(path)}`, text: 'no time was left' })),
    ...failed.map((scenario) => ({
      what: `Does not pass: ${at(scenario)}`,
      text: scenario.error ?? (scenario.status === 'skipped' ? 'it skips itself' : 'no time was left'),
    })),
  ];
  const shown = `Scenarios the change adds or edits: ${count(added, 'passed')} pass, ${failed.length} do not, ${count(added, 'database')} not played.`;
  if (refused.length > 0)
    return {
      code: 1,
      output: page(
        facts,
        [
          'Refused: what the change adds or edits is not shown to pass.',
          shown,
          `Feature files of the change that could not be played: ${first.unread.size + unreached.length}.`,
          'The scenarios the starting commit already has were not judged.',
          ...top,
        ],
        refused,
        notPlayed(asked, added, []),
      ),
    };
  const { components, paths } = neighbours(facts, copy);
  // Kept twice: to make a copy of the starting commit, and to play in it.
  const second = play(place, copy, paths, until - 2 * copy.tookMs);
  const kept = [...first.scenarios.filter(({ id }) => known.has(id)), ...second.scenarios];
  const failures = kept.filter(({ status }) => status === 'failed');
  const { broken, already, open } = compare(facts, place, copy, failures, second.unread, until);
  return {
    code: broken.length > 0 ? 1 : 0,
    output: page(
      facts,
      [
        broken.length > 0
          ? 'Refused: the change makes scenarios of the starting commit fail.'
          : 'Nothing that was played refuses the change.',
        shown,
        `Feature files played beside them: those of ${components.length > 0 ? components.join(', ') : 'no component'}. The Gate alone plays the others.`,
        `Scenarios the starting commit already has: ${count(kept, 'passed')} pass, ${broken.length} fail with the change alone, ${already.length} fail without it too, ${open.length} failures not settled, ${kept.length - count(kept, 'passed') - failures.length} not played.`,
        ...top,
      ],
      [...broken, ...open],
      [
        ...already.map((scenario) => `Fails without the change too: ${at(scenario)}`),
        ...notPlayed(asked, [...first.scenarios, ...second.scenarios], [...first.late, ...second.late]),
        ...added.filter(({ status }) => status === 'passed').map((scenario) => `Passes: ${at(scenario)}`),
      ],
    ),
  };
}

/**
 * The scenarios of the change against the code of the starting commit: a fact, which refuses nothing. A scenario green
 * there does not show that the change was needed, and a refactoring has no other kind: the reviews are told, and judge.
 */
function witness(facts: ChangeFacts, place: Place): Played {
  const asked = ownFeatures(facts);
  const own = asked.filter((path) => !startsSandboxes(path));
  if (own.length === 0) {
    const none =
      'The change adds or edits no feature file this check can play: it says nothing of the starting commit.';
    return { code: 0, output: page(facts, [none, ...heading(facts)], [], sandboxed(asked)) };
  }
  const tests = facts.files.filter(({ path }) => isTest(path));
  const copy = copyOf(place, facts, tests);
  const { scenarios: all, unread, late } = play(place, copy, own, facts.deadline - copy.tookMs);
  const known = idsAtStart(place, facts, own);
  const added = all.filter(({ id }) => !known.has(id));
  const kept = all.filter(({ id }) => known.has(id));
  const colours = (of: readonly Scenario[]) =>
    `${count(of, 'failed')} red, ${count(of, 'passed')} green, ${of.length - count(of, 'failed', 'passed')} not played`;
  return {
    code: 0,
    output: page(
      facts,
      [
        'The code of the starting commit, played with the tests of the change. This check refuses nothing.',
        `Scenarios the change adds or edits: ${colours(added)}.`,
        `Scenarios the starting commit already has in the same files: ${colours(kept)}.`,
        `Feature files that could not be loaded: ${unread.size}.`,
        `Taken from the change: its ${tests.length} files under a folder of features. Left as they were: ${facts.files.length - tests.length}.`,
        compiledLine(copy),
        ...heading(facts),
      ],
      [
        ...[...unread].map(([path, text]) => ({ what: `Not loaded: ${JSON.stringify(path)}`, text })),
        ...all.flatMap((scenario) =>
          scenario.error === undefined ? [] : [{ what: `Red: ${at(scenario)}`, text: scenario.error }],
        ),
      ],
      [
        ...notPlayed(asked, all, late),
        ...added.filter(({ status }) => status === 'passed').map((scenario) => `Green: ${at(scenario)}`),
      ],
    ),
  };
}

const checks = () => ({ compile, scenarios, witness });

/** The names of the checks of a change: what a step may ask of this program. */
export const changeChecks = (): string[] => Object.keys(checks());

/** One check of a change, `facts` being what the host wrote. A check that cannot be played refuses, and says why. */
export function playCheck(
  name: string,
  facts: string,
  worktree: string,
  host: Host = { now: Date.now, start: spawnSync },
): Played {
  const given = JSON.parse(facts) as ChangeFacts;
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'aos-change-')));
  try {
    // The runtime root the entry of the repository asks for (tools/runtime/provision-hosted.sh), in this folder.
    mkdirSync(join(folder, 'root'), { mode: 0o700 });
    writeFileSync(
      join(folder, 'root', '.architect-os-runtime-root'),
      'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
    );
    return checks()[name as keyof ReturnType<typeof checks>](given, { ...host, worktree, folder });
  } catch (error) {
    const fault = { what: `The check ${name}:`, text: (error as Error).message };
    return { code: 1, output: page(given, ['Refused: the check could not be played.'], [fault], []) };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
