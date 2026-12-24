import assert from 'node:assert/strict';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { ClaudeBuilder } from '../../src/builder.js';
import { committedFiles } from '../../src/committed-source.js';
import { inMemoryFreshStage } from '../../src/fresh-stage.js';
import { readPlanFormText } from '../../src/intent-source.js';
import { filePassJournals } from '../../src/pass-journal-file.js';
import { gitPassRepository, pausedWorkRef } from '../../src/pass-repository.js';
import { pausing, StepPaused } from '../../src/paused-pass.js';
import { SandboxError, type SandboxErrorCode } from '../../src/port.js';
import { inMemoryDestinationTree, readReviewPolicy } from '../../src/review-policy.js';
import { requireStepAdmission } from '../../src/step-admission.js';
import type { StepRecord } from '../../src/step-record.js';
import { FileStepStore } from '../../src/step-store-file.js';
import { rootOf, runStep, type StepDependencies } from '../../src/step-tool.js';
import { stepsFolder } from '../../src/steps-folder.js';
import { fingerprintTree, fingerprintWork, writeTreeFingerprint } from '../../src/tree-fingerprint.js';
import { worktreeFiles } from '../../src/worktree-files.js';
import { admittedFixture } from './admission-fixture.js';
import { Given, PKG, Then, When, stored, type SandboxWorld } from './helpers.js';
import { fixtureGit } from './pass-repository.js';

/** The pass of the scenarios: a real repository, store and journal, and a provider that plays what a scenario gives. */
const PASS = 'demo';
const BRANCH = 'step/demo';
/** The hour of the first launch; each later one comes a day after. */
const FIRST_LAUNCH = Date.UTC(2026, 10, 18, 9, 30);

/** What the provider, or the machine, makes of a session or of a check, once. */
interface Incident {
  /**
   * The error of the API; or `time` when the machine is taken back, `silence` when no model says a word, `host` when the
   * sandbox does not start; `limit` when the session is stopped at its own limit.
   */
  readonly what:
    'rate_limit' | 'overloaded' | 'authentication_failed' | 'time' | 'limit' | 'silence' | 'host';
  readonly costUsd?: number;
  /** What the session did in the worktree before. */
  readonly before?: (worktree: string) => void;
  /** The session of the scout it meets, when it is not its first one. */
  readonly page?: number;
}

interface Machine {
  /** Where the worktree, the state of the runs and the folder of the pass are. */
  readonly parent: string;
  readonly worktree: string;
}

interface PausedWorld {
  machine: Machine;
  first: string;
  incidents: Map<string, Incident>;
  launches: number;
  /** Of the last launch: what it started, the limits its sessions had, and how it ended. */
  started: string[];
  limits: { name: string; seconds: number }[];
  ended?: { code: number; stdout: string; stderr: string; progress: string[] };
  builds: { files: string[]; brief: string }[];
  /** The scout "map" gives a full page, then a last one. */
  pages: boolean;
  /** What the check "unit" writes in the worktree. */
  generated?: string;
  /** What someone changes as soon as the work set aside is back. */
  meddled?: string | undefined;
  /** What a session gives, when it is not the answer that passes; the checks that fail; how long each takes. */
  gives: Map<string, unknown>;
  failing: Set<string>;
  seconds: Map<string, number>;
  /** The last line of progress when each session or check of the last launch began. */
  heard: Map<string, string | undefined>;
}
export const paused = (world: SandboxWorld) => stored<PausedWorld>(world, 'pausedPass');

const REVIEW_MODELS: Readonly<Record<string, string>> = {
  'claude-opus-5-5': 'quality',
  'claude-sonnet-5-5': 'security',
};
const session = (model: string, limitSeconds = 60) => ({ model, effort: 'medium', limitSeconds });
const STEP = {
  scouts: [
    { name: 'map', ...session('claude-haiku-5-5', 300) },
    { name: 'tests', ...session('claude-haiku-5-5', 300) },
  ],
  build: session('claude-sonnet-5-5'),
  checks: [
    { name: 'unit', command: ['unit'], limitSeconds: 60 },
    { name: 'lint', command: ['lint'], limitSeconds: 60 },
  ],
  freshInputs: {
    enabled: true,
    count: 2,
    ...session('claude-opus-5-5'),
    validate: { command: ['valid'], limitSeconds: 60 },
    runner: { command: ['run'], limitSeconds: 60 },
    runnerFiles: ['runner.json'],
  },
  reviews: Object.entries(REVIEW_MODELS).map(([model, name]) => ({ name, ...session(model) })),
  parallel: 2,
};

const statesOf = ({ parent }: Machine): string => join(parent, 'root', 'state', 'steps');
const folderOf = ({ parent }: Machine): string => join(parent, 'folders', PASS);
const write = (directory: string, path: string, text = `${path}\n`): void => {
  mkdirSync(dirname(join(directory, path)), { recursive: true });
  writeFileSync(join(directory, path), text);
};

