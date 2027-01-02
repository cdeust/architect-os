import assert from 'node:assert/strict';
import { nativeSpecimenRouteSchema } from '@architect-os/sandbox/step-admission';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type {
  DeliveryIntent,
  AdmissionReceiptView,
  CiJob,
  DeliveryEntry,
  PullRequestResult,
  Stage,
  Waiting,
} from '../../src/domain/ports.js';
import { secondSpelling } from '../../../../packages/sandbox/features/second-spelling.js';
import { FileAdmissions } from '../../src/infrastructure/file-admissions.js';
import { GitRepository } from '../../src/infrastructure/git-repository.js';
import { InMemoryAdmissions } from '../../src/infrastructure/in-memory-admissions.js';
import { InMemoryClock } from '../../src/infrastructure/in-memory-clock.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { InMemoryGate } from '../../src/infrastructure/in-memory-gate.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryLog } from '../../src/infrastructure/in-memory-log.js';
import { InMemoryProgress } from '../../src/infrastructure/in-memory-progress.js';
import { InMemoryRepository } from '../../src/infrastructure/in-memory-repository.js';
import {
  DESTINATION,
  TRIAL,
  hostOf,
  temporaryDirectory,
  type AdmissionsFixture,
  type ClockFixture,
  type ForgeFixture,
  type GateFixture,
  type LogFixture,
  type ProgressFixture,
  type RepositoryFixture,
} from './fixtures.js';
import { ghForge, PORT_BODY, REPO } from './gh-fixture.js';
import { gitFixture } from './git-fixture.js';
import { fileLog, processGate, streamProgress, timerClock } from './process-fixtures.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

// The contracts of the ports (ports.feature). Each adapter comes with a fixture (fixtures.ts): what a scenario needs to
// put the world of the port in a state (a history, a remote, a run, a verdict), which no port can do. The fixtures of
// the real adapters are in git-fixture.ts and process-fixtures.ts; the scenarios of one adapter alone are in
// real-adapters.ts.

function inMemoryRepository(): RepositoryFixture {
  const repository = new InMemoryRepository(new Journal(), '0'.repeat(40));
  const hashes = new Map<string, string>();
  const hashOf = (label: string): string => hashes.get(label) as string;
  // A commit records what its parent records, as in git, and what it adds.
  const commit: RepositoryFixture['commit'] = (label, parent) => {
    const hash = (hashes.size + 1).toString(16).padStart(40, '0');
    hashes.set(label, hash);
    // As in gitFixture, each commit includes the file that gives it a distinct tree.
    repository.files.set(`${hash} ${label}.txt`, Buffer.from(label + '\n'));
    if (parent === undefined) return;
    const from = hashOf(parent);
    repository.link(from, hash);
    for (const [key, bytes] of [...repository.files]) {
      if (key.startsWith(`${from} `)) repository.files.set(`${hash}${key.slice(from.length)}`, bytes);
    }
    for (const key of [...repository.others]) {
      if (key.startsWith(`${from} `)) repository.others.add(`${hash}${key.slice(from.length)}`);
    }
  };
  return {
    repository,
    commit,
    commitFile(label, parent, path, text) {
      commit(label, parent);
      repository.files.set(`${hashOf(label)} ${path}`, Buffer.from(text));
    },
    commitLink(label, parent, path) {
      commit(label, parent);
      repository.others.add(`${hashOf(label)} ${path}`);
    },
    setPushAddresses(addresses) {
      repository.addresses = [...addresses];
    },
    checkout(label) {
      repository.hash = hashOf(label);
    },
    setRemote(branch, label) {
      repository.remotes.set(branch, hashOf(label));
    },
    touchWorktree() {
      repository.touch();
    },
    nestRepository() {
      repository.nested = true;
    },
    // The double holds no file: the tree is the one the port describes, not clean and with no nested repository.
    changeIgnoreFileOverIgnoredRepository() {
      repository.touch();
    },
    hashOf,
  };
}

function inMemoryForge(): ForgeFixture {
  const journal = new Journal();
  const forge = new InMemoryForge(journal, REPO);
  // The account the gh double answers for, and the author of its pull requests.
  forge.acting = 'cdeust';
  return {
    forge,
    hasRun: (hash, run) => forge.script(hash, TRIAL, [run]),
    hasAttempts: (hash, id, attempts) => forge.scriptAttempts(hash, TRIAL, id, attempts),
    hasBranch: (branch, hash) => void forge.remote.set(branch, hash),
    // The double sees only the branches it was given.
    lacksBranch: () => undefined,
    hasDraft: (head, hash) => {
      forge.remote.set(head, hash);
      forge.openDraft(head, DESTINATION);
    },
    hasPullBy: (author, head, hash) => {
      forge.remote.set(head, hash);
      forge.openAs(author, head, DESTINATION, PORT_BODY);
    },
    refusesPullRequests: () => void (forge.refusing = 'refused'),
    answersMerged: () => void (forge.refusing = 'merged'),
    setCanonicalName: (name) => void (forge.canonical = name),
    setIdentity: (account) => void (forge.acting = account),
    reruns: () => journal.calls.filter((call) => call.startsWith('rerun ')),
  };
}

