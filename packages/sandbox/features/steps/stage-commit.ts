import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { InMemoryStageReceipts, InMemoryStageRepository } from '../../src/in-memory-stage-repository.js';
import { PASS_IDENTITY } from '../../src/pass-commit.js';
import {
  bytesDigest,
  commitStage,
  stageBody,
  stageChain,
  stagePath,
  stageSubject,
  STAGES,
  type Stage,
  type StageGate,
  type StageReceipt,
  StageRefusal,
  type StageRepository,
} from '../../src/stage-commit.js';
import { gitStageRepository } from '../../src/stage-repository.js';
import { gitInFixture } from '../git-fixture.js';
import { fixtureGit, throwawayRepository } from './pass-repository.js';
import { Given, Then, When, stored, withComposedCredentials, type SandboxWorld } from './helpers.js';

type Author = 'host' | 'own';
interface Message {
  readonly subject: string;
  readonly body: string;
}

/** What a scenario does to the repository besides the port. */
interface StageDriver {
  repository: StageRepository;
  write(path: string, text: string): void;
  remove(path: string): void;
  detach(): void;
  commitAs(author: Author, message: Message, files: Record<string, string | undefined>, mode?: string): void;
  merge(message: Message, file: [string, string]): void;
  head(): string;
  describe(commit: string): { parents: readonly string[]; author: string; subject: string; body: string };
  added(commit: string): string[];
  fileText(path: string): string | undefined;
  clean(): boolean;
}

interface StageScene {
  driver: StageDriver;
  /** The receipts of the issuer, held in memory: their own contract is stage-receipts.feature. */
  receipts: InMemoryStageReceipts;
  /** The commit of each gate committed, by its stage. */
  gates: Partial<Record<Stage, string>>;
  before?: string;
  committed?: string;
  refusal?: unknown;
  /** The last receipt the issuer recorded, when a scenario watches it. */
  recorded?: StageReceipt;
}

/** The work branch of the scene: its repository and the issuer of its receipts. */
const gateOf = (current: StageScene): StageGate => ({
  repository: current.driver.repository,
  receipts: current.receipts,
});

export const scene = (world: SandboxWorld) => stored<StageScene>(world, 'stageScene');
export const text = (raw: string) => withComposedCredentials(raw).replaceAll('\\n', '\n');
const OWN = 'fixture@example.invalid';
const email = (author: Author) => (author === 'host' ? PASS_IDENTITY.email : OWN);

function memoryDriver(branch: string): StageDriver {
  const memory = new InMemoryStageRepository(branch, { 'README.md': 'first\n' });
  return {
    repository: memory,
    write: (path, content) => memory.write(path, content),
    remove: (path) => memory.remove(path),
    detach: () => memory.detach(),
    commitAs: (author, message, files, mode) => void memory.commitAs(email(author), message, files, mode),
    merge: (message, file) => void memory.mergeAs(PASS_IDENTITY.email, message, memory.head().commit, file),
    head: () => memory.head().commit,
    describe: (commit) => memory.describe(commit),
    added: (commit) => memory.changes(commit).map(({ path }) => path),
    fileText: (path) => memory.fileText(path),
    clean: () => memory.clean(),
  };
}