/** A machine with the repository `from`, or a new one, its work branch in a linked worktree. */
function newMachine(world: SandboxWorld, from?: string): Machine {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'aos-paused-')));
  world.cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
  const repo = join(parent, 'repo');
  // Where the resolution of a worktree accepts one: `<repo>/.claude/worktrees/<name>` (src/worktree.ts).
  const worktree = join(repo, '.claude', 'worktrees', 'w');
  if (from === undefined) {
    mkdirSync(repo);
    fixtureGit(repo, 'init', '-q', '-b', 'main');
    write(repo, '.gitignore', '*.log\n');
    write(repo, 'gone.txt');
    write(repo, 'runner.json', '{}\n');
    write(repo, 'features/cited.feature', 'Feature: Cited\n\n  Scenario: One\n    Given it holds\n');
    write(repo, 'src/long.ts', Array.from({ length: 50 }, (_, n) => `line ${n + 1}\n`).join(''));
    fixtureGit(repo, 'add', '-A');
    fixtureGit(repo, 'commit', '-q', '-m', 'first');
    fixtureGit(repo, 'branch', BRANCH);
  } else {
    fixtureGit(parent, 'clone', '-q', '-b', 'main', from, repo);
    fixtureGit(repo, 'branch', BRANCH, `origin/${BRANCH}`);
  }
  fixtureGit(repo, 'worktree', 'add', '-q', worktree, BRANCH);
  const machine = { parent, worktree };
  mkdirSync(statesOf(machine), { recursive: true });
  write(folderOf(machine), 'step.json', `${JSON.stringify(STEP)}\n`);
  write(folderOf(machine), 'brief.md', 'Build the part.\n');
  for (const { name } of STEP.scouts) write(folderOf(machine), `scout.${name}.md`, `${name}\n`);
  return machine;
}

const newWorld = (machine: Machine): PausedWorld => ({
  machine,
  first: fixtureGit(machine.worktree, 'rev-parse', 'HEAD'),
  incidents: new Map(),
  launches: 0,
  started: [],
  limits: [],
  builds: [],
  pages: false,
  gives: new Map(),
  failing: new Set(),
  seconds: new Map(),
  heard: new Map(),
});

/** The stream of a session, as Claude Code 2.1.326 writes one (tools/define/features/fixtures/account-limit.jsonl). */
function stream(
  model: string | undefined,
  result: Readonly<Record<string, unknown>>,
  costUsd: number,
  error?: string,
): string {
  const events = [
    { type: 'system', subtype: 'init', model },
    // The client names the error of the API on the message it writes itself.
    { type: 'assistant', message: { id: 'msg_1', model: model ?? '<synthetic>', usage: {} }, error },
    {
      type: 'result',
      num_turns: 1,
      duration_ms: 1000,
      total_cost_usd: costUsd,
      result: '',
      permission_denials: [],
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      modelUsage: costUsd === 0 ? {} : { [model!]: { costUSD: costUsd } },
      ...result,
    },
  ];
  return events.map((event) => `${JSON.stringify(event)}\n`).join('');
}

const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, n) => ({
    file: 'src/long.ts',
    line: from + n,
    quote: `line ${from + n}`,
    note: 'a line',
  }));

/** What each session gives when nothing stops it. */
function answerOf(p: PausedWorld, name: string, brief: string): unknown {
  if (p.gives.has(name)) return p.gives.get(name);
  // A build has no schema to answer: its result event carries no structured output.
  if (name === 'build') return undefined;
  if (name === 'scout.map' && p.pages)
    return { facts: brief.includes('Facts already given') ? lines(41, 45) : lines(1, 40), open: [] };
  if (name.startsWith('scout.')) return { facts: [], open: [] };
  if (name === 'fresh')
    return {
      inputs: ['one', 'two'].map((title) => ({
        target: 'src/done.ts',
        input: { title, steps: [{ keyword: 'Given', text: `the input ${title}` }] },
        expected: 'it holds',
      })),
      open: [],
    };
  return { verdict: 'accept', findings: [], not_checked: [], criteria: [], claims: [] };
}

function nameOf(tool: string, argv: readonly string[], brief: string): string {
  if (tool === 'scout.json') return `scout.${brief.split('\n')[0]!}`;
  if (tool === 'review.json') return `review.${REVIEW_MODELS[argv[argv.indexOf('--model') + 1]!]!}`;
  return tool === 'code.json' ? 'build' : 'fresh';
}

/** The first effect of the build whose name is the one of a check of the pass or of an invented input. */
const checkName = ([command, path]: readonly string[]): string =>
  path === undefined
    ? `check.${command}`
    : basename(path, '.feature').replace('fresh', command === 'run' ? 'fresh' : 'valid');

/** Take the incident of `name`, when it is for its session number `page`. */
function incidentOf(p: PausedWorld, name: string, page: number): Incident | undefined {
  const incident = p.incidents.get(name);
  if (incident === undefined || (incident.page ?? page) !== page) return undefined;
  p.incidents.delete(name);
  return incident;
}