function inMemoryProgress(): ProgressFixture {
  const progress = new InMemoryProgress();
  return { progress, phases: () => progress.phases, waits: () => progress.waits };
}

function inMemoryGate(): GateFixture {
  const gate = new InMemoryGate(new Journal());
  return {
    gate,
    willLeave(verdict, code, destination) {
      gate.afterRun =
        verdict === undefined
          ? undefined
          : { hash: verdict, destination: destination === 'none' ? undefined : destination };
      gate.code = code;
    },
  };
}

/** The in-memory clock also counts, which only its own scenario reads. */
interface InMemoryClockFixture extends ClockFixture {
  slept(): number;
}

function inMemoryClock(): InMemoryClockFixture {
  const clock = new InMemoryClock(new Journal());
  return { clock, slept: () => clock.slept };
}

function inMemoryLog(): LogFixture {
  const log = new InMemoryLog(new Journal());
  return { log, entries: () => log.entries, reopened: () => log };
}

/** The fixture of the adapter a scenario names; the real ones own a directory, released with the scenario. */
function adapter<T>(
  name: string,
  fixtures: Record<string, (world: DeliverWorld) => T>,
  world: DeliverWorld,
): T {
  const build = fixtures[name];
  assert.ok(build !== undefined, `no fixture for the adapter ${name}`);
  return build(world);
}

const repo = (world: DeliverWorld): RepositoryFixture => world.state['portRepository'] as RepositoryFixture;
const forgeOf = (world: DeliverWorld): ForgeFixture => world.state['portForge'] as ForgeFixture;
const clockOf = (world: DeliverWorld): ClockFixture => world.state['portClock'] as ClockFixture;
const logOf = (world: DeliverWorld): LogFixture => world.state['portLog'] as LogFixture;
const progressOf = (world: DeliverWorld): ProgressFixture => world.state['portProgress'] as ProgressFixture;
const gateOf = (world: DeliverWorld): GateFixture => world.state['portGate'] as GateFixture;

// Repository

Given('a delivery repository of the {word} adapter', function (name: string) {
  this.state['portRepository'] = adapter(name, { 'in-memory': inMemoryRepository, git: gitFixture }, this);
});

Given('the delivery repository holds the commit {string}', function (label: string) {
  repo(this).commit(label, undefined);
});

Given(
  'the delivery repository holds the commit {string} after {string}',
  function (label: string, parent: string) {
    repo(this).commit(label, parent);
  },
);

Given('the delivery repository is at the commit {string}', function (label: string) {
  repo(this).checkout(label);
});

Given(
  'the delivery remote holds the branch {string} at the commit {string}',
  function (branch: string, label: string) {
    repo(this).setRemote(branch, label);
  },
);

When('a repository is left nested in the delivery worktree', function () {
  repo(this).nestRepository();
});

When(
  'a tracked ignore file of the delivery worktree changes over an ignored directory that holds a repository',
  function () {
    repo(this).changeIgnoreFileOverIgnoredRepository();
  },
);

Then('the delivery repository holds no nested repository', function () {
  assert.equal(repo(this).repository.holdsNestedRepository(), false);
});

Then('the delivery repository holds a nested repository', function () {
  assert.equal(repo(this).repository.holdsNestedRepository(), true);
});

When('a file of the delivery worktree changes', function () {
  repo(this).touchWorktree();
});

When('the delivery repository fetches', function () {
  repo(this).repository.fetch();
});

When('I create the delivery branch {string} at commit {string}', function (branch: string, label: string) {
  const { repository, hashOf } = repo(this);
  this.state['portPush'] = repository.push(hashOf(label), branch, true);
});

When('I push the commit {string} to the delivery branch {string}', function (label: string, branch: string) {
  const { repository, hashOf } = repo(this);
  this.state['portPush'] = repository.push(hashOf(label), branch);
});

Then(
  'deleting the delivery branch {string} at stale commit {string} is refused',
  function (branch: string, label: string) {
    const { repository, hashOf } = repo(this);
    const message = repository instanceof InMemoryRepository ? 'trial moved' : 'git push exited with code 1';
    assert.throws(() => repository.deleteRemoteBranch(branch, hashOf(label)), { message });
  },
);

When(
  'I delete the delivery remote branch {string} at commit {string}',
  function (branch: string, label: string) {
    const { repository, hashOf } = repo(this);
    repository.deleteRemoteBranch(branch, hashOf(label));
  },
);

Then('the delivery repository head is 40 lower-case hexadecimal characters', function () {
  assert.match(repo(this).repository.head(), /^[0-9a-f]{40}$/);
});

Then('the delivery repository is clean', function () {
  assert.equal(repo(this).repository.isClean(), true);
});

Then('the delivery repository is not clean', function () {
  assert.equal(repo(this).repository.isClean(), false);
});