function gitDriver(world: SandboxWorld, branch: string): StageDriver {
  const directory = throwawayRepository(world, branch, ['README.md']);
  const put = (path: string, content: string | undefined, mode = '100644') => {
    const file = join(directory, path);
    if (content === undefined) return rmSync(file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    chmodSync(file, mode === '100755' ? 0o755 : 0o644);
  };
  const as = (author: Author) => [
    '-c',
    `user.name=${author === 'host' ? PASS_IDENTITY.name : 'fixture'}`,
    '-c',
    `user.email=${email(author)}`,
    '-c',
    'commit.gpgsign=false',
  ];
  const describe = (commit: string) => {
    const [parents, author, subject, body] = gitInFixture(directory, [
      'log',
      '-1',
      '--format=%P%x1f%ae%x1f%s%x1f%b',
      commit,
    ]).split('\x1f') as [string, string, string, string];
    return { parents: parents.split(' ').filter(Boolean), author, subject, body: body.replace(/\n+$/, '') };
  };
  return {
    repository: gitStageRepository(() => directory),
    write: (path, content) => put(path, content),
    remove: (path) => put(path, undefined),
    detach: () => void fixtureGit(directory, 'checkout', '-q', '--detach'),
    commitAs(author, { subject, body }, files, mode) {
      for (const [path, content] of Object.entries(files)) put(path, content, mode);
      fixtureGit(directory, 'add', '-A');
      gitInFixture(directory, [...as(author), 'commit', '-q', '-m', subject, '-m', body || 'none']);
    },
    merge: () => assert.fail('a merge is played on the in-memory adapter only'),
    head: () => fixtureGit(directory, 'rev-parse', 'HEAD'),
    describe,
    added: (commit) =>
      fixtureGit(directory, 'diff-tree', '--root', '--no-commit-id', '-r', '--name-only', commit)
        .split('\n')
        .filter(Boolean),
    fileText(path) {
      try {
        return readFileSync(join(directory, path), 'utf8');
      } catch {
        return undefined;
      }
    },
    clean: () => fixtureGit(directory, 'status', '--porcelain', '--untracked-files=all') === '',
  };
}

Given('a stage repository {string} on the branch {string}', function (adapter: string, branch: string) {
  const driver = adapter === 'git' ? gitDriver(this, branch) : memoryDriver(branch);
  this.state['stageScene'] = {
    driver,
    receipts: new InMemoryStageReceipts(),
    gates: {},
  } satisfies StageScene;
});

/** The gate commits of a scenario: each stage's document is `<stage> of demo`. */
export function commitGate(world: SandboxWorld, stage: Stage, series: string, content: string): void {
  const current = scene(world);
  current.before = current.driver.head();
  try {
    current.committed = commitStage(gateOf(current), {
      series,
      stage,
      bytes: Buffer.from(content),
      seconds: 1_766_000_000,
    });
    current.gates[stage] = current.committed;
    current.refusal = undefined;
  } catch (error) {
    current.refusal = error;
  }
}

Given(
  'the host has committed the gates {string} of the series {string}',
  function (list: string, series: string) {
    for (const stage of list === 'none' ? [] : (list.split(' ') as Stage[])) {
      commitGate(this, stage, series, `${stage} of ${series}\n`);
      assert.equal(scene(this).refusal, undefined, String(scene(this).refusal));
    }
  },
);

When(
  'the host commits the gate {string} of the series {string} with {string}',
  function (stage: string, series: string, content: string) {
    commitGate(this, stage as Stage, series, text(content));
  },
);

const PLAN = stagePath('demo', 'plan');
const hostPlan = (body = stageBody('plan', bytesDigest(Buffer.from('plan\n')))) => ({
  subject: stageSubject('plan', 'demo'),
  body,
});

/** The receipt the issuer holds for the gate `stage` of the scene. */
function receiptOf(current: StageScene, stage: Stage) {
  const commit = current.gates[stage]!;
  const receipt = current.receipts.read(commit);
  assert.ok(receipt, `no receipt for the gate ${stage}`);
  return { commit, receipt };
}

/** What a scenario changes of the receipts the issuer holds, by hand, as a writer of the authority could. */
const RECEIPT_CASES: Record<string, (current: StageScene) => void> = {
  'the receipt of the gate "plan" removed': (current) => {
    current.receipts.forget(receiptOf(current, 'plan').commit);
  },
  'the receipt of the gate "spec" recorded for another document': (current) => {
    const { commit, receipt } = receiptOf(current, 'spec');
    current.receipts.put(commit, { ...receipt, sha256: bytesDigest(Buffer.from('another\n')) });
  },
  'the receipt of the gate "intent" naming the gate "spec"': (current) => {
    const { commit, receipt } = receiptOf(current, 'intent');
    current.receipts.put(commit, { ...receipt, stage: 'spec' });
  },
  'the receipts of the gates "intent" and "spec" swapped': (current) => {
    const intent = receiptOf(current, 'intent');
    const spec = receiptOf(current, 'spec');
    current.receipts.put(intent.commit, spec.receipt);
    current.receipts.put(spec.commit, intent.receipt);
  },
  'the receipt of the gate "spec" naming another series': (current) => {
    const { commit, receipt } = receiptOf(current, 'spec');
    current.receipts.put(commit, { ...receipt, series: 'other' });
  },
};

Given('the issuer fails to record a receipt', function () {
  const current = scene(this);
  current.receipts.record = () => {
    throw new StageRefusal('STAGE_RECEIPT_UNWRITTEN', 'intent');
  };
});

Given(
  'a commit of the host of the gate {string} of the series {string} with {string}, without its receipt',
  function (stage: Stage, series: string, content: string) {
    const bytes = Buffer.from(text(content));
    scene(this).driver.commitAs(
      'host',
      { subject: stageSubject(stage, series), body: stageBody(stage, bytesDigest(bytes)) },
      { [stagePath(series, stage)]: text(content) },
    );
  },
);

Then('the receipt the issuer recorded names a commit the branch does not hold', function () {
  const current = scene(this);
  const recorded = current.recorded!;
  assert.deepEqual(current.receipts.read(recorded.commit), recorded);
  assert.notEqual(recorded.commit, current.driver.head());
  // The branch holds no gate: the orphan receipt names a commit no chain of the series reads.
  assert.throws(
    () => stageChain(gateOf(current), current.driver.head(), 'demo'),
    (error: unknown) => error instanceof Error && error.message === 'STAGE_CHAIN_MISSING: intent',
  );
});

Given(/^the receipts of the issuer have (.+)$/, function (change: string) {
  const play = RECEIPT_CASES[change];
  assert.ok(play, `unknown change: ${change}`);
  play(scene(this));
});

const LATER = { subject: 'later', body: '' };

const CASES: Record<string, (driver: StageDriver) => void> = {
  'nothing more': () => undefined,
  'its head detached': (driver) => driver.detach(),
  'an untracked file "notes.txt"': (driver) => driver.write('notes.txt', 'notes\n'),
  'a changed file "README.md"': (driver) => driver.write('README.md', 'changed\n'),
  'a removed file "README.md"': (driver) => driver.remove('README.md'),
  // Two files in the tree, one changed: the tree is clean only when every file is the one committed.
  'a later commit adding "notes.txt", then a changed file "README.md"': (driver) => {
    driver.commitAs('own', LATER, { 'notes.txt': 'notes\n' });
    driver.write('README.md', 'changed\n');
  },
  'a later commit adding "notes.txt"': (driver) => driver.commitAs('own', LATER, { 'notes.txt': 'notes\n' }),
  'a later commit changing "README.md"': (driver) =>
    driver.commitAs('own', LATER, { 'README.md': 'changed\n' }),
  'a later commit making "README.md" executable': (driver) =>
    driver.commitAs('own', LATER, { 'README.md': 'first\n' }, '100755'),
  'a later commit removing "README.md"': (driver) =>
    driver.commitAs('own', LATER, { 'README.md': undefined }),
  'a commit of its own author adding "steps/demo/intent.md"': (driver) =>
    driver.commitAs('own', { subject: 'by hand', body: '' }, { 'steps/demo/intent.md': 'hand\n' }),
  'a later commit changing "steps/demo/intent.md"': (driver) =>
    driver.commitAs('own', { subject: 'later', body: '' }, { 'steps/demo/intent.md': 'changed\n' }),
  // Its subject names the step as a gate's does, but is no gate's subject.
  'a later commit naming the step in its subject alone': (driver) =>
    driver.commitAs('own', { subject: 'Notes of the step demo', body: '' }, { 'notes.txt': 'notes\n' }),
  // Its message holds the subject of the gate of the Plan on a line of its body, its own subject is no gate's.
  'a later commit quoting the subject of the gate "plan" in its body': (driver) =>
    driver.commitAs('own', { subject: 'later', body: stageSubject('plan', 'demo') }, { [PLAN]: 'plan\n' }),
  'a later commit removing "steps/demo/spec.md"': (driver) =>
    driver.commitAs('own', { subject: 'later', body: '' }, { 'steps/demo/spec.md': undefined }),
  'a second host commit of the gate "plan" adding "steps/demo/x"': (driver) =>
    driver.commitAs('host', hostPlan(stageBody('plan', bytesDigest(Buffer.from('x\n')))), {
      'steps/demo/x': 'x\n',
    }),
  // Each malformed gate differs from a well-formed one by one thing alone (wellFormed, stage-commit.ts).
  'a host commit of the gate "plan" adding two files': (driver) =>
    driver.commitAs('host', hostPlan(), { [PLAN]: 'plan\n', 'zz.txt': 'other\n' }),
  'a host commit of the gate "plan" adding only "steps/demo/other.md"': (driver) =>
    driver.commitAs('host', hostPlan(stageBody('plan', '')), { 'steps/demo/other.md': 'plan\n' }),
  'a host commit of the gate "plan" changing a "steps/demo/plan.md" of its own author': (driver) => {
    driver.commitAs('own', { subject: 'draft', body: '' }, { [PLAN]: 'draft\n' });
    driver.commitAs('host', hostPlan(), { [PLAN]: 'plan\n' });
  },
  'a later commit making "steps/demo/intent.md" executable': (driver) =>
    driver.commitAs(
      'own',
      { subject: 'later', body: '' },
      { 'steps/demo/intent.md': 'intent of demo\n' },
      '100755',
    ),
  'a host commit of the gate "plan" whose body names another file': (driver) =>
    driver.commitAs('host', hostPlan(stageBody('spec', bytesDigest(Buffer.from('plan\n')))), {
      [PLAN]: 'plan\n',
    }),
  'a host merge of the gate "plan"': (driver) => driver.merge(hostPlan(), [PLAN, 'plan\n']),
  'a host commit of the gate "plan" adding an executable': (driver) =>
    driver.commitAs('host', hostPlan(), { [PLAN]: 'plan\n' }, '100755'),
  'a host commit of the gate "plan" adding "steps/demo/plan.md"': (driver) =>
    driver.commitAs('host', hostPlan(), { [PLAN]: 'plan\n' }),
  'a commit of its own author for the gate "plan"': (driver) =>
    driver.commitAs('own', hostPlan(), { [PLAN]: 'plan\n' }),
};

Given(/^the stage repository has (.+)$/, function (change: string) {
  const play = CASES[change];
  assert.ok(play, `unknown change: ${change}`);
  play(scene(this).driver);
});

Given('another commit moves the branch {string} just before the advance', function (branch: string) {
  const current = scene(this);
  const { driver } = current;
  const inner = driver.repository;
  const record = current.receipts.record.bind(current.receipts);
  current.receipts.record = (receipt) => {
    current.recorded = receipt;
    record(receipt);
  };
  driver.repository = {
    head: () => inner.head(),
    clean: () => inner.clean(),
    commitsNaming: (commit, naming) => inner.commitsNaming(commit, naming),
    changes: (commit) => inner.changes(commit),
    read: (commit, path) => inner.read(commit, path),
    treeWith: (commit, path, bytes) => inner.treeWith(commit, path, bytes),
    writeCommit: (request) => inner.writeCommit(request),
    advance(name, expected, commit) {
      assert.equal(name, branch);
      driver.commitAs('own', { subject: 'moved', body: '' }, { 'moved.txt': 'moved\n' });
      return inner.advance(name, expected, commit);
    },
    checkout: (from, to) => inner.checkout(from, to),
  };
});

Then('the head of the stage repository adds only {string} over its one parent', function (path: string) {
  const { driver } = scene(this);
  const head = driver.head();
  assert.deepEqual(driver.added(head), [path]);
  assert.equal(driver.describe(head).parents.length, 1);
});

Then(
  "the head of the stage repository is the host's commit {string} for {string} of {string}",
  function (subject: string, content: string, file: string) {
    const current = scene(this);
    assert.equal(current.refusal, undefined, String(current.refusal));
    const head = current.driver.head();
    assert.equal(current.committed, head);
    const described = current.driver.describe(head);
    const stage = file.replace(/\.md$/, '') as Stage;
    assert.deepEqual(
      { author: described.author, subject: described.subject, body: described.body },
      {
        author: PASS_IDENTITY.email,
        subject,
        body: stageBody(stage, bytesDigest(Buffer.from(text(content)))),
      },
    );
    assert.equal(described.parents[0], current.before);
  },
);

Then(
  'the worktree of the stage repository is clean and holds {string} as {string}',
  function (path: string, content: string) {
    const { driver } = scene(this);
    assert.ok(driver.clean(), 'the worktree is not clean');
    assert.equal(driver.fileText(path), text(content));
  },
);

Then(
  'the chain of the series {string} holds the three gates in order, the plan at the head',
  function (series: string) {
    const current = scene(this);
    const { driver } = current;
    const chain = stageChain(gateOf(current), driver.head(), series);
    assert.equal(chain.plan.commit, driver.head());
    assert.equal(driver.describe(chain.plan.commit).parents[0], chain.spec.commit);
    assert.equal(driver.describe(chain.spec.commit).parents[0], chain.intent.commit);
    for (const stage of STAGES) {
      const sha256 = bytesDigest(Buffer.from(driver.fileText(stagePath(series, stage))!));
      assert.equal(chain[stage].sha256, sha256);
      // Each gate has the receipt the issuer recorded when the operator accepted it: what the commit says, nothing else.
      const { commit } = chain[stage];
      assert.deepEqual(current.receipts.read(commit), { version: 1, series, stage, sha256, commit });
    }
  },
);

Then('the gate is refused with {string} and the branch has not moved', function (code: string) {
  const current = scene(this);
  assert.ok(current.refusal instanceof Error, 'the gate was committed');
  assert.equal(current.refusal.message, code);
  assert.equal(current.driver.head(), current.before);
});

Then('the gate is refused with {string}', function (code: string) {
  const { refusal } = scene(this);
  assert.ok(refusal instanceof Error, 'the gate was committed');
  assert.equal(refusal.message, code);
});

Then('the gate commit is the head and the branch has not moved', function () {
  const current = scene(this);
  assert.equal(current.refusal, undefined, String(current.refusal));
  assert.equal(current.committed, current.before);
  assert.equal(current.driver.head(), current.before);
});

Then(
  'reading the chain of the series {string} is refused with {string}',
  function (series: string, code: string) {
    const current = scene(this);
    assert.throws(
      () => stageChain(gateOf(current), current.driver.head(), series),
      (error: unknown) => error instanceof Error && error.message === code,
    );
  },
);