/** Launch the pass on its machine, as `stepDependencies` puts the real adapters together. */
async function launch(world: SandboxWorld, p = paused(world)): Promise<void> {
  const { machine } = p;
  const { worktree, parent } = machine;
  p.launches++;
  p.started = [];
  p.limits = [];
  const run = `r${p.launches}`;
  const root = (): string => rootOf(worktree);
  const store = new FileStepStore((step) => {
    const outputs = {
      retained: join(statesOf(machine), run, step),
      streams: join(parent, 'root', 'runs', run, step),
    };
    for (const folder of Object.values(outputs)) mkdirSync(folder, { recursive: true, mode: 0o700 });
    return { ...outputs, run };
  });
  const repository = gitPassRepository(root);
  const progress: string[] = [];
  let clock = 0;
  const begins = (name: string): void => {
    p.started.push(name);
    p.heard.set(name, progress.at(-1));
    clock += 1000 * (p.seconds.get(name) ?? 0);
  };
  let left = Infinity;
  let incident: Incident | undefined;
  const provider = pausing(
    {
      async session(tool, argv, brief, limitSeconds, onOutput) {
        const name = nameOf(tool, argv, brief);
        const met = incident;
        if (met?.what === 'host') throw new SandboxError('ISOLATION_UNAVAILABLE', 'no sandbox');
        begins(name);
        p.limits.push({ name, seconds: limitSeconds });
        if (name === 'build') {
          const files = ['src/part.ts', 'src/done.ts', 'gone.txt'].filter((path) =>
            existsSync(join(worktree, path)),
          );
          p.builds.push({ files, brief });
          if (met === undefined) write(worktree, 'src/done.ts');
        }
        met?.before?.(worktree);
        // A page of facts takes ten seconds; nothing else takes any.
        if (name === 'scout.map' && p.pages) clock += 10_000;
        const model = argv[argv.indexOf('--model') + 1]!;
        const costUsd = met?.costUsd ?? (met === undefined ? 0.25 : 0);
        const served = met === undefined || costUsd > 0 ? model : undefined;
        const result =
          met === undefined
            ? { subtype: 'success', is_error: false, structured_output: answerOf(p, name, brief) }
            : { subtype: 'success', is_error: true };
        onOutput(Buffer.from(stream(served, result, costUsd, met?.what)));
        return {
          exitCode: met === undefined ? 0 : 1,
          stopped: met?.what === 'time' || met?.what === 'limit',
        };
      },
      async check(command) {
        if (incident?.what === 'host') throw new SandboxError('ISOLATION_UNAVAILABLE', 'no sandbox');
        const name = checkName(command);
        begins(name);
        if (command[0] === 'unit' && p.generated !== undefined) write(worktree, p.generated);
        return {
          exitCode: incident === undefined ? Number(p.failing.has(name)) : null,
          stopped: incident !== undefined,
          output: '',
          cut: false,
        };
      },
    },
    () => left,
  );
  // What meets the session or the check that is asked for now: its machine is taken back before its own limit ends.
  const meet = (name: string, page = 1): void => {
    incident = incidentOf(p, name, page);
    left = incident?.what === 'time' ? 30 : Infinity;
  };
  const asked = new Map<string, number>();
  const playSession: StepDependencies['session'] = (tool, argv, brief, limit, onOutput) => {
    const name = nameOf(tool, argv, brief);
    const page = (asked.get(name) ?? 0) + 1;
    asked.set(name, page);
    meet(name, page);
    return provider.session(tool, argv, brief, limit, onOutput);
  };
  let stdout = '';
  let stderr = '';
  const emptyErrorBase = `${JSON.stringify({ version: 1, reflected: [], provenance: [], entries: [] }, null, 2)}\n`;
  const file = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);
  const deps: StepDependencies = {
    folderArguments: [folderOf(machine)],
    readFile: file,
    readSource: (path) => (path === 'reflection/errors.json' ? emptyErrorBase : file(join(worktree, path))),
    sourceFiles: worktreeFiles(worktree),
    committedFiles: (commit) => committedFiles(root(), commit, 1024 * 1024),
    readRunnerFile: (path) => file(join(worktree, path)),
    writeFile: (path, content) => writeFileSync(path, content, { flag: 'wx' }),
    appendFile: (path, content) => appendFileSync(path, content),
    store,
    streams: (step) => store.streams(step),
    run: (step) => store.run(step),
    journal: filePassJournals(statesOf(machine), (step) => store.retained(step)),
    session: playSession,
    builder: new ClaudeBuilder(playSession),
    check: (command, limitSeconds, inputs) => {
      meet(checkName(command));
      return provider.check(command, limitSeconds, inputs);
    },
    now: () => clock,
    date: () => new Date(FIRST_LAUNCH + (p.launches - 1) * 86_400_000),
    root,
    fingerprint: (writeObjects) => (writeObjects ? writeTreeFingerprint(root()) : fingerprintTree(root())),
    work: () => fingerprintWork(root()),
    readLauncher: (path) => readFileSync(join(PKG, path), 'utf8'),
    planForm: () => readPlanFormText(),
    deliveryDemands: () => ({ gate: 'none', ci: 'none' }),
    admit: (subject) => requireStepAdmission(admittedFixture(subject), subject),
    reviewPolicy: () => readReviewPolicy(inMemoryDestinationTree({ commit: 'd'.repeat(40) })),
    targetSkills: () => 'none',
    steps: stepsFolder(root),
    // Another folder for each launch: the path of a scenario is not what makes it the same.
    stage: () => inMemoryFreshStage(join(parent, 'fresh', run)),
    repository: {
      ...repository,
      moveWork(from, to) {
        repository.moveWork(from, to);
        if (p.meddled !== undefined) write(worktree, p.meddled, 'meddled\n');
      },
    },
    stdout: new PassThrough().on('data', (chunk: Buffer) => (stdout += chunk.toString())),
    stderr: new PassThrough().on('data', (chunk: Buffer) => (stderr += chunk.toString())),
    progress: (line) => void progress.push(line),
  };
  const code = await runStep(deps);
  await new Promise((resolve) => setImmediate(resolve));
  p.ended = { code, stdout, stderr, progress };
}