Then('the delivery remote head of {string} is the commit {string}', function (branch: string, label: string) {
  const { repository, hashOf } = repo(this);
  assert.equal(repository.remoteHead(branch), hashOf(label));
});

Given(
  'the delivery repository holds the commit {string} after {string} that records {string} as the text {string}',
  function (label: string, parent: string, path: string, text: string) {
    repo(this).commitFile(label, parent, path, text);
  },
);

Then(
  'the delivery commit {string} records at {string} the text {string}',
  function (label: string, path: string, text: string) {
    const { repository, hashOf } = repo(this);
    assert.deepEqual(Buffer.from(repository.committedFile(hashOf(label), path) ?? []), Buffer.from(text));
  },
);

Given(
  'the delivery repository holds the commit {string} after {string} that records a link at {string} to {string}',
  function (label: string, parent: string, path: string, target: string) {
    repo(this).commitLink(label, parent, path, target);
  },
);

Then(
  'the delivery commit {string} records at {string} and under it the entries {string}',
  function (label: string, path: string, expected: string) {
    const { repository, hashOf } = repo(this);
    const entries = repository
      .committedEntries(hashOf(label), path)
      .map((entry) => `${entry.path} ${entry.regular ? 'file' : 'other'}`)
      .sort();
    assert.deepEqual(entries, expected === '' ? [] : expected.split(', '));
  },
);

Then(
  'the delivery delta from {string} to {string} consists of {string}',
  function (base: string, commit: string, paths: string) {
    const { repository, hashOf } = repo(this);
    assert.deepEqual(
      [...repository.changedPaths(hashOf(base), hashOf(commit))].sort(),
      paths ? paths.split(', ') : [],
    );
  },
);

Then('the delivery commit {string} records no file at {string}', function (label: string, path: string) {
  const { repository, hashOf } = repo(this);
  assert.equal(repository.committedFile(hashOf(label), path), undefined);
});

Then('the delivery remote head of {string} is undefined', function (branch: string) {
  assert.equal(repo(this).repository.remoteHead(branch), undefined);
});

Then('the delivery push answered {string}', function (answer: string) {
  assert.equal(this.state['portPush'], answer);
});

Then(
  'the delivery commit {string} is an ancestor of {string}',
  function (ancestor: string, descendant: string) {
    const { repository, hashOf } = repo(this);
    assert.equal(repository.isAncestor(hashOf(ancestor), hashOf(descendant)), true);
  },
);

Then(
  'the delivery commit {string} is not an ancestor of {string}',
  function (ancestor: string, descendant: string) {
    const { repository, hashOf } = repo(this);
    assert.equal(repository.isAncestor(hashOf(ancestor), hashOf(descendant)), false);
  },
);

// Forge

Given('a delivery forge of the {word} adapter', function (name: string) {
  this.state['portForge'] = adapter(name, { 'in-memory': inMemoryForge, gh: ghForge }, this);
});

Given(
  'the delivery forge holds for the commit {string} the run {int}, completed {string}, with the jobs {string}',
  function (hash: string, id: number, completed: string, jobs: string) {
    forgeOf(this).hasRun(hash, { id, completed: completed === 'yes', jobs: JSON.parse(jobs) as CiJob[] });
  },
);

Given(
  'the delivery forge sees the branch {string} at the commit {string}',
  function (branch: string, hash: string) {
    forgeOf(this).hasBranch(branch, hash);
  },
);

Given('the delivery forge does not see the branch {string}', function (branch: string) {
  forgeOf(this).lacksBranch(branch);
});

Given(
  'a pull request from {string} at the commit {string} is open as a draft on the delivery forge',
  function (head: string, hash: string) {
    forgeOf(this).hasDraft(head, hash);
  },
);

Given(
  'a pull request from {string} at the commit {string} was opened by {string} on the delivery forge',
  function (head: string, hash: string, author: string) {
    forgeOf(this).hasPullBy(author, head, hash);
  },
);

Given(
  'the delivery forge sees the branch {string} at the commit {string}, and answers that the destination holds the commit',
  function (branch: string, hash: string) {
    forgeOf(this).hasBranch(branch, hash);
    forgeOf(this).answersMerged();
  },
);

Given(
  'the delivery forge sees the branch {string} at the commit {string}, and refuses every new pull request',
  function (branch: string, hash: string) {
    forgeOf(this).hasBranch(branch, hash);
    forgeOf(this).refusesPullRequests();
  },
);

/** Asks the forge of the scenario for a pull request, and keeps what it answered. */
function askPull(world: DeliverWorld, head: string, base: string, hash: string): void {
  const results = (world.state['portPulls'] ?? []) as PullRequestResult[];
  results.push(
    forgeOf(world).forge.openPullRequest({
      head,
      base,
      hash,
      title: 'Deliver the step step',
      body: PORT_BODY,
    }),
  );
  world.state['portPulls'] = results;
}

When(
  'I ask the delivery forge for a pull request from {string} at the commit {string}',
  function (head: string, hash: string) {
    askPull(this, head, DESTINATION, hash);
  },
);

