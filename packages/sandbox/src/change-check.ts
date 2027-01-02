// The checks the host plays on a change of this repository before it pays for a review (docs/design/journal/451.md).
// `tools/deliver/targets/architect-os.json` names their entry, `change-check.mjs`, and one of them each time.
//
// They run in the sandbox of a check (profiles/checker.json): no network, the worktree read-only, `$TMPDIR` its own. The
// step could write anything in the worktree, so nothing there says what is played: this program is the copy of the
// launcher the admission froze, the packages are those of the launcher, and the host gives on the standard input the
// starting commit and each file that differs in the tree the pass commits. Node reads this file as it is, from a copy
// that holds git-closed.json and the entry beside it: it imports nothing else at run time.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
import { basename, dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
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

/**
 * The exit code of a check, and what it prints. 0: nothing refuses the change. 1: the change is refused. 75, EX_TEMPFAIL
 * of sysexits.h: nothing is established, for a reason that is not the change's, and no builder can repair it.
 */
export interface Played {
  readonly code: 0 | 1 | 75;
  readonly output: string;
}

/**
 * What became of a scenario. `unreached`: its runner ended by itself before it began. `hung` and `late`: the time ended,
 * while it had run for longer than all that was played before it, or otherwise. `killed`: something outside the check
 * ended its runner. `run_failed`: a test-run hook failed. `unfinished`: the runner's overall result was not established.
 * `database`: its tag asks for PostgreSQL. `sandbox`: it starts one, and the check is in one.
 */
type Status =
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'unreached'
  | 'hung'
  | 'late'
  | 'killed'
  | 'run_failed'
  | 'unfinished'
  | 'database'
  | 'sandbox';
interface Result {
  readonly status: Status;
  /** A case failed individually, but its runner's overall result remains unknown. */
  readonly uncertain?: boolean;
  /** Why it did not pass. */
  readonly why: string;
}
interface Scenario {
  readonly path: string;
  readonly line: number;
  readonly title: string;
  /** Its steps, those of its `Background` with them, and its own alone, as texts to compare. */
  readonly steps: string;
  readonly own: string;
  /** What is known of it without playing it. */
  readonly result?: Result;
}
/** A feature file, and why nothing of it can be played when nothing can. */
interface Feature {
  readonly path: string;
  readonly scenarios: readonly Scenario[];
  readonly fault?: string;
}
interface Run {
  readonly code: number | null;
  /** The signal that ended it. */
  readonly signal: string | null;
  readonly stopped: boolean;
  /** How it ended, in words. */
  readonly ending: string;
  readonly said: string;
}
/** A compiled tree, and how long it took to make: what the program keeps to end in time is measured, not chosen. */
interface Copy {
  readonly root: string;
  /** What it holds of the change. */
  readonly taken: readonly ChangedFile[];
  /** The tested inputs and the compiler's output. Held by the check, not by the programs it starts. */
  readonly files: ReadonlyMap<string, string>;
  readonly outputDirs: ReadonlySet<string>;
  readonly compiled: Run;
  readonly tookMs: number;
}
/** A fault of the change that leaves nothing to play. */
class Unlinked extends Error {}

// Built when they are called: a literal of the module would make the mutation tool play every scenario for it.
/** The component a path is in, of those whose feature files the default profile of cucumber.mjs plays. */
const componentOf = (path: string): string | undefined =>
  /^(?:(?:packages|services|modules|tools)\/[^/]+|data|gateway)(?=\/)/.exec(path)?.[0];
/** What is known of a scenario, each fact in the words of rattle/change_check: one that is left out was not seen. */
interface Known {
  readonly passes?: boolean;
  readonly unplayable?: boolean;
  readonly added?: boolean;
  readonly fails?: boolean;
  readonly hangs?: boolean;
  readonly killed?: boolean;
  readonly passes_at_start?: boolean;
}
type Verdict = 'holds' | 'told' | 'refuses' | 'not_established';
type Outcome = 'accepted' | 'refused' | 'not_established';

/** An answer proved for every combination (rattle/change_check), read from the table beside the launcher's packages. */
export function answerOf(facts: ChangeFacts, section: string, known: object): string {
  return readAnswer(
    readFileSync(join(facts.modules, '..', 'rattle/tables/change_check.tsv'), 'utf8'),
    section,
    known,
  );
}

/** Decode a table by its own column names. A matching title alone is not an answer. */
export function readAnswer(table: string, section: string, known: object): string {
  const lines = table.split('\n');
  const after = (start: string) => lines.find((line) => line.startsWith(start))?.slice(start.length);
  const cells = Object.values(known).map((fact) => `${Number(fact)}\t`);
  const answer = after(`${section}\t${cells.join('')}`);
  if (after(section + '\t') !== [...Object.keys(known), 'answer'].join('\t') || answer === undefined)
    throw Error('rattle/tables/change_check.tsv does not answer what this check asks');
  return answer;
}

/** What a scenario says of the change. A compilation has the facts of a scenario that the change adds. */
export function verdictOf(facts: ChangeFacts, known: Known): Verdict {
  // The proved TSV fixes this order. Omitted observations are unseen; no per-fact default can drift independently.
  const names = ['passes', 'unplayable', 'added', 'fails', 'hangs', 'killed', 'passes_at_start'] as const;
  return answerOf(
    facts,
    'scenario',
    Object.fromEntries(names.map((name) => [name, Boolean(known[name])])),
  ) as Verdict;
}

/** What a check says of the change, from what each scenario says of it. */
export const outcomeOf = (facts: ChangeFacts, verdicts: readonly Verdict[]) =>
  answerOf(facts, 'check', {
    one_refuses: verdicts.includes('refuses'),
    one_is_unseen: verdicts.includes('not_established'),
  }) as Outcome;

/** A path from the root of its component: `features/…` for a file of the tests. */
const inside = (path: string) => path.slice((componentOf(path) ?? '').length).replace(/^\//, '');
const isTest = (path: string) => inside(path).startsWith('features/');
export const isFeature = (path: string) => isTest(path) && path.endsWith('.feature');
/** The scenarios that start sandboxes: none starts inside another one. */
const startsSandboxes = (path: string) => path.startsWith('features/sandbox/');
const database = () => '@postgres';
/** What `aos`, the entry of the repository, reads before it starts a program. */
export function isEntry(path: string): boolean {
  return (
    ['aos', '.nvmrc', 'rattle/tables/launch_account.tsv'].includes(path) || path.startsWith('tools/runtime/')
  );
}

/** A text without the folder of the copy, which no reader has: a mark stands for it, as a value can be that folder. */
const marked = (text: string, root: string) => text.replaceAll(root, '<copy>');
/** What a program that ran in a copy left in `file`. */
const told = (file: string, root: string) => marked(readFileSync(file, 'utf8'), root);

/** A program in `cwd`, stopped at `until`; what it prints goes to a file, which no process it leaves can hold open. */
export function run(place: Place, cwd: string, command: readonly string[], until: number): Run {
  const folder = mkdtempSync(join(place.folder, 'run-'));
  const output = openSync(join(folder, 'log'), 'w');
  try {
    const { status, signal, error } = place.start(command[0]!, command.slice(1), {
      cwd,
      env: { ...process.env, ARCHITECT_OS_RUNTIME_ROOT: join(place.folder, 'root') },
      stdio: ['ignore', output, output],
      timeout: Math.max(1, until - place.now()),
      killSignal: 'SIGKILL',
    });
    // A disk that is full makes the change fail for a reason that is not its own: this throws then.
    writeFileSync(join(folder, 'room'), Buffer.alloc(1));
    const said = told(join(folder, 'log'), cwd);
    const ended = { code: status, signal, stopped: false };
    if (!error) return { ...ended, ending: signal ? `ended by ${signal}` : `exit ${status}`, said };
    if ((error as NodeJS.ErrnoException).code === 'ETIMEDOUT')
      return { ...ended, stopped: true, ending: 'stopped, no time was left', said };
    return { ...ended, ending: 'not started', said: `${command[0]}: ${error.message}\n` };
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
function linkPackages(root: string, modules: string, taken: readonly ChangedFile[]): void {
  const packages = join(root, 'node_modules');
  mkdirSync(packages);
  const link = (folder: string) => {
    for (const entry of readdirSync(join(modules, folder), { withFileTypes: true })) {
      const name = join(folder, entry.name);
      // The workspaces of the launcher are links to its own folders. In a launcher that is itself a copy, each package is
      // a link too, to a folder of packages.
      if (entry.isSymbolicLink() && !readlinkSync(join(modules, name)).includes('/node_modules/')) continue;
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
  let workspaces;
  try {
    workspaces = read('').workspaces.map((folder) => [folder, join(packages, read(folder).name)] as const);
  } catch (error) {
    const why = marked((error as Error).message, root);
    throw taken.some(({ path }) => basename(path) === 'package.json') ? new Unlinked(why) : Error(why);
  }
  for (const [folder, place] of workspaces) {
    mkdirSync(dirname(place), { recursive: true });
    symlinkSync(join(root, folder), place);
  }
}

/** File bytes, executable bits and link targets; neither Git metadata nor linked launcher packages are traversed. */
export function contents(
  root: string,
  take: (path: string) => boolean = () => true,
  enter: (dir: string) => boolean = () => true,
): Map<string, string> {
  const found = new Map<string, string>();
  const visit = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (path === '.git') continue;
      if (entry.isDirectory()) {
        if (enter(path)) visit(path);
      } else if (take(path)) {
        const name = join(root, path);
        if (entry.isSymbolicLink()) found.set(path, 'link:' + readlinkSync(name));
        else if (entry.isFile()) {
          const digest = createHash('sha256').update(readFileSync(name)).digest('hex');
          found.set(path, (lstatSync(name).mode & 0o111) + ':' + digest);
        } else throw Error(`unreadable file of the tested copy: ${JSON.stringify(path)}`);
      }
    }
  };
  visit('');
  return found;
}

/** Nothing green can be assigned to bytes the check did not test. New fixture scratch may live outside emitted code. */
function unchanged(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): void {
  for (const [path, value] of before) {
    if (after.get(path) !== value) throw Error(`the tested copy changed: ${JSON.stringify(path)}`);
  }
}

/** Directories that must already exist for the given files, whose paths are relative to the copied project root. */
export function directories(files: Iterable<string>): Set<string> {
  const found = new Set<string>();
  for (const path of files) {
    // A path from contents() is joined relative to the copy, so its components are already normalized.
    path
      .split(sep)
      .slice(0, -1)
      .reduce((parent, name) => {
        const dir = join(parent, name);
        found.add(dir);
        return dir;
      }, '');
  }
  return found;
}

const emittedJavaScript = (path: string) => /\.[cm]?jsx?$/.test(path);

/** Validate the inputs still name the compiled tree and find the top of each new output directory. */
export function emittedIn(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): Set<string> {
  unchanged(before, after);
  const existing = directories(before.keys());
  const output = new Set<string>();
  for (const path of after.keys()) {
    if (before.has(path) || !emittedJavaScript(path)) continue;
    let dir = dirname(path);
    while (dirname(dir) !== '.' && !existing.has(dirname(dir))) dir = dirname(dir);
    output.add(dir);
  }
  return output;
}

/** Leave unrelated fixture scratch alone, including fresh directories. Extra files under an emitted root are not scratch. */
export function verifyCopy(copy: Pick<Copy, 'root' | 'files' | 'outputDirs'>): void {
  const known = directories(copy.files.keys());
  // A root output covers JavaScript anywhere, while a more specific output covers all of its contents.
  const insideOutput = (folder: string): boolean => {
    for (let dir = folder; dir !== '.'; dir = dirname(dir)) if (copy.outputDirs.has(dir)) return true;
    return false;
  };
  const rootOutput = copy.outputDirs.has('.');
  const actual = contents(
    copy.root,
    (path) => copy.files.has(path) || insideOutput(dirname(path)) || (rootOutput && emittedJavaScript(path)),
    (dir) => known.has(dir) || rootOutput || insideOutput(dir),
  );
  unchanged(copy.files, actual);
  for (const path of actual.keys())
    if (!copy.files.has(path)) throw Error(`the tested copy gained compiler output: ${JSON.stringify(path)}`);
}

/** The compiler named an error of the tree: it did not only end. */
const isDiagnosed = ({ said }: Run) => /\berror TS\d/.test(said);
const compiledLine = ({ ending }: Run) => `tsc -b: ${ending}.`;

/**
 * The starting commit with the files `taken` from the worktree, committed as the pass will commit them, then compiled.
 * The objects are those of the repository, read where they are. The compiler is stopped with as much time left as the
 * copy took: the page is still to write. Throws what the change is not the cause of: the whole change was taken and the
 * tree is not the one the host read, or the compiler ended before its time without naming an error.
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
  linkPackages(root, facts.modules, taken);
  const command = [process.execPath, 'node_modules/typescript/bin/tsc', '-b', '--pretty', 'false'];
  const inputs = contents(root);
  const compiled = run(place, root, command, facts.deadline - (place.now() - began));
  const files = contents(root);
  const outputDirs = emittedIn(inputs, files);
  if (compiled.code !== 0 && !compiled.stopped && !isDiagnosed(compiled))
    throw Error(`${compiledLine(compiled)}\n${compiled.said}`);
  return { root, taken, files, outputDirs, compiled, tookMs: place.now() - began };
}

interface Step {
  readonly text: string;
  readonly argument?: unknown;
  readonly astNodeIds: readonly string[];
}
interface Pickle {
  readonly name: string;
  readonly location: { readonly line: number };
  readonly steps: readonly Step[];
  readonly tags: readonly { name: string }[];
}
interface Section {
  readonly background?: { readonly steps: readonly { readonly id: string }[] };
  readonly rule?: { readonly children: readonly Section[] };
}
interface Message {
  readonly pickle?: Pickle;
  readonly parseError?: { readonly message: string };
  readonly gherkinDocument?: { readonly feature?: { readonly children: readonly Section[] } };
}

/** The steps of each `Background` of a feature, those of its rules with them. */
function backgroundSteps(blocks: readonly Section[], shared: Set<string>): void {
  for (const { background, rule } of blocks) {
    if (background) for (const { id } of background.steps) shared.add(id);
    if (rule) backgroundSteps(rule.children, shared);
  }
}

/** What `text`, the feature file `path`, holds, as the parser of the runner reads it. */
export function featureOf(facts: Pick<ChangeFacts, 'modules'>, path: string, text: string): Feature {
  // Node accepts a directory URL as the resolution base; no fictitious filename is needed.
  const require = createRequire(pathToFileURL(facts.modules + sep));
  const { generateMessages } = require('@cucumber/gherkin') as {
    generateMessages: (...given: unknown[]) => Message[];
  };
  const { IdGenerator } = require('@cucumber/messages') as {
    IdGenerator: { incrementing: () => () => string };
  };
  const options = {
    defaultDialect: 'en',
    includeGherkinDocument: true,
    includePickles: true,
    newId: IdGenerator.incrementing(),
  };
  const messages = generateMessages(text, path, 'text/x.cucumber.gherkin+plain', options);
  const shared = new Set<string>();
  for (const { gherkinDocument } of messages)
    if (gherkinDocument?.feature) backgroundSteps(gherkinDocument.feature.children, shared);
  const texts = (steps: readonly Step[]) =>
    JSON.stringify(steps.map(({ text, argument }) => [text, argument]));
  const known = ({ steps, tags }: Pickle): Result | undefined => {
    if (startsSandboxes(path)) return { status: 'sandbox', why: 'requires an independent sandbox' };
    if (tags.some(({ name }) => name === database()))
      return { status: 'database', why: 'requires PostgreSQL' };
    return steps.length === 0 ? { status: 'failed', why: 'it has no step' } : undefined;
  };
  const scenarios = messages
    .flatMap(({ pickle }) => pickle ?? [])
    .map((pickle) => ({
      path,
      line: pickle.location.line,
      title: pickle.name,
      steps: texts(pickle.steps),
      own: texts(pickle.steps.filter(({ astNodeIds }) => !shared.has(astNodeIds[0]!))),
      result: known(pickle),
    }));
  const errors = messages.flatMap(({ parseError }) => parseError?.message ?? []);
  if (errors.length > 0) return { path, scenarios, fault: errors.join('\n') };
  return scenarios.length > 0 ? { path, scenarios } : { path, scenarios, fault: 'it holds no scenario' };
}

/** The feature file `path` of a copy. */
function featureIn(facts: ChangeFacts, copy: Copy, path: string): Feature {
  let text;
  try {
    text = readFileSync(join(copy.root, path), 'utf8');
  } catch {
    return { path, scenarios: [], fault: 'it cannot be read' };
  }
  return featureOf(facts, path, text);
}

/** A scenario the starting commit already has: where it is now, and where it was. */
interface Kept {
  readonly now: Scenario;
  readonly then: Scenario;
}

/**
 * The scenarios of the feature files `own` of the change, against those of the starting commit in the files the change
 * edits or removes. One with the same file, title and steps is the same; then one with the same title and the same steps
 * of its own, wherever its file moved and whatever its `Background` became. Each stands for one scenario alone.
 */
function pairUp(place: Place, facts: ChangeFacts, own: readonly Feature[]) {
  const left = facts.files
    .filter(({ status, path }) => status !== 'A' && isFeature(path))
    .map(
      ({ path }) => [path, git(place, place.worktree, 'cat-file', 'blob', `${facts.start}:${path}`)] as const,
    )
    .flatMap(([path, text]) => featureOf(facts, path, text).scenarios);
  return pairScenarios(
    left,
    own.flatMap(({ scenarios }) => scenarios),
  );
}

/** Match without using a prior scenario twice. Only an edited scenario in its original file is not a removal. */
export function pairScenarios(previous: readonly Scenario[], current: readonly Scenario[]) {
  const left = [...previous];
  const kept: Kept[] = [];
  const pair = (scenarios: readonly Scenario[], same: (now: Scenario, then: Scenario) => boolean) =>
    scenarios.filter((now) => {
      const found = left.findIndex((then) => now.title === then.title && same(now, then));
      if (found >= 0) kept.push({ now, then: left.splice(found, 1)[0]! });
      return found < 0;
    });
  const unlike = pair(current, (now, then) => now.path === then.path && now.steps === then.steps);
  const added = pair(unlike, (now, then) => now.own === then.own);
  const edited = new Set(added.map(({ path, title }) => JSON.stringify([path, title])));
  const removed = left.filter(({ path, title }) => !edited.has(JSON.stringify([path, title])));
  return { added, kept, removed };
}

const keyOf = ({ path, line }: { path: string; line: number }) => JSON.stringify([path, line]);

/** What the runner recorded of a run, message by message, up to its end whatever ended it. */
export function readRecord(file: string, root: string) {
  const byPickle = new Map<string, { path: string; line: number }>();
  const byCase = new Map<string, { path: string; line: number }>();
  const results = new Map<string, Result>();
  const unloaded: Fault[] = [];
  let current: { path: string; key: string; startedAt: number; result: Result } | undefined;
  const starts: (string | undefined)[] = [];
  let finishCount = 0;
  const hookFailures: string[] = [];
  let lastFinish: { testRunStartedId?: string; success: boolean } | undefined;
  // After the last line there is nothing, or the start of the message that a signal cut.
  const text = told(file, root);
  const lines = text.split('\n').slice(0, -1);
  // Cucumber Messages 32.3.1: testRunStarted.id, testRunFinished.testRunStartedId and success,
  // testRunHookFinished.result (the pinned Cucumber 12.9.0 worker emits this before throwing on a failed hook).
  for (const line of lines) {
    const {
      pickle,
      testCase,
      testCaseStarted,
      testStepFinished,
      testCaseFinished,
      testRunStarted,
      testRunFinished,
      testRunHookFinished,
      missing,
    } = JSON.parse(line);
    if (testRunStarted) starts.push(testRunStarted.id);
    lastFinish = testRunFinished;
    if (testRunFinished) finishCount += 1;
    if (testRunHookFinished?.result.status === 'FAILED')
      hookFailures.push(testRunHookFinished.result.message ?? 'FAILED');
    if (missing) unloaded.push(missing);
    if (pickle) byPickle.set(pickle.id, { path: pickle.uri, line: pickle.location.line });
    if (testCase) byCase.set(testCase.id, byPickle.get(testCase.pickleId)!);
    if (testCaseStarted) {
      const at = byCase.get(testCaseStarted.testCaseId)!;
      const { seconds, nanos } = testCaseStarted.timestamp;
      const startedAt = seconds * 1000 + nanos / 1_000_000;
      current = {
        path: at.path,
        key: keyOf(at),
        startedAt,
        result: { status: 'passed', why: 'all observed steps passed' },
      };
    }
    if (testStepFinished) {
      const { status, message } = testStepFinished.testStepResult;
      const { result } = current!;
      // What failed first is the reason, and a hook can fail after a step, or after one that skips the scenario.
      if (status === 'SKIPPED' && result.status === 'passed')
        current!.result = { status: 'skipped', why: 'it skips itself' };
      if (status !== 'SKIPPED' && status !== 'PASSED' && result.status !== 'failed')
        current!.result = { status: 'failed', why: message ?? status };
    }
    if (testCaseFinished) {
      results.set(current!.key, current!.result);
      current = undefined;
    }
  }
  const success =
    starts.length === 1 &&
    typeof starts[0] === 'string' &&
    starts[0] !== '' &&
    finishCount === 1 &&
    lastFinish !== undefined &&
    text.endsWith('\n') &&
    lastFinish.testRunStartedId === starts[0] &&
    typeof lastFinish.success === 'boolean'
      ? lastFinish.success
      : undefined;
  return { results, unloaded, current, success, hookFailures };
}

/** Whether the overall runner evidence agrees with the case observations. A failed batch need not fail every case. */
export function consistentRun(
  { code, stopped, signal }: Pick<Run, 'code' | 'stopped' | 'signal'>,
  success: boolean | undefined,
  failedCase: boolean,
): boolean {
  return (
    !stopped &&
    signal === null &&
    (success === true ? code === 0 && !failedCase : success === false && code === 1 && failedCase)
  );
}

/** The path of a feature file as Cucumber reads it literally: a glob, whose signs are each put in a class. */
function literal(path: string): string {
  const escaped = path.replace(/[?*()[\]{}]/g, '[$&]');
  const at = escaped.lastIndexOf('/') + 1;
  return escaped[at] === '@' ? escaped.slice(0, at) + '[@]' + escaped.slice(at + 1) : escaped;
}

/**
 * The runner writes its messages here, each before it goes on: a file it writes at its own pace loses those of a
 * scenario that ends the process, or that never gives it the hand back.
 */
const recorder = (file: string) => `import { appendFileSync } from 'node:fs';
export default {
  type: 'formatter',
  formatter: ({ on }) =>
    on('message', (message) => appendFileSync(${JSON.stringify(file)}, JSON.stringify(message) + '\\n')),
};
`;
/** The step files of the replay profile, each loaded by itself: one that does not load is recorded, and left out. */
const loader = (file: string, profiles: string) => `import { appendFileSync, globSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { replay } from ${JSON.stringify(profiles)};
for (const place of replay.import.flatMap((files) => globSync(files).sort()))
  try {
    await import(pathToFileURL(place).href);
  } catch (error) {
    const missing = { what: 'Does not load there:', place: JSON.stringify(place), why: String(error?.stack ?? error) };
    appendFileSync(${JSON.stringify(file)}, JSON.stringify({ missing }) + '\\n');
  }
`;

/** How the runner is told which step files to load: by the profile, or by a file of its own that leaves some out. */
function stepFiles(copy: Copy, folder: string, record: string, leavesOut: boolean): string[] {
  if (!leavesOut) return ['--profile', 'replay'];
  const profiles = pathToFileURL(join(copy.root, 'cucumber.mjs')).href;
  const load = join(folder, 'load.mjs');
  writeFileSync(load, loader(record, profiles));
  const profile = `{ ...replay, import: [${JSON.stringify(load)}] }`;
  const config = join(folder, 'config.mjs');
  writeFileSync(config, `import { replay } from ${JSON.stringify(profiles)};\nexport default ${profile};\n`);
  return ['--config', relative(copy.root, config)];
}

/** Interpret the observations of one runner before scheduling its remaining files. This calculation
 * does not start a process, and it preserves the case-level observations of an incomplete batch. */
export function interpretBatch(
  scenarios: readonly Pick<Scenario, 'path' | 'line'>[],
  left: readonly string[],
  read: ReturnType<typeof readRecord>,
  { code, stopped, signal, ending, said }: Run,
  began: number,
  lasted: number,
): { results: Map<string, Result>; reached: number } {
  const { current } = read;
  const results = new Map<string, Result>();
  /** What became of a scenario that did not end. */
  const unended = (key: string): Result => {
    const isCurrent = key === current?.key;
    if (stopped && isCurrent && lasted > 2 * (current.startedAt - began))
      return {
        status: 'hung',
        why: 'it was still running when the time ended, after more of it than all that was played before it',
      };
    if (stopped) return { status: 'late', why: '' };
    // Node ends itself with SIGABRT when it has no memory left: any other signal comes from outside.
    if (signal !== null && signal !== 'SIGABRT')
      return { status: 'killed', why: `something outside the check ended its runner (${ending})` };
    return isCurrent
      ? { status: 'failed', why: `it ended its runner (${ending})\n${said}` }
      : { status: 'unreached', why: `its runner ended before it began (${ending})\n${said}` };
  };
  // Up to the file of the scenario it ended in, when it ended in one; all of them otherwise.
  const reached = current && !stopped ? left.indexOf(current.path) + 1 : left.length;
  if (reached === 0) throw Error('no file of the selection matches the last case of the runner');
  const done = left.slice(0, reached);
  const played = scenarios.filter(({ path }) => done.includes(path));
  // A normal mixed batch exits 1 because a case failed. Its other cases can still establish a pass.
  // In contrast, AfterAll may throw after every case passed, before testRunFinished is emitted.
  const explained = [...read.results.values()].some(({ status }) => status === 'failed');
  const complete = consistentRun({ code, stopped, signal }, read.success, explained);
  // If a case itself was interrupted, preserve earlier observations; the interrupted case already
  // names the missing result. Do not lose that information in a batch whose runner has no finish.
  const partial =
    read.success === undefined &&
    current !== undefined &&
    played.some((scenario) => keyOf(scenario) === current.key);
  for (const scenario of played) {
    const key = keyOf(scenario);
    const observed = read.results.get(key);
    const result = observed ?? unended(key);
    if (read.hookFailures.length > 0) {
      const hook = `A test-run hook failed${observed?.status === 'passed' ? ' after this scenario passed' : ''}:\n${read.hookFailures.join('\n')}`;
      results.set(
        key,
        observed && result.status !== 'passed'
          ? { ...result, why: `${result.why}\n${hook}` }
          : { status: 'run_failed', why: hook },
      );
    } else if (observed && !complete && !partial) {
      const why = `the runner has no consistent terminal result (${ending}).`;
      results.set(
        key,
        result.status === 'passed'
          ? { status: 'unfinished', why: `Its steps passed, but ${why}` }
          : { ...result, uncertain: true, why: `${result.why}\nAlso, ${why}` },
      );
    } else results.set(key, result);
  }
  return { results, reached };
}

/** Separate known scenario facts from the cases that still need to be played. */
export function plannedScenarios(scenarios: readonly Scenario[]): {
  results: Map<string, Result>;
  unplayed: Scenario[];
} {
  const results = new Map<string, Result>();
  const unplayed: Scenario[] = [];
  for (const scenario of scenarios) {
    const { result } = scenario;
    if (result === undefined) unplayed.push(scenario);
    else results.set(keyOf(scenario), result);
  }
  return { results, unplayed };
}

/** The Cucumber options describe both the supported tags and the format the host reads. */
export function runnerOptions(folder: string, format: string): string[] {
  return ['--tags', 'not ' + database(), '--format', `"${pathToFileURL(format).href}":"${folder}/unused"`];
}

/** The recording grows during a run; the immutable helpers do not. */
export const runnerHelpers = (folder: string) => contents(folder, (path) => path !== 'messages.ndjson');

type Recording = Pick<import('node:fs').Stats, 'dev' | 'ino' | 'isFile'>;

/** A recording's identity is independent of the text that is appended to it. */
export function withRecording<T>(before: Recording, after: Recording, read: () => T): T {
  if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino)
    throw Error('the runner recording was replaced');
  return read();
}

/**
 * A single entry diagnostic of an unchanged launcher is a problem of the machine, not a change refusal. The lines by
 * which the entry names what an ended run left (`RUNTIME_REMOVAL_FAILED`) refuse nothing: the runner starts after them.
 */
export function withEntryDiagnostic<T>(said: string, taken: readonly ChangedFile[], read: () => T): T {
  if (
    /^(?:\.\/)?aos: .*\n$/.test(said.replace(/^(?:aos: RUNTIME_REMOVAL_FAILED .*\n)+/, '')) &&
    !taken.some(({ path }) => isEntry(path))
  )
    throw Error(`the entry of the repository started no runner: ${said}`);
  return read();
}

/** Each new runner loads all the files again; retain the last available observations. */
export function latestUnloaded(previous: Fault[], next: Fault[]): Fault[] {
  return next.length === 0 ? previous : next;
}

/**
 * What became of each of `scenarios`, their files played by the entry of the repository until `until`. A runner that
 * ends in the middle of one leaves the others of its file, and another starts with the files after it. Throws when the
 * entry starts no runner, unless the change edits what it reads.
 */
export function play(
  place: Place,
  copy: Copy,
  scenarios: readonly Scenario[],
  until: number,
  leavesOut = false,
): { results: Map<string, Result>; unloaded: Fault[] } {
  const { results, unplayed } = plannedScenarios(scenarios);
  let unloaded: Fault[] = [];
  let left = [...new Set(unplayed.map(({ path }) => path))];
  while (left.length > 0) {
    const folder = mkdtempSync(join(place.folder, 'played-'));
    const [record, format] = [join(folder, 'messages.ndjson'), join(folder, 'record.mjs')];
    // Empty until the runner writes in it, which it may never do.
    writeFileSync(record, '');
    writeFileSync(format, recorder(record));
    const runner = ['node', 'node_modules/@cucumber/cucumber/bin/cucumber.js'];
    const asked = runnerOptions(folder, format);
    verifyCopy(copy);
    const steps = stepFiles(copy, folder, record, leavesOut);
    const helpers = runnerHelpers(folder);
    const recording = lstatSync(record);
    const began = place.now();
    const command = ['./aos', '--', ...runner, ...steps, ...asked, ...left.map(literal)];
    const ended = run(place, copy.root, command, until);
    const { said } = ended;
    const lasted = place.now() - began;
    verifyCopy(copy);
    unchanged(
      helpers,
      contents(folder, (path) => helpers.has(path)),
    );
    const read = withRecording(recording, lstatSync(record), () =>
      withEntryDiagnostic(said, copy.taken, () => readRecord(record, copy.root)),
    );
    unloaded = latestUnloaded(unloaded, read.unloaded);
    const batch = interpretBatch(unplayed, left, read, ended, began, lasted);
    for (const [key, result] of batch.results) results.set(key, result);
    left = left.slice(batch.reached);
  }
  return { results, unloaded };
}

const size = (text: string) => Buffer.byteLength(text);
/** The start of a text in at most `bytes` bytes, no character cut. */
function head(text: string, bytes: number): string {
  if (size(text) <= bytes) return text;
  const kept = Buffer.from(text).subarray(0, Math.max(0, bytes - size('…')));
  return new TextDecoder().decode(kept, { stream: true }) + '…';
}

/** What failed and where, with the reason under it. */
interface Fault {
  readonly what: string;
  readonly place: string;
  readonly why: string;
}
/** Some lines of a page: the failures that have one reason, or a list of places, which has none. */
interface Part {
  readonly what: string;
  readonly places: readonly string[];
  readonly why?: string;
}

/** The failures that are the same thing for the same reason, together. */
function together(faults: readonly Fault[]): Part[] {
  const parts = new Map<string, Part & { places: string[] }>();
  for (const { what, place, why } of faults) {
    const key = JSON.stringify([what, why]);
    if (!parts.has(key)) parts.set(key, { what, places: [], why });
    parts.get(key)!.places.push(place);
  }
  return [...parts.values()];
}

/** A text that can be cut, in at most as many bytes as it is given: how many it needs, whole and at least. */
interface Piece {
  readonly whole: number;
  readonly least: number;
  readonly cut: (bytes: number) => string;
}
const uncut = (text: string): Piece => ({ whole: size(text), least: size(text), cut: () => text });

/** A reason under its failure. A page keeps 200 bytes of it at least: what failed is said in its first line. */
function reason(why: string): Piece {
  const lines = why.trimEnd().split('\n');
  const text = lines.map((said) => `    | ${said}`).join('\n');
  const whole = size(text) + 1;
  return { whole, least: Math.min(whole, 200), cut: (bytes) => head(text, bytes - 1) + '\n' };
}

/** The places a part names, one a line, and how many it does not when they are cut. */
function names(what: string, places: readonly string[]): Piece[] {
  const all = places.map((place) => `    ${place}\n`);
  const cut = (bytes: number) => {
    const first = (kept: number) => what + '\n' + all.slice(0, kept).join('');
    if (size(first(all.length)) <= bytes) return first(all.length);
    const counted = (kept: number) => `${first(kept)}    and ${all.length - kept} more, not named here\n`;
    // The whole list has already been considered. Even with zero omissions, its counted
    // form is too large. Decrease the count until the next complete prefix fits.
    let kept = all.length;
    while (kept > 0 && size(counted(kept)) > bytes) kept -= 1;
    return counted(kept);
  };
  const [whole, least] = [size(cut(Infinity)), size(cut(0))];
  return all.length > 0 ? [{ whole, least: Math.min(whole, least), cut }] : [];
}

const pieces = ({ what, places, why }: Part): Piece[] =>
  why === undefined
    ? names(what, places)
    : [
        uncut(`${what} ${places[0]}`.trimEnd() + '\n'),
        reason(why),
        ...names('For the same reason:', places.slice(1)),
      ];

/**
 * The page of a check, within the bytes the host keeps of its output, so that it cuts none itself. The summary is whole.
 * Each reason is there once, under the first failure that has it; where the page cannot hold the start of them all, the
 * last ones are left out and counted. What is left goes to the pieces that are cut, in equal shares, the shortest first.
 */
export function page(
  facts: Pick<ChangeFacts, 'outputBytes'>,
  summary: readonly string[],
  parts: readonly Part[],
): string {
  const top = summary.join('\n') + '\n';
  const failures = parts.filter(({ why }) => why !== undefined);
  const laid = (kept: number) => {
    const out = failures.slice(kept);
    const places = out.flatMap((part) => part.places.map((place) => `${part.what} ${place}`));
    return [
      ...parts.filter((part) => !out.includes(part)).flatMap(pieces),
      ...names('For other reasons:', places),
    ];
  };
  const room = (all: readonly Piece[]) =>
    facts.outputBytes - size(top) - all.reduce((sum, { least }) => sum + least, 0);
  let kept = failures.length;
  while (kept > 1 && room(laid(kept)) < 0) kept -= 1;
  const all = laid(kept);
  let left = Math.max(0, room(all));
  const wants = ({ whole, least }: Piece) => whole - least;
  const texts = new Map<Piece, string>();
  for (const [at, piece] of [...all].sort((one, other) => wants(one) - wants(other)).entries()) {
    const share = Math.min(wants(piece), Math.floor(left / (all.length - at)));
    const text = piece.cut(piece.least + share);
    // Lines are not cut in two: what a list does not use goes to the next pieces.
    left -= size(text) - piece.least;
    texts.set(piece, text);
  }
  return head(top + all.map((piece) => texts.get(piece)).join(''), facts.outputBytes);
}

const at = ({ path, line, title }: Scenario) =>
  `${JSON.stringify(path)} line ${line} ${JSON.stringify(title)}`;
/** A scenario, and what became of it. */
interface Seen {
  readonly scenario: Scenario;
  readonly result: Result;
}
const seenIn = (results: ReadonlyMap<string, Result>, scenarios: readonly Scenario[]): Seen[] =>
  scenarios.map((scenario) => ({ scenario, result: results.get(keyOf(scenario))! }));
const those = (seen: readonly Seen[], ...statuses: Status[]) =>
  seen.filter(({ result }) => statuses.includes(result.status));
const faults = (what: string, seen: readonly Seen[]): Fault[] =>
  seen.map(({ scenario, result }) => ({ what, place: at(scenario), why: result.why }));

/** The facts of what became of a scenario, of those the table asks for. */
const factsOf = ({ status, uncertain }: Result) => ({
  passes: status === 'passed',
  unplayable: status === 'database' || status === 'sandbox',
  fails: status === 'failed' || status === 'skipped' || status === 'unreached' || status === 'run_failed',
  hangs: status === 'hung',
  // An inconsistent or missing overall result provides no more evidence than an interrupted runner.
  killed: status === 'killed' || status === 'unfinished' || uncertain === true,
});

const unplayed = (why: string, places: readonly string[]): Part => ({
  what: `Not played, wholly or in part, since ${why}:`,
  places: [...new Set(places)],
});

/** What was not played, and why: the scenarios of the change by their titles, the others by their files. */
function notPlayed(own: readonly Seen[], others: readonly Seen[]): Part[] {
  const because = (status: Status, why: string) =>
    unplayed(why, [
      ...those(own, status).map(({ scenario }) => at(scenario)),
      ...those(others, status).map(({ scenario }) => JSON.stringify(scenario.path)),
    ]);
  return [
    because('sandbox', 'they start sandboxes, and this check is one'),
    because('database', `their tag ${database()} asks for a database this check does not have`),
    because('killed', 'something outside the check ended their runner'),
    because('late', 'no time was left'),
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

/** What a check ends with, `first` being the line of each outcome it can have. */
const ends = (
  facts: ChangeFacts,
  outcome: Outcome,
  first: Readonly<Partial<Record<Outcome, string>>>,
  summary: readonly string[],
  parts: readonly Part[],
): Played => ({
  code: ({ accepted: 0, refused: 1, not_established: 75 } as const)[outcome],
  output: page(facts, [first[outcome]!, ...summary], parts),
});

/** What the compilation of the change says of it. */
function compilation(facts: ChangeFacts, { compiled }: Copy): { outcome: Outcome; ended: Played } {
  const verdict = verdictOf(facts, {
    passes: compiled.code === 0,
    added: true,
    fails: isDiagnosed(compiled),
  });
  const outcome = outcomeOf(facts, [verdict]);
  const first = {
    accepted: 'The change compiles.',
    refused: 'Refused: the change does not compile.',
    not_established: 'Not established: the compiler did not end, and nobody saw whether the change compiles.',
  };
  const said = { what: 'What tsc says:', places: [''], why: compiled.said };
  const parts = outcome === 'refused' ? [said] : [];
  return { outcome, ended: ends(facts, outcome, first, [compiledLine(compiled), ...heading(facts)], parts) };
}

/** The change compiles. */
const compile = (facts: ChangeFacts, place: Place): Played =>
  compilation(facts, copyOf(place, facts, facts.files)).ended;

/** The feature files of the change. */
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

/** What the scenarios of the starting commit say of the change. */
interface Compared {
  readonly outcome: Outcome;
  /** How many pass. */
  readonly passed: number;
  readonly broken: Fault[];
  readonly already: string[];
  readonly open: Fault[];
}

/**
 * Each file where a scenario of the starting commit was not seen to pass is played alone in a copy of the starting
 * commit: the check has no database, no network and no socket, and a scenario can fail for want of them. What fails there
 * too says nothing of the change. The files of what passes there, or was killed before, are played once more with the
 * change: only one that fails twice with it, and passes without it, in the same conditions, is a fault of the change.
 */
function compare(
  facts: ChangeFacts,
  place: Place,
  copy: Copy,
  kept: readonly Kept[],
  first: ReadonlyMap<string, Result>,
  until: number,
): Compared {
  const firstOf = ({ now }: Kept) => first.get(keyOf(now))!;
  const asked = kept.filter((each) => factsOf(firstOf(each)).fails || factsOf(firstOf(each)).killed);
  const [broken, already, open]: [Fault[], string[], Fault[]] = [[], [], []];
  const passed = kept.filter((each) => factsOf(firstOf(each)).passes).length;
  let held = 0;
  // The table only asks whether a refusal or unseen case exists, not how many.
  const verdicts = new Set<Verdict>();
  if (asked.length > 0) judgeAsked();
  function judgeAsked(): void {
    const thenIn = asked.map(({ then }) => then);
    const start = play(place, copyOf(place, facts, []), thenIn, until).results;
    const thenOf = ({ then }: Kept) => factsOf(start.get(keyOf(then))!);
    const unsettled = asked.filter((each) => thenOf(each).passes || factsOf(firstOf(each)).killed);
    const nowIn = unsettled.map(({ now }) => now);
    const again = play(place, copy, nowIn, until).results;
    for (const each of asked) {
      const result = again.get(keyOf(each.now)) ?? firstOf(each);
      const [before, second, then] = [factsOf(firstOf(each)), factsOf(result), thenOf(each)];
      const verdict = verdictOf(facts, {
        ...second,
        // One that failed once is told, though it passes the next time.
        passes: before.killed && second.passes,
        killed: second.killed || then.killed,
        passes_at_start: then.passes,
      });
      const where = at(each.now);
      if (verdict === 'holds') held += 1;
      else if (verdict === 'refuses')
        broken.push({
          what: 'Passes on the starting commit, fails with the change:',
          place: where,
          why: result.why,
        });
      else if (verdict === 'told' && second.fails && then.fails) already.push(where);
      else open.push({ what: 'Not settled:', place: where, why: firstOf(each).why });
      verdicts.add(verdict);
    }
  }
  return { outcome: outcomeOf(facts, [...verdicts]), passed: passed + held, broken, already, open };
}

/**
 * The scenarios the change adds or edits pass, and those the starting commit already has still do. The table says what
 * refuses: of the first, one that was seen not to pass; of the others, only one the change makes fail.
 */
function scenarios(facts: ChangeFacts, place: Place): Played {
  const copy = copyOf(place, facts, facts.files);
  const { outcome: compiles, ended } = compilation(facts, copy);
  if (compiles !== 'accepted') return ended;
  const top = [compiledLine(copy.compiled), ...heading(facts)];
  // To end takes no more than to begin did: what was measured is kept for it.
  const until = facts.deadline - copy.tookMs;
  const own = ownFeatures(facts).map((path) => featureIn(facts, copy, path));
  const { added, kept, removed } = pairUp(place, facts, own);
  const { results } = play(place, copy, [...added, ...kept.map(({ now }) => now)], until);
  const seen = seenIn(results, added);
  const verdictOfOne = ({ result }: Seen) => verdictOf(facts, { ...factsOf(result), added: true });
  const refused = seen.filter((one) => verdictOfOne(one) === 'refuses');
  const unread = own.filter(({ fault }) => fault !== undefined);
  const outcome = outcomeOf(facts, [
    ...unread.map(() => verdictOf(facts, { added: true, fails: true })),
    ...seen.map(verdictOfOne),
  ]);
  const passing = those(seen, 'passed');
  const shown = `Scenarios the change adds or edits: ${passing.length} pass, ${refused.length} do not, ${added.length - passing.length - refused.length} not played.`;
  const passes = { what: 'Passes:', places: passing.map(({ scenario }) => at(scenario)) };
  if (outcome !== 'accepted')
    return ends(
      facts,
      outcome,
      {
        refused: 'Refused: what the change adds or edits is not shown to pass.',
        not_established: 'Not established: nobody saw whether what the change adds or edits passes.',
      },
      [
        shown,
        `Feature files of the change that could not be played: ${unread.length}.`,
        'The scenarios the starting commit already has were not judged.',
        ...top,
      ],
      [
        ...together([
          ...unreadable(unread),
          ...faults('Does not pass:', refused),
          ...faults('Run did not establish a pass:', those(seen, 'unfinished')),
        ]),
        ...notPlayed(seen, []),
        // A builder needs the room of the page for what it has to repair.
        ...(outcome === 'refused' ? [] : [passes]),
      ],
    );
  const { components, paths } = neighbours(facts, copy);
  const beside = paths.map((path) => featureIn(facts, copy, path));
  const others = beside.flatMap((feature) => feature.scenarios);
  // Kept twice: to make a copy of the starting commit, and to play in it.
  const second = play(place, copy, others, until - 2 * copy.tookMs);
  const all = [...kept, ...others.map((scenario) => ({ now: scenario, then: scenario }))];
  const known = new Map([...results, ...second.results]);
  const compared = compare(facts, place, copy, all, known, until);
  const { passed, broken, already, open } = compared;
  const before = seenIn(
    known,
    all.map(({ now }) => now),
  );
  return ends(
    facts,
    compared.outcome,
    {
      accepted: 'Nothing that was played refuses the change.',
      refused: 'Refused: the change makes scenarios of the starting commit fail.',
      not_established:
        'Not established: nobody saw what the change makes of a scenario of the starting commit.',
    },
    [
      shown,
      `Feature files played beside them: those of ${components.length > 0 ? components.join(', ') : 'no component'}. The Gate alone plays the others.`,
      `Scenarios the starting commit already has: ${passed} pass, ${broken.length} fail with the change alone, ${already.length} fail without it too, ${open.length} not settled, ${all.length - passed - broken.length - already.length - open.length} not played.`,
      `Scenarios of the starting commit the change removes: ${removed.length}.`,
      ...top,
    ],
    [
      ...together([...broken, ...open]),
      { what: 'Fail without the change too:', places: already },
      { what: 'Removed by the change:', places: removed.map(at) },
      ...notPlayed(
        seen,
        before.filter(({ result }) => result.status !== 'killed'),
      ),
      unplayed(
        'they were still running when the time ended',
        those(before, 'hung').map(({ scenario }) => JSON.stringify(scenario.path)),
      ),
      unplayed(
        'they hold nothing that can be played',
        beside.flatMap(({ path, fault }) => (fault === undefined ? [] : [JSON.stringify(path)])),
      ),
      passes,
    ],
  );
}

/** The feature files nothing can be played of. */
const unreadable = (features: readonly Feature[]): Fault[] =>
  features.map(({ path, fault }) => ({ what: 'Not played:', place: JSON.stringify(path), why: fault! }));

/**
 * The scenarios of the change against the code of the starting commit: a fact, which refuses nothing. A scenario green
 * there does not show that the change was needed, and a refactoring has no other kind: the reviews are told, and judge.
 * A step file that names what the starting commit does not have is left out, and the scenarios that need it are said.
 */
function witness(facts: ChangeFacts, place: Place): Played {
  const asked = ownFeatures(facts);
  if (asked.every(startsSandboxes)) {
    const none =
      'The change adds or edits no feature file this check can play: it says nothing of the starting commit.';
    const sandboxes = unplayed(
      'they start sandboxes, and this check is one',
      asked.map((path) => JSON.stringify(path)),
    );
    return { code: 0, output: page(facts, [none, ...heading(facts)], [sandboxes]) };
  }
  const tests = facts.files.filter(({ path }) => isTest(path));
  const copy = copyOf(place, facts, tests);
  const own = asked.map((path) => featureIn(facts, copy, path));
  const { added, kept } = pairUp(place, facts, own);
  const now = kept.map((each) => each.now);
  const { results, unloaded } = play(place, copy, [...added, ...now], facts.deadline - copy.tookMs, true);
  // A step that has no definition is one nobody wrote only when every step file was loaded.
  const needsOne = ({ result }: Seen) => unloaded.length > 0 && result.why === 'UNDEFINED';
  const seen = seenIn(results, added);
  const before = seenIn(results, now);
  const observations = [...seen, ...before];
  const red = (of: readonly Seen[]) => those(of, 'failed').filter((one) => !needsOne(one));
  const green = those(seen, 'passed');
  const colours = (of: readonly Seen[]) => {
    const [reds, greens] = [red(of).length, those(of, 'passed').length];
    return `${reds} red, ${greens} green, ${of.length - reds - greens} not played`;
  };
  const why = () => {
    if (added.length === 0) return 'it found no scenario the change adds or edits';
    if (unloaded.length > 0) return 'step files it needs do not load on the code of the starting commit';
    return 'none of its scenarios was played to its end there';
  };
  const played =
    'The code of the starting commit, played with the tests of the change. This check refuses nothing.';
  const nothing = red(seen).length + green.length === 0;
  const outcome = outcomeOf(
    facts,
    observations.filter(({ result }) => factsOf(result).killed).map(() => verdictOf(facts, { killed: true })),
  );
  return ends(
    facts,
    outcome,
    {
      accepted: nothing ? `This check establishes nothing of the change: ${why()}.\n${played}` : played,
      not_established: observations.some(({ result }) => result.status === 'unfinished' || result.uncertain)
        ? `Not established: a runner has no consistent terminal result.\n${played}`
        : `Not established: something outside the check ended a runner.\n${played}`,
    },
    [
      `Scenarios the change adds or edits: ${colours(seen)}.`,
      `Scenarios the starting commit already has in the same files: ${colours(before)}.`,
      `Step files that do not load there, and were left out: ${unloaded.length}.`,
      `Taken from the change: its ${tests.length} files under a folder of features. Left as they were: ${facts.files.length - tests.length}.`,
      compiledLine(copy.compiled),
      ...heading(facts),
    ],
    [
      ...together([
        ...unloaded,
        ...unreadable(own.filter(({ fault }) => fault !== undefined)),
        ...faults('Not played:', those(observations, 'unreached', 'skipped', 'hung')),
        ...faults('Run did not establish a pass:', those(observations, 'run_failed', 'unfinished')),
        ...faults('Red, of the change:', red(seen)),
      ]),
      { what: 'Green, of the change:', places: green.map(({ scenario }) => at(scenario)) },
      ...together(faults('Red, already there:', red(before))),
      unplayed(
        'a step of theirs is not written, or is in a file that does not load there',
        observations.filter(needsOne).map(({ scenario }) => at(scenario)),
      ),
      ...notPlayed(observations, []),
    ],
  );
}

/** Both the launcher rules and the copy accept only literal, repository-relative paths. */
export const literalPath = (path: string) => path.split('/').every((part) => /^[\w][\w.-]*$/.test(part));

/** npm's literal selectors are narrower here than on the CLI. Keep whole feature files on the
 * physical tree and count the exact scenarios (including examples) and steps from the launcher's Gherkin. */
function selection(facts: ChangeFacts, copy: Copy, paths: readonly string[]) {
  if (!Array.isArray(paths) || !paths.length || new Set(paths).size !== paths.length) return;
  const cases: Scenario[] = [];
  let steps = 0;
  for (const path of paths) {
    if (typeof path !== 'string' || !isFeature(path) || !literalPath(path) || !copy.files.has(path)) return;
    const file = join(copy.root, path);
    if (!lstatSync(file).isFile() || realpathSync.native(file) !== file) return;
    const feature = featureIn(facts, copy, path);
    if (feature.fault || feature.scenarios.some(({ result }) => result !== undefined)) return;
    cases.push(...feature.scenarios);
    for (const scenario of feature.scenarios) steps += JSON.parse(scenario.steps).length;
  }
  return { cases, scenarios: cases.length, steps };
}

/** Cucumber's summary_helpers prints two consecutive count lines followed by the duration.
 * Only one complete summary with just the passing category can establish a fully played selection. */
export function allSelectedPassed(said: string, scenarios: number, steps: number): boolean {
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'} (${n} passed)`;
  const lines = stripVTControlCharacters(said).trimEnd().split(/\r?\n/);
  const totals = lines.filter((line) => /^\d+ (?:scenarios?|steps?)\b/.test(line));
  return (
    totals.length === 2 &&
    lines.at(-3) === count(scenarios, 'scenario') &&
    lines.at(-2) === count(steps, 'step') &&
    lines.at(-1)!.includes(' (executing steps: ')
  );
}

/** A separate invocation by the host. No command, environment or shell fragment comes from the journal. */
function selectedCheck(facts: ChangeFacts, place: Place, paths: readonly string[]): Played {
  const lines = [`Tree ${facts.tree}.`];
  const refuse = (why: string): Played => ({ code: 1, output: page(facts, [...lines, why], []) });
  const runners = new Set([
    'package.json',
    'package-lock.json',
    '.npmrc',
    'cucumber.mjs',
    'scripts/require-run.mjs',
    'scripts/test-files.mjs',
    'scripts/test-files-plugin.mjs',
    'packages/sandbox/require-run.mjs',
    'packages/sandbox/src/runtime-context.ts',
  ]);
  if (facts.files.some(({ path }) => isEntry(path) || runners.has(path)))
    return refuse('The change edits the verification entry.');
  const copy = copyOf(place, facts, facts.files);
  if (copy.compiled.code !== 0 || copy.compiled.stopped) return refuse('The copy did not compile.');
  const counts = selection(facts, copy, paths);
  if (!counts) return refuse('The feature selection is invalid or cannot be played.');
  const until = facts.deadline - copy.tookMs;
  const invoke = (...args: string[]) => {
    const command = ['./aos', '--', 'npm', 'run', ...args];
    const result = run(place, copy.root, command, until);
    verifyCopy(copy);
    lines.push(`${command.join(' ')}: ${result.ending}.`);
    return result;
  };
  const compiled = invoke('typecheck');
  if (compiled.code !== 0 || compiled.stopped) return refuse('Typecheck failed.');
  const tests = invoke('test:files', '--', ...paths);
  const { scenarios, steps } = counts;
  if (tests.code !== 0 || tests.stopped || !allSelectedPassed(tests.said, scenarios, steps))
    return refuse('The exact selection was not shown to pass.');
  // A test can print a convincing summary and exit early. Independently require the
  // launcher's event recorder to see every scenario finish on these same bytes.
  const observed = play(place, copy, counts.cases, until);
  if (
    observed.unloaded.length ||
    seenIn(observed.results, counts.cases).some(({ result }) => result.status !== 'passed')
  )
    return refuse('The launcher could not confirm every scenario by its recorded events.');
  const plural = (n: number, label: string) => `${n} ${label}${n === 1 ? '' : 's'}`;
  lines.push(`${plural(scenarios, 'scenario')} passed, ${plural(steps, 'step')} passed, none skipped.`);
  const output = lines.join('\n') + '\n';
  // Appending a refusal to an already oversized success report would truncate the reason itself.
  if (size(output) > facts.outputBytes)
    return { code: 1, output: page(facts, [lines[0]!, 'The report would be incomplete.'], []) };
  return { code: 0, output };
}

const checks = () => ({ compile, scenarios, witness });

/** The names of the checks of a change: what a step may ask of this program. */
export const changeChecks = (): string[] => Object.keys(checks());

/** One check, in a folder of its own that it leaves nothing of. */
function playIn(name: string, facts: ChangeFacts, worktree: string, host: Host): Played {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'aos-change-')));
  try {
    // The runtime root the entry of the repository asks for (tools/runtime/provision-hosted.sh), in this folder.
    mkdirSync(join(folder, 'root'), { mode: 0o700 });
    writeFileSync(
      join(folder, 'root', '.architect-os-runtime-root'),
      'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
    );
    const place = { ...host, worktree, folder };
    if (name === 'scenarios' && facts.selectedFeatures !== undefined)
      return selectedCheck(facts, place, facts.selectedFeatures);
    return checks()[name as keyof ReturnType<typeof checks>](facts, place);
  } catch (error) {
    if (!(error instanceof Unlinked) || (name === 'scenarios' && facts.selectedFeatures !== undefined))
      throw error;
    const wrong = { what: 'What is wrong:', places: [''], why: error.message };
    const summary = ['Refused: the packages of the change cannot be linked.', ...heading(facts)];
    return { code: 1, output: page(facts, summary, [wrong]) };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

/** One check of a change, `facts` being what the host wrote. One that cannot be played establishes nothing, and says why. */
export function playCheck(
  name: string,
  facts: string,
  worktree: string,
  host: Host = { now: Date.now, start: spawnSync },
): Played {
  let given = { outputBytes: Infinity } as ChangeFacts;
  try {
    given = { ...given, ...(JSON.parse(facts) as ChangeFacts) };
    return playIn(name, given, worktree, host);
  } catch (error) {
    if (name === 'scenarios' && given.selectedFeatures !== undefined)
      return {
        code: 75,
        output: page(given, ['The exact selection could not be verified on the copy.'], []),
      };
    const wrong = { what: `The check ${name}:`, places: [''], why: (error as Error).message };
    return { code: 75, output: page(given, ['Not established: the check could not be played.'], [wrong]) };
  }
}