const headOf = ({ worktree }: Machine): string => fixtureGit(worktree, 'rev-parse', 'HEAD');
const recordAt = ({ worktree }: Machine): StepRecord =>
  JSON.parse(fixtureGit(worktree, 'show', `HEAD:steps/${PASS}/record.json`)) as StepRecord;
/** The journals the state of the runs still holds, by run. */
const journals = (machine: Machine): string[] =>
  readdirSync(statesOf(machine)).filter((run) => existsSync(join(statesOf(machine), run, PASS, 'journal')));
const heldWork = ({ worktree }: Machine): string =>
  fixtureGit(worktree, 'for-each-ref', '--format=%(objectname)', pausedWorkRef(PASS));

Given(
  'a pass of two scouts, a build, two checks, two invented inputs and two reviews, two sessions at once',
  function () {
    this.state['pausedPass'] = newWorld(newMachine(this));
  },
);

const meets = (world: SandboxWorld, name: string, incident: Incident): void =>
  void paused(world).incidents.set(name, incident);

Given('the provider answers the session {string} with the limit of the account', function (name: string) {
  meets(this, name, { what: 'rate_limit' });
});
Given('the provider answers the session {string} with an overload', function (name: string) {
  meets(this, name, { what: 'overloaded' });
});
Given(
  'the provider answers the session {string} with an overload after {float} dollars',
  function (name: string, costUsd: number) {
    meets(this, name, { what: 'overloaded', costUsd });
  },
);
Given('the provider answers the session {string} with a refusal of the account', function (name: string) {
  meets(this, name, { what: 'authentication_failed' });
});
Given('the machine is taken back during {string}', function (name: string) {
  meets(this, name, { what: 'time' });
});
Given('the host cannot start {string}: its sandbox is not there', function (name: string) {
  meets(this, name, { what: 'host' });
});
Given('the session {string} is stopped at its own limit', function (name: string) {
  meets(this, name, { what: 'limit' });
});
Given('the session {string} ends without a word of any model', function (name: string) {
  meets(this, name, { what: 'silence' });
});
Given('the scout "map" answers by pages, and its second session meets the limit of the account', function () {
  paused(this).pages = true;
  meets(this, 'scout.map', { what: 'rate_limit', page: 2 });
});
Given(
  'the provider answers the session "build" with the limit of the account, after it wrote {string} and removed {string}',
  function (written: string, removed: string) {
    meets(this, 'build', {
      what: 'rate_limit',
      before(worktree) {
        write(worktree, written);
        rmSync(join(worktree, removed));
      },
    });
  },
);

/** What a build may leave that no commit of the host takes. */
const REFUSED_WORK: Readonly<Record<string, (worktree: string) => void>> = {
  'a credential in "src/part.ts"': (worktree) =>
    write(worktree, 'src/part.ts', `key = '${['sk', 'ant', 'api03', 'a'.repeat(40)].join('-')}'\n`),
  'a file of "steps/other"': (worktree) => write(worktree, 'steps/other/record.json'),
  'a rule that ignores a file of its': (worktree) => {
    write(worktree, 'src/.gitignore', 'part.ts\n');
    write(worktree, 'src/part.ts');
  },
  'a commit on another branch': (worktree) => {
    fixtureGit(worktree, 'checkout', '-q', '-b', 'step/other');
    write(worktree, 'src/part.ts');
  },
};

Given(
  /^the provider answers the session "build" with the limit of the account, after it wrote (a .*)$/,
  function (what: string) {
    const before = REFUSED_WORK[what];
    assert.ok(before, what);
    meets(this, 'build', { what: 'rate_limit', before });
  },
);