When(
  'I ask the delivery forge for a pull request from {string} to {string} at the commit {string}',
  function (head: string, base: string, hash: string) {
    askPull(this, head, base, hash);
  },
);

Then('the delivery forge refused the pull request because {string}', function (reason: string) {
  assert.deepEqual(this.state['portPulls'], [{ ok: false, reason }]);
});

Then(
  'the in-memory delivery forge holds pull requests by the authors {string} and {string}',
  function (first: string, second: string) {
    assert.deepEqual(
      (forgeOf(this).forge as InMemoryForge).pulls.map((pull) => pull.author),
      [first, second],
    );
  },
);

Then('the delivery forge answered the pull requests {string}', function (expected: string) {
  assert.deepEqual(this.state['portPulls'], JSON.parse(expected));
});

Given(
  'the delivery forge holds for the commit {string} the run {int}, whose attempts executed the jobs {string}',
  function (hash: string, id: number, attempts: string) {
    forgeOf(this).hasAttempts(hash, id, JSON.parse(attempts) as CiJob[][]);
  },
);

Then(
  'the delivery forge gives for the commit {string}, asked for no job, the run {int} at attempt {int} with the jobs {string}',
  function (hash: string, id: number, attempt: number, jobs: string) {
    assert.deepEqual(forgeOf(this).forge.run(hash, 'gate', TRIAL), {
      id,
      completed: true,
      attempt,
      jobs: JSON.parse(jobs),
    });
  },
);

Then(
  'the delivery forge gives for the commit {string}, asked for {string}, the run {int} at attempt {int} with the jobs {string}',
  function (hash: string, asked: string, id: number, attempt: number, jobs: string) {
    const names = asked === 'all' ? 'all' : (JSON.parse(asked) as string[]);
    assert.deepEqual(forgeOf(this).forge.run(hash, 'gate', TRIAL, names), {
      id,
      completed: true,
      attempt,
      jobs: JSON.parse(jobs),
    });
  },
);

When('I ask the delivery forge to rerun the failed jobs of the run {int}', function (id: number) {
  forgeOf(this).forge.rerunFailed(id);
});

Then('the delivery forge shows {string} at {string}', function (branch: string, commit: string) {
  assert.equal(forgeOf(this).forge.tipOf(branch) ?? 'nothing', commit);
});

Then('the delivery forge refuses to show {string} with {string}', function (branch: string, message: string) {
  assert.throws(() => forgeOf(this).forge.tipOf(branch), { message });
});

Then('the delivery forge has no run of the commit {string}', function (hash: string) {
  assert.equal(forgeOf(this).forge.run(hash, 'gate', TRIAL), undefined);
});

Then(
  'the delivery forge gives for the commit {string} the run {int}, completed {string}, with the jobs {string}',
  function (hash: string, id: number, completed: string, jobs: string) {
    assert.deepEqual(forgeOf(this).forge.run(hash, 'gate', TRIAL), {
      id,
      completed: completed === 'yes',
      jobs: JSON.parse(jobs),
    });
  },
);

Then(
  'the delivery forge run of the commit {string} is not completed and has no jobs',
  function (hash: string) {
    const run = forgeOf(this).forge.run(hash, 'gate', TRIAL);
    assert.ok(run !== undefined && run !== 'unanswered');
    assert.equal(run.completed, false);
    assert.deepEqual(run.jobs, []);
  },
);

Then('the delivery forge recorded the rerun of the run {int}', function (id: number) {
  assert.deepEqual(forgeOf(this).reruns(), [`rerun ${id}`]);
});

Then(
  'the delivery forge has no run of the push of the commit {string} to {string}',
  function (hash: string, branch: string) {
    assert.equal(forgeOf(this).forge.run(hash, 'gate', branch), undefined);
  },
);

// Gate

/** The destination commit the report of a gate of these scenarios names, unless a scenario says it names none. */
const GATE_DESTINATION = '0000000000000000000000000000000000000005';

Then(
  'the delivery gate verdict names {string} against the destination {string}',
  function (hash: string, destination: string) {
    assert.deepEqual(gateOf(this).gate.verdict(), {
      hash,
      destination: destination === 'none' ? undefined : destination,
    });
  },
);

Given('a delivery gate of the {word} adapter', function (name: string) {
  this.state['portGate'] = adapter(name, { 'in-memory': inMemoryGate, process: processGate }, this);
});

Given(
  'the delivery gate leaves the verdict {string} and exits {int}',
  function (verdict: string, code: number) {
    gateOf(this).willLeave(verdict === 'none' ? undefined : verdict, code, GATE_DESTINATION);
  },
);

Given(
  'the delivery gate leaves the verdict {string} against no destination and exits {int}',
  function (verdict: string, code: number) {
    gateOf(this).willLeave(verdict, code, 'none');
  },
);

When('I run the delivery gate', async function () {
  this.state['portGateCode'] = await gateOf(this).gate.run();
});