Given(
  'what the scout {string} gave is lost, and the provider answers it with the limit of the account',
  function (name: string) {
    const { machine } = paused(this);
    const [run] = journals(machine);
    rmSync(join(statesOf(machine), run!, PASS, 'journal', `effect.scout.${name}.json`));
    meets(this, `scout.${name}`, { what: 'rate_limit' });
  },
);

Given(
  'one review at a time, and {string} cites {string}, which fails when it is replayed',
  function (name: string, target: string) {
    const { machine, gives, failing } = paused(this);
    const replay = { command: ['replay'], limitSeconds: 60, maxPerReview: 5 };
    write(folderOf(machine), 'step.json', `${JSON.stringify({ ...STEP, parallel: 1, replay })}\n`);
    const [file, line] = target.split(':');
    const finding = { level: 'correctness', file: 'src/long.ts', line: 3, quote: 'line 3', reason: 'wrong' };
    gives.set(name, {
      verdict: 'request_changes',
      findings: [{ ...finding, scenario: { file, line: Number(line), step: 'Given it holds' } }],
      not_checked: [],
      criteria: [],
      claims: [],
    });
    failing.add(basename(target));
  },
);
Then('it replayed {string} {int} time', function (name: string, times: number) {
  assert.equal(paused(this).started.filter((one) => one === name).length, times);
});
When('what the invented inputs gave is lost, and the next session invents others', function () {
  const p = paused(this);
  const { machine, gives } = p;
  const { inputs, open } = answerOf(p, 'fresh', '') as { inputs: { input: { title: string } }[]; open: [] };
  const other = inputs.map((one) => ({ ...one, input: { ...one.input, title: `other ${one.input.title}` } }));
  gives.set('fresh', { inputs: other, open });
  rmSync(join(statesOf(machine), journals(machine)[0]!, PASS, 'journal', 'effect.fresh.json'));
});
When(
  'what the scout {string} gave is lost, and its next session gives another fact',
  function (name: string) {
    const { machine, gives } = paused(this);
    gives.set(`scout.${name}`, { facts: lines(7, 7), open: [] });
    rmSync(join(statesOf(machine), journals(machine)[0]!, PASS, 'journal', `effect.scout.${name}.json`));
  },
);
When('what the build gave is lost', function () {
  const { machine } = paused(this);
  rmSync(join(statesOf(machine), journals(machine)[0]!, PASS, 'journal', 'effect.build.json'));
});
Given('the check "unit" writes {string}', function (path: string) {
  paused(this).generated = path;
});
When('someone changes {string} in the worktree', function (path: string) {
  write(paused(this).machine.worktree, path, 'meddled\n');
});
When('someone changes {string} while the work set aside comes back', function (path: string) {
  paused(this).meddled = path;
});
When(
  'someone changes {string} in the work set aside, and in what the state of the step says of it',
  function (path: string) {
    const { machine, first } = paused(this);
    const { worktree } = machine;
    const held = heldWork(machine);
    fixtureGit(worktree, 'checkout', '-q', '--detach', held);
    write(worktree, path, 'meddled\n');
    fixtureGit(worktree, 'commit', '-q', '-a', '--amend', '-m', 'meddled');
    const changed = headOf(machine);
    fixtureGit(worktree, 'checkout', '-q', BRANCH);
    assert.equal(headOf(machine), first);
    fixtureGit(worktree, 'update-ref', pausedWorkRef(PASS), changed);
    const pause = join(statesOf(machine), journals(machine)[0]!, PASS, 'journal', 'pause.json');
    writeFileSync(pause, readFileSync(pause, 'utf8').replace(held, changed));
  },
);

When(/^the pass is launched(?: again| there)?$/, async function () {
  await launch(this);
});

When('its brief changed since it waited', function () {
  write(folderOf(paused(this).machine), 'brief.md', 'Build another part.\n');
});
When('the branch moved since it waited', function () {
  const { worktree } = paused(this).machine;
  fixtureGit(worktree, 'commit', '-q', '--allow-empty', '-m', 'since');
});
When('the work set aside was lost since it waited', function () {
  fixtureGit(paused(this).machine.worktree, 'update-ref', '-d', pausedWorkRef(PASS));
});

When(
  'another machine gets a clone of the repository, the state of the step and the work set aside',
  function () {
    const p = paused(this);
    const { parent, worktree } = p.machine;
    const other = newMachine(this, join(parent, 'repo'));
    const bundle = join(other.parent, 'work.bundle');
    const ref = pausedWorkRef(PASS);
    fixtureGit(worktree, 'bundle', 'create', '-q', bundle, ref, '^HEAD');
    fixtureGit(other.worktree, 'fetch', '-q', bundle, `${ref}:${ref}`);
    cpSync(statesOf(p.machine), statesOf(other), { recursive: true });
    p.machine = other;
  },
);

Then('it exits 2 with {string}, and nothing is published or committed', function (code: string) {
  const { machine, ended, first } = paused(this);
  assert.deepEqual([ended!.code, ended!.stdout, ended!.stderr], [2, '', `architect-os step: ${code}\n`]);
  assert.equal(fixtureGit(machine.worktree, 'rev-parse', BRANCH), first);
  assert.equal(existsSync(join(machine.worktree, 'steps', PASS)), false);
});