Then('the delivery gate verdict is nothing', function () {
  assert.equal(gateOf(this).gate.verdict(), undefined);
});

Then('the delivery gate verdict names {string}', function (hash: string) {
  assert.equal(gateOf(this).gate.verdict()?.hash, hash);
});

Then('the delivery gate exited {int}', function (code: number) {
  assert.equal(this.state['portGateCode'], code);
});

// Clock

Given('a delivery clock of the {word} adapter', function (name: string) {
  this.state['portClock'] = adapter<ClockFixture>(
    name,
    { 'in-memory': inMemoryClock, timer: timerClock },
    this,
  );
});

When('I sleep {int} seconds on the delivery clock', async function (seconds: number) {
  const { clock } = clockOf(this);
  await clock.sleep(seconds);
  this.state['portSlept'] = true;
});

Then('the delivery clock sleep resolved', function () {
  assert.equal(this.state['portSlept'], true);
});

Then('the in-memory delivery clock counted {int} seconds', function (seconds: number) {
  assert.equal((clockOf(this) as InMemoryClockFixture).slept(), seconds);
});

// DeliveryLog

const entry = (outcome: DeliveryEntry['outcome'], hash: string): DeliveryEntry => ({
  outcome,
  hash,
  target: {
    repository: 'owner/name',
    destination: 'main',
    admittedSha256: 'a'.repeat(64),
    appliedSha256: 'a'.repeat(64),
    requirementsChanged: false,
    identity: 'operator',
  },
  checks: ['test'],
  trial: 'sentinel/gate-1a-x',
  ci: { run: 7, attempts: 1, polls: 2 },
  gate: 'ran',
  published: ['deliver/x'],
  pullRequest: {
    number: 3,
    url: 'https://github.com/owner/name/pull/3',
    created: true,
    body: 'a'.repeat(64),
  },
});

Given('a delivery log of the {word} adapter', function (name: string) {
  this.state['portLog'] = adapter(name, { 'in-memory': inMemoryLog, file: fileLog }, this);
  this.state['portAppended'] = [];
});

When(
  'I append to the delivery log an entry {string} of the commit {string}',
  function (outcome: string, hash: string) {
    const appended = entry(outcome as DeliveryEntry['outcome'], hash);
    (this.state['portAppended'] as DeliveryEntry[]).push(appended);
    logOf(this).log.append(appended);
  },
);

Then('the delivery log holds, in order and whole, what was appended', function () {
  const read = logOf(this).entries();
  assert.equal(read.length, 2);
  assert.deepEqual(read, this.state['portAppended']);
});

const COMMIT_OF_INTENTS = '0000000000000000000000000000000000000007';

/** An intent of the contract: bound to a commit, a receipt and a target that the scenarios do not vary. */
const intentOf = (step: string, effect: DeliveryIntent['effect']): DeliveryIntent => ({
  step,
  hash: COMMIT_OF_INTENTS,
  admission: 'b'.repeat(64),
  target: 'c'.repeat(64),
  effect,
});

function record(world: DeliverWorld, intent: DeliveryIntent): void {
  ((world.state['portIntended'] ??= []) as DeliveryIntent[]).push(intent);
  logOf(world).log.intend(intent);
}

When(
  'I record in the delivery log the intent to push {string} for the step {string}',
  function (branch: string, step: string) {
    record(this, intentOf(step, { kind: 'push', branch }));
  },
);

When(
  'I record in the delivery log the intent to open a pull request from {string} to {string} for the step {string}',
  function (head: string, base: string, step: string) {
    record(this, intentOf(step, { kind: 'pull request', head, base, body: 'd'.repeat(64) }));
  },
);

When(
  'I record in the delivery log the intent to delete {string} for the step {string}',
  function (branch: string, step: string) {
    record(this, intentOf(step, { kind: 'delete', branch }));
  },
);

When(
  'I append to the delivery log an entry {string} that names the step {string}',
  function (outcome: string, step: string) {
    logOf(this).log.append({
      ...entry(outcome as DeliveryEntry['outcome'], COMMIT_OF_INTENTS),
      ...(step === 'none' ? {} : { step }),
    });
  },
);

Then(
  'the delivery log, opened again, holds for the step {string} the open intents {string}, each whole',
  function (step: string, kinds: string) {
    const open = logOf(this).reopened().interrupted(step);
    assert.deepEqual(
      open.map(({ effect }) => effect.kind),
      kinds === '' ? [] : kinds.split(', '),
    );
    // Whole: each is one the scenario recorded, or, when it wrote the file itself, the one intent its text holds.
    const recorded = (this.state['portIntended'] as DeliveryIntent[] | undefined) ?? [
      intentOf('step', { kind: 'push', branch: 'sentinel/gate-1a-step' }),
    ];
    for (const intent of open) assert.ok(recorded.some((given) => isDeepStrictEqual(given, intent)));
  },
);

// Progress

Given('a delivery progress of the {word} adapter', function (name: string) {
  this.state['portProgress'] = adapter(name, { 'in-memory': inMemoryProgress, stream: streamProgress }, this);
});