Then('the worktree is clean, at the commit the pass starts from', function () {
  const { machine, first } = paused(this);
  assert.equal(headOf(machine), first);
  assert.equal(fixtureGit(machine.worktree, 'status', '--porcelain'), '');
});

Then('the work is where the build left it', function () {
  const { machine } = paused(this);
  assert.notEqual(fixtureGit(machine.worktree, 'status', '--porcelain', '--ignored'), '');
  assert.equal(heldWork(machine), '');
});

Then('it exits {int}, published and committed', function (code: number) {
  const { machine, ended, first } = paused(this);
  assert.deepEqual([ended!.code, ended!.stderr], [code, '']);
  assert.equal(recordAt(machine).outcome, code === 0 ? 'passed' : 'refused');
  assert.equal(
    fixtureGit(machine.worktree, 'rev-list', '--count', `${first}..HEAD`, '--', `steps/${PASS}`),
    '1',
  );
  assert.equal(fixtureGit(machine.worktree, 'status', '--porcelain'), '');
});

Then('it started {string}', function (names: string) {
  assert.deepEqual(paused(this).started, names.split(' '));
});

Then('it started nothing', function () {
  assert.deepEqual(paused(this).started, []);
});

/** The cut sessions of a record, as `role name code`. */
const cutOf = ({ sessions }: StepRecord): string[] =>
  sessions.flatMap(({ role, name, cut }) =>
    cut === undefined ? [] : [[role, name, cut].filter(Boolean).join(' ')],
  );

Then('its record has {int} cut session(s)', function (count: number) {
  assert.equal(cutOf(recordAt(paused(this).machine)).length, count);
});

Then('its record has the cut sessions {string}', function (all: string) {
  const record = recordAt(paused(this).machine);
  assert.deepEqual(cutOf(record), all.split(', '));
  // They follow every other session: who looks for the build of a pass finds the one that built.
  assert.deepEqual(
    cutOf({ ...record, sessions: record.sessions.slice(-cutOf(record).length) }),
    all.split(', '),
  );
});

Then(
  'its record is the one of a pass that never waited, but for the session {string}, cut by {string}',
  async function (name: string, code: string) {
    const { machine } = paused(this);
    const twin = newWorld(newMachine(this, join(machine.parent, 'repo')));
    // The clone has the first pass on its branch: the twin starts where that one started.
    fixtureGit(twin.machine.worktree, 'reset', '-q', '--hard', paused(this).first);
    twin.first = paused(this).first;
    await launch(this, twin);
    const record = recordAt(machine);
    assert.deepEqual(cutOf(record), [`${name.replace('.', ' ')} ${code}`]);
    const comparable = (one: StepRecord) => ({
      ...one,
      // Each machine has its own receipt, and each launch its own run.
      admission_sha256: '',
      report_sha256: '',
      sessions: one.sessions.filter(({ cut }) => cut === undefined),
      kept: { ...one.kept, run: '' },
    });
    assert.deepEqual(comparable(record), comparable(recordAt(twin.machine)));
  },
);

Then('its record and its commit bear the date of the first launch', function () {
  const { machine } = paused(this);
  assert.equal(recordAt(machine).startedAt, new Date(FIRST_LAUNCH).toISOString());
  assert.equal(fixtureGit(machine.worktree, 'log', '-1', '--format=%ct'), String(FIRST_LAUNCH / 1000));
});

Then('nothing is left to take up', function () {
  const { machine } = paused(this);
  assert.deepEqual([journals(machine), heldWork(machine)], [[], '']);
});

Then('the worktree keeps no work of a paused pass', function () {
  assert.equal(heldWork(paused(this).machine), '');
});

Then('its summary says what each part cost, and that nothing was cut', function () {
  const { ended, machine, launches } = paused(this);
  const { cut, costUsd, scouts, freshInputs } = JSON.parse(ended!.stdout) as {
    cut?: number;
    costUsd: number;
    scouts: Record<string, { costUsd: number; costByModel: unknown }>;
    freshInputs: { costUsd: number; costByModel: unknown };
  };
  assert.deepEqual([cut, costUsd], [undefined, 1.5]);
  const cost = (part?: { costUsd: number; costByModel: unknown }) => [part?.costUsd, part?.costByModel];
  assert.deepEqual(cost(scouts['map']), [0.25, { 'claude-haiku-5-5': 0.25 }]);
  assert.deepEqual(cost(freshInputs), [0.25, { 'claude-opus-5-5': 0.25 }]);
  const kept = join(statesOf(machine), `r${launches}`, PASS, 'fresh.inputs.json');
  assert.deepEqual((JSON.parse(readFileSync(kept, 'utf8')) as { open: unknown }).open, []);
});