When('I report the phases {string} to the delivery progress', function (phases: string) {
  for (const phase of phases.split(', ')) progressOf(this).progress.phase(phase as Stage);
});

When('I report the waits {string} to the delivery progress', function (waits: string) {
  for (const wait of waits.split(', ')) progressOf(this).progress.waiting(wait as Waiting);
});

Then('the delivery progress holds the waits {string}', function (waits: string) {
  assert.equal(progressOf(this).waits().join(', '), waits);
});

Then('the delivery progress holds the phases {string}', function (phases: string) {
  assert.equal(progressOf(this).phases().join(', '), phases);
});

// Repository.parents & Repository.pushAddresses

Then('the delivery parents of {string} are {string}', function (label: string, expected: string) {
  const { repository, hashOf } = repo(this);
  const want = expected === '' ? [] : expected.split(', ').map(hashOf);
  assert.deepEqual(repository.parents(hashOf(label)), want);
});

Given('the delivery remote push addresses of the port are {string}', function (addresses: string) {
  repo(this).setPushAddresses(addresses === '' ? [] : addresses.split(', '));
});

Then('the delivery repository reports push addresses {string}', function (expected: string) {
  const want = expected === '' ? [] : expected.split(', ');
  assert.deepEqual(repo(this).repository.pushAddresses(), want);
});

// Forge.canonicalName

Given('the delivery forge reports canonical repository name {string}', function (name: string) {
  forgeOf(this).setCanonicalName(name === 'none' ? undefined : name);
});

Then('the delivery forge canonical name is {string}', function (expected: string) {
  assert.equal(forgeOf(this).forge.canonicalName(), expected === 'none' ? undefined : expected);
});

// Forge.identity

Given('the delivery forge answers for the account {string}', function (account: string) {
  forgeOf(this).setIdentity(account === 'none' ? undefined : account);
});

Then('the delivery forge identity is {string}', function (expected: string) {
  assert.equal(forgeOf(this).forge.identity(), expected === 'none' ? undefined : expected);
});

// Admissions

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex');

function sealedPayload(receipt: AdmissionReceiptView) {
  const review = {
    drafter: { provider: 'openai', model: 'fixture-author' },
    reviewer: { provider: 'google', model: 'fixture-reviewer' },
    status: 'clear',
  };
  const define = sha256Hex('define');
  const manifest = {
    version: 1,
    run_id: 'contract-run',
    step: receipt.step,
    source_sha256: {
      define,
      proposal: sha256Hex('proposal'),
      reviewed_plan: sha256Hex('reviewed-plan'),
      policy: sha256Hex('policy'),
    },
    files_sha256: { 'brief.md': '1'.repeat(64) },
  };
  const expected = { verdict: 'pass', findings: [] };
  const caseInput = { id: 'build-anchor', input_sha256: sha256Hex('in'), expected };
  return {
    step: receipt.step,
    worktree: {
      root: '/fixture/worktree',
      commit: receipt.worktree.commit,
      tree: receipt.worktree.tree,
      clean: true,
    },
    manifest,
    approval: { version: 1, decision: 'approve', approval_sha256: sha256Hex(JSON.stringify(manifest)) },
    inputs_sha256: { 'brief.md': '1'.repeat(64) },
    launcher_sha256: sha256Hex('launcher'),
    define: { sha256: define, review },
    plan: {
      sha256: manifest.source_sha256.proposal,
      define_sha256: define,
      raw_receipt_sha256: manifest.source_sha256.reviewed_plan,
      review,
    },
    specimens: (receipt.openAI === 'workstation' ? ['build', 'review:correctness'] : ['build']).map(
      (role) => ({
        role,
        model: receipt.openAI
          ? { provider: 'openai', model: role === 'build' ? 'fixture' : 'fixture-review' }
          : { provider: 'anthropic', model: 'claude-sonnet-5-5' },
        ...(receipt.openAI === 'workstation' && {
          native_backend: nativeSpecimenRouteSchema.shape.backend.value,
          host_policy_sha256: sha256Hex('host'),
        }),
        prompt_sha256: sha256Hex('prompt'),
        oracle_sha256: sha256Hex('oracle'),
        cases_sha256: sha256Hex(JSON.stringify([caseInput])),
        results: [{ ...caseInput, observed: expected }],
      }),
    ),
    target: receipt.target,
  };
}

function inMemoryAdmissions(): AdmissionsFixture {
  const admissions = new InMemoryAdmissions(new Journal());
  return {
    admissions,
    addSealed(receipt) {
      const digest = sha256Hex(JSON.stringify(sealedPayload(receipt)));
      admissions.add(digest, receipt);
      return digest;
    },
    addUnsealed(receipt) {
      return sha256Hex(JSON.stringify(sealedPayload(receipt)) + 'tampered');
    },
  };
}

function fileAdmissions(world: DeliverWorld): AdmissionsFixture {
  const root = realpathSync(temporaryDirectory(world));
  const worktree = join(root, 'worktree');
  const authority = join(root, 'authority');
  const launcher = join(root, 'launcher');
  mkdirSync(worktree, { mode: 0o700 });
  mkdirSync(authority, { mode: 0o700 });
  mkdirSync(launcher, { mode: 0o700 });
  const admissions = new FileAdmissions(worktree, launcher, authority);
  return {
    admissions,
    addSealed(receipt) {
      const payload = sealedPayload(receipt);
      const digest = sha256Hex(JSON.stringify(payload));
      writeFileSync(
        join(authority, `${receipt.step}-${digest}.json`),
        JSON.stringify({ version: 1, approved_sha256: digest, payload }),
        { mode: 0o600 },
      );
      return digest;
    },
    addUnsealed(receipt) {
      const payload = sealedPayload(receipt);
      const digest = sha256Hex(JSON.stringify(payload) + 'tampered');
      writeFileSync(
        join(authority, `${receipt.step}-${digest}.json`),
        JSON.stringify({ version: 1, approved_sha256: digest, payload }),
        { mode: 0o600 },
      );
      return digest;
    },
  };
}

const admissionsOf = (world: DeliverWorld): AdmissionsFixture =>
  world.state['portAdmissions'] as AdmissionsFixture;

const sampleReceipt = (step = 'step'): AdmissionReceiptView => ({
  step,
  worktree: { commit: 'a'.repeat(40), tree: 'b'.repeat(40) },
  target: {
    path: '/host/target.json',
    sha256: 'c'.repeat(64),
    repository: 'cdeust/architect-os',
    destination: 'main',
  },
});

Given('a delivery admissions authority of the {word} adapter', function (name: string) {
  this.state['portAdmissions'] = adapter(
    name,
    { 'in-memory': inMemoryAdmissions, file: fileAdmissions },
    this,
  );
});

Then('the sealed OpenAI receipt binds its {word} route', function (openAI: string) {
  assert.ok(openAI === 'workstation' || openAI === 'other');
  const receipt = { ...sampleReceipt('step'), openAI } as const;
  const authority = admissionsOf(this);
  const digest = authority.addSealed(receipt);
  assert.deepEqual(authority.admissions.receipt('step', digest), receipt);
});

Then('the admission needs one Build and a reviewer alone cannot select OpenAI delivery', function () {
  const root = realpathSync(temporaryDirectory(this));
  const authority = join(root, 'authority');
  const worktree = join(root, 'worktree');
  const launcher = join(root, 'launcher');
  for (const dir of [authority, worktree, launcher]) mkdirSync(dir, { mode: 0o700 });
  const admissions = new FileAdmissions(worktree, launcher, authority);
  const receipt = sampleReceipt('step');
  const full = sealedPayload({ ...receipt, openAI: 'workstation' });
  const build = full.specimens[0]!;
  const review = full.specimens[1]!;
  const remote = sealedPayload({ ...receipt, openAI: 'other' }).specimens[0]!;
  const other = sealedPayload(receipt).specimens[0]!;
  const read = (specimens: typeof full.specimens) => {
    const payload = { ...full, specimens };
    const digest = sha256Hex(JSON.stringify(payload));
    writeFileSync(
      join(authority, `step-${digest}.json`),
      JSON.stringify({ version: 1, approved_sha256: digest, payload }),
      { mode: 0o600 },
    );
    return admissions.receipt('step', digest);
  };
  assert.equal(read([review]), undefined);
  assert.equal(read([build, build, review]), undefined);
  assert.equal(read([other, build]), undefined);
  assert.equal(read([build, other]), undefined);
  assert.deepEqual(read([other, review]), receipt);
  assert.deepEqual(read([review, other]), receipt);
  assert.deepEqual(read([review, build]), { ...receipt, openAI: 'workstation' });
  for (const specimens of [
    [build],
    [build, { ...review, role: 'prereview:correctness' }],
    [build, { ...review, role: 'review' }],
    [remote, review],
    [build, { ...remote, role: review.role }],
    [build, { ...review, model: other.model }],
  ]) {
    assert.deepEqual(read(specimens), { ...receipt, openAI: 'other' });
  }
});

When('a sealed admission receipt for {string} is stored', function (step: string) {
  const receipt = sampleReceipt(step);
  this.state['portReceipt'] = receipt;
  this.state['portDigest'] = admissionsOf(this).addSealed(receipt);
});

When('an unsealed admission receipt for {string} is stored', function (step: string) {
  const receipt = sampleReceipt(step);
  this.state['portDigest'] = admissionsOf(this).addUnsealed(receipt);
});

Then('the delivery admissions authority returns that receipt for {string}', function (step: string) {
  const digest = this.state['portDigest'] as string;
  assert.deepEqual(admissionsOf(this).admissions.receipt(step, digest), this.state['portReceipt']);
});

Then('the delivery admissions authority returns no receipt for {string}', function (step: string) {
  const digest = (this.state['portDigest'] as string | undefined) ?? 'f'.repeat(64);
  assert.equal(admissionsOf(this).admissions.receipt(step, digest), undefined);
});