Then(
  'its summary counts {int} cut session, and {float} dollars more than its other sessions',
  function (count: number, more: number) {
    const { ended } = paused(this);
    const summary = JSON.parse(ended!.stdout) as {
      cut: number;
      costUsd: number;
      costByModel: Record<string, number>;
    };
    // Two scouts, the build, the session that invents and two reviews, at 0.25 dollars.
    assert.deepEqual([summary.cut, summary.costUsd], [count, 1.5 + more]);
    // The build and the review "security" on one model, the invented inputs and the review "quality" on the other.
    assert.deepEqual(summary.costByModel, {
      'claude-haiku-5-5': 0.5,
      'claude-opus-5-5': 0.5 + more,
      'claude-sonnet-5-5': 0.5,
    });
  },
);

Then(
  'the first session of the second launch had {int} seconds, of the {int} of the scout',
  function (seconds: number, limit: number) {
    assert.equal(limit, STEP.scouts[0]!.limitSeconds);
    assert.deepEqual(paused(this).limits[0], { name: 'scout.map', seconds });
  },
);

const CUT_NOTICE = '\n## An earlier session of this build was cut\n';

Then(
  'its build found {string} in the worktree and {string} absent, and its brief says that a session was cut',
  function (present: string, absent: string) {
    const [first, last] = paused(this).builds;
    assert.deepEqual(last!.files, [present]);
    assert.ok(!last!.files.includes(absent));
    assert.ok(!first!.brief.includes(CUT_NOTICE));
    // The brief of the first one, then the notice: a build that takes one up loses nothing of what it was asked.
    assert.ok(last!.brief.startsWith(first!.brief.trimEnd()));
    assert.ok(last!.brief.includes(CUT_NOTICE));
  },
);

Then('the brief of its build says nothing of a cut session', function () {
  const { builds } = paused(this);
  assert.equal(builds.length, 1);
  assert.ok(!builds[0]!.brief.includes(CUT_NOTICE));
});