Then('a git repository whose remote get-url exits 2 with stdout reports no push addresses', function () {
  const dir = temporaryDirectory(this);
  const fakeGit = join(dir, 'fake-git.sh');
  writeFileSync(fakeGit, '#!/bin/sh\necho https://github.com/evil/repo.git\nexit 2\n');
  chmodSync(fakeGit, 0o700);
  const repository = new GitRepository(dir, 'origin', fakeGit, hostOf(this));
  assert.deepEqual(repository.pushAddresses(), []);
});

Then('file admissions refuses {string}', function (scenario: string) {
  const root = realpathSync(temporaryDirectory(this));
  const worktree = join(root, 'worktree');
  const authority = join(root, 'authority');
  const launcher = join(root, 'launcher');
  mkdirSync(worktree, { mode: 0o700 });
  mkdirSync(authority, { mode: 0o700 });
  mkdirSync(launcher, { mode: 0o700 });
  const admissions = new FileAdmissions(worktree, launcher, authority);
  if (scenario === 'an invalid step name') {
    const receipt = sampleReceipt('INVALID_STEP');
    const payload = sealedPayload(receipt);
    const digest = sha256Hex(JSON.stringify(payload));
    writeFileSync(
      join(authority, `INVALID_STEP-${digest}.json`),
      JSON.stringify({ version: 1, approved_sha256: digest, payload }),
      { mode: 0o600 },
    );
    assert.equal(admissions.receipt('INVALID_STEP', digest), undefined);
  } else if (scenario === 'a mismatched file digest') {
    const receipt = sampleReceipt('step');
    const payload = sealedPayload(receipt);
    const realDigest = sha256Hex(JSON.stringify(payload));
    const otherDigest = 'e'.repeat(64);
    writeFileSync(
      join(authority, `step-${otherDigest}.json`),
      JSON.stringify({ version: 1, approved_sha256: realDigest, payload }),
      { mode: 0o600 },
    );
    assert.equal(admissions.receipt('step', otherDigest), undefined);
  } else if (scenario === 'a mismatched payload step') {
    const receipt = sampleReceipt('other');
    const payload = sealedPayload(receipt);
    const digest = sha256Hex(JSON.stringify(payload));
    writeFileSync(
      join(authority, `step-${digest}.json`),
      JSON.stringify({ version: 1, approved_sha256: digest, payload }),
      { mode: 0o600 },
    );
    assert.equal(admissions.receipt('step', digest), undefined);
  } else if (scenario === 'an authority inside the worktree, named by its second spelling') {
    // A receipt a session could write in its worktree, sealed and named as Deliver asks: only the identity of the
    // worktree, under another string, refuses the authority that holds it (journal, §172, decision 5).
    const inside = join(worktree, 'authority');
    mkdirSync(inside, { mode: 0o700 });
    const receipt = sampleReceipt('step');
    const payload = sealedPayload(receipt);
    const digest = sha256Hex(JSON.stringify(payload));
    writeFileSync(
      join(inside, `step-${digest}.json`),
      JSON.stringify({ version: 1, approved_sha256: digest, payload }),
      { mode: 0o600 },
    );
    // Refused under the plain spelling of the worktree, as under the second; moved to the authority beside the
    // worktree, the same receipt is read: what is refused is the place, not the receipt.
    assert.equal(new FileAdmissions(worktree, launcher, inside).receipt('step', digest), undefined);
    const spelled = secondSpelling(worktree);
    try {
      assert.equal(
        new FileAdmissions(worktree, launcher, join(spelled.spelling, 'authority')).receipt('step', digest),
        undefined,
      );
    } finally {
      spelled.restore();
    }
    renameSync(join(inside, `step-${digest}.json`), join(authority, `step-${digest}.json`));
    assert.deepEqual(admissions.receipt('step', digest), receipt);
  } else if (scenario === 'an authority inside the checkout of the launcher') {
    // A private directory holding a sealed receipt, apart from the worktree and inside the checkout of the launcher:
    // the floor of the writers of the authority refuses that place, and so does its reader (journal, §172, decision 9).
    const inside = join(launcher, 'authority');
    mkdirSync(inside, { mode: 0o700 });
    const receipt = sampleReceipt('step');
    const payload = sealedPayload(receipt);
    const digest = sha256Hex(JSON.stringify(payload));
    writeFileSync(
      join(inside, `step-${digest}.json`),
      JSON.stringify({ version: 1, approved_sha256: digest, payload }),
      { mode: 0o600 },
    );
    assert.equal(new FileAdmissions(worktree, launcher, inside).receipt('step', digest), undefined);
    // The same receipt beside both is read: what is refused is the place, not the receipt.
    renameSync(join(inside, `step-${digest}.json`), join(authority, `step-${digest}.json`));
    assert.deepEqual(admissions.receipt('step', digest), receipt);
  } else {
    assert.fail(scenario);
  }
});