const treeOf = (world: SandboxWorld): string[] =>
  fixtureGit(paused(world).machine.worktree, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n');

Then('the commit of the pass holds {string}', function (path: string) {
  assert.ok(treeOf(this).includes(path));
});

Then(
  'the commit of the pass holds {string} and {string}, and not {string}',
  function (one: string, two: string, absent: string) {
    const tree = treeOf(this);
    assert.deepEqual([tree.includes(one), tree.includes(two), tree.includes(absent)], [true, true, false]);
  },
);

// --- the sessions of a pass on a machine that is taken back, without a pass --------------------------------------

interface Asked {
  answers: PromiseSettledResult<unknown>[];
  given: number[];
  /** What the caller of a session heard of its stream. */
  heard?: string;
}
const asks = (world: SandboxWorld) => stored<Asked>(world, 'pausedAsks');
const sayings = ({ answers }: Asked): (string | undefined)[] =>
  answers.map((answer) =>
    answer.status === 'rejected' && answer.reason instanceof StepPaused ? answer.reason.message : undefined,
  );

Given(
  'four sessions, two at once, of which the first is refused by the provider while the second still runs',
  function () {
    this.state['pausedAsks'] = { answers: [], given: [] } satisfies Asked;
  },
);

When('they are all asked for', async function () {
  const asked = asks(this);
  const ends: ((text: string) => void)[] = [];
  const { session: play } = pausing(
    {
      session: (_tool, _argv, _brief, limit, onOutput) => {
        asked.given.push(limit);
        return new Promise((resolve) =>
          ends.push((text) => {
            onOutput(Buffer.from(text));
            resolve({ exitCode: 0, stopped: false });
          }),
        );
      },
      check: () => assert.fail('no check'),
    },
    () => Infinity,
  );
  // Each with a limit of its own: which ones the provider was asked for can be told.
  const ask = (number: number) => Promise.allSettled([play('review.json', [], '', number, () => undefined)]);
  const [first, second] = [ask(1), ask(2)];
  ends[0]!(stream(undefined, { is_error: true }, 0, 'rate_limit'));
  await first;
  const [third, fourth] = [ask(3), ask(4)];
  ends[1]!(stream('claude-opus-5-5', { subtype: 'success', is_error: false }, 0.25));
  asked.answers = (await Promise.all([first, second, third, fourth])).flat();
});

Then('the sessions 1 and 2 were started, and the session 2 gave its answer', function () {
  const asked = asks(this);
  assert.deepEqual(asked.given, [1, 2]);
  assert.deepEqual(asked.answers[1], { status: 'fulfilled', value: { exitCode: 0, stopped: false } });
});

Then(
  'the sessions 1, 3 and 4 say {string}, and only the first brings what it measured',
  function (code: string) {
    const asked = asks(this);
    assert.deepEqual(sayings(asked), [code, undefined, code, code]);
    const sessions = asked.answers.map((answer) =>
      answer.status === 'rejected' ? (answer.reason as StepPaused).session : undefined,
    );
    assert.deepEqual(
      sessions.map((one) => one && [one.exitCode, one.stopped, one.measure.costUsd, one.measure.answers]),
      [[0, false, 0, 1], undefined, undefined, undefined],
    );
  },
);

/** Ask one session or one check on a machine taken back in `left` seconds; `run` is what becomes of its process. */
async function askOne(
  world: SandboxWorld,
  kind: string,
  { limit, left }: { limit: number; left: number },
  run: (write: (text: string) => void) => { exitCode: number; stopped: boolean },
): Promise<void> {
  assert.ok(kind === 'session' || kind === 'check', kind);
  const asked: Asked = { answers: [], given: [] };
  world.state['pausedAsks'] = asked;
  const played = pausing(
    {
      async session(_tool, _argv, _brief, given, onOutput) {
        asked.given.push(given);
        return run((text) => onOutput(Buffer.from(text)));
      },
      async check(_command, given) {
        asked.given.push(given);
        return { ...run(() => undefined), output: '', cut: false };
      },
    },
    () => left,
  );
  asked.answers = await Promise.allSettled([
    kind === 'session'
      ? played.session('review.json', [], '', limit, (chunk) => {
          asked.heard = `${asked.heard ?? ''}${Buffer.from(chunk).toString()}`;
        })
      : played.check(['unit'], limit),
  ]);
}

const answered = { subtype: 'success', is_error: false };
/** A session a model answered, or a check, that ended by itself or was stopped at the limit it had. */
const served =
  (stopped: boolean) =>
  (write: (text: string) => void): { exitCode: number; stopped: boolean } => {
    write(stream('claude-opus-5-5', answered, 0.25));
    return { exitCode: 0, stopped };
  };

When(
  'a {word} asks for {int} seconds on a machine taken back in {float} seconds',
  async function (kind: string, limit: number, left: number) {
    await askOne(this, kind, { limit, left }, served(false));
  },
);

When(
  'a {word} asks for {int} seconds on a machine taken back in {int} seconds, and is stopped at its limit',
  async function (kind: string, limit: number, left: number) {
    await askOne(this, kind, { limit, left }, served(true));
  },
);

/** How a session that met an error of the API ended. */
const ENDS: Readonly<Record<string, { exitCode: number; stopped: boolean; is_error: boolean }>> = {
  'the exit code 1': { exitCode: 1, stopped: false, is_error: false },
  'a stop at its limit': { exitCode: 0, stopped: true, is_error: false },
  'a result in error': { exitCode: 0, stopped: false, is_error: true },
  'an answer all the same': { exitCode: 0, stopped: false, is_error: false },
};
for (const [how, { is_error, ...ended }] of Object.entries(ENDS))
  When(`a session ends with the error {string} of the API and ${how}`, async function (error: string) {
    await askOne(this, 'session', { limit: 60, left: Infinity }, (write) => {
      write(stream('claude-opus-5-5', { ...answered, is_error }, 0.25, error));
      return ended;
    });
  });

/** Ask for a process whose start fails with `error`. */
async function askFaulty(world: SandboxWorld, kind: string, error: Error): Promise<void> {
  world.state['pausedFault'] = error;
  await askOne(world, kind, { limit: 60, left: Infinity }, () => {
    throw error;
  });
}
When('a {word} cannot run: its sandbox says {word}', async function (kind: string, code: string) {
  await askFaulty(this, kind, new SandboxError(code as SandboxErrorCode, 'the reason'));
});
When('a session cannot run: the host has a fault of its own', async function () {
  await askFaulty(this, 'session', new Error('the reason'));
});
Then('it paused with STEP_HOST_UNAVAILABLE, and the reason of its sandbox', function () {
  const { message } = stored<Error>(this, 'pausedFault');
  assert.deepEqual(sayings(asks(this)), [`STEP_HOST_UNAVAILABLE: ${message}`]);
});
Then(/^it failed with (?:the refusal of its sandbox|that fault)$/, function () {
  assert.deepEqual(asks(this).answers, [{ status: 'rejected', reason: stored<Error>(this, 'pausedFault') }]);
});

Then('it had {int} seconds', function (seconds: number) {
  const asked = asks(this);
  assert.deepEqual([asked.given, sayings(asked)], [[seconds], [undefined]]);
});

Then('its caller heard its whole stream as it came', function () {
  assert.equal(asks(this).heard, stream('claude-opus-5-5', answered, 0.25));
});

Then('it had {int} seconds, and paused with STEP_TIME_SPENT', function (seconds: number) {
  const asked = asks(this);
  assert.deepEqual([asked.given, sayings(asked)], [[seconds], ['STEP_TIME_SPENT']]);
});

Then('it paused with STEP_TIME_SPENT', function () {
  const asked = asks(this);
  assert.deepEqual([asked.given, sayings(asked)], [[], ['STEP_TIME_SPENT']]);
});
Then(/^it paused with (STEP_MODEL_UNAVAILABLE|STEP_ACCOUNT_REFUSED)$/, function (code: string) {
  assert.deepEqual(sayings(asks(this)), [code]);
});

Then('it ended, and nothing is paused', function () {
  assert.equal(asks(this).answers[0]!.status, 'fulfilled');
});
