import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deliver, type Delivery } from '../../src/application/deliver.js';
import type { Pace } from '../../src/application/deliver.js';
import type { Target } from '../../src/domain/target.js';
import { resumption } from '../../src/domain/intents.js';
import type { CiRun, DeliveryIntent, Audience } from '../../src/domain/ports.js';
import { pullRequestBody } from '../../src/domain/pull-request.js';
import { InMemoryAdmissions } from '../../src/infrastructure/in-memory-admissions.js';
import { InMemoryClock } from '../../src/infrastructure/in-memory-clock.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { InMemoryGate } from '../../src/infrastructure/in-memory-gate.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryLog } from '../../src/infrastructure/in-memory-log.js';
import { InMemoryProgress } from '../../src/infrastructure/in-memory-progress.js';
import { InMemoryRepository } from '../../src/infrastructure/in-memory-repository.js';
import { parseStepRecord } from '../../src/infrastructure/step-record.js';
import { DEFAULT_ADMISSION_DIGEST, stepRecord } from './record-fixture.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

const DEFAULT_TARGET_SHA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const CHANGED_TARGET_SHA = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const DEFAULT_TREE = 'd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0';

function recordFor(parentHash: string, step = 'step') {
  return {
    ...stepRecord(step),
    tree: { commit: parentHash, tree: DEFAULT_TREE, clean: true },
  };
}

interface Scene {
  target: Target;
  targetSha256: string;
  /** The cadences of the command, the same for every target. */
  config: Pace;
  /** The commit to deliver and its parent, as hexadecimal hashes. */
  commit: string;
  parent: string;
  journal: Journal;
  repository: InMemoryRepository;
  forge: InMemoryForge;
  gate: InMemoryGate;
  clock: InMemoryClock;
  log: InMemoryLog;
  progress: InMemoryProgress;
  admissions: InMemoryAdmissions;
  parseRecord: typeof parseStepRecord;
  result?: Delivery;
}

/** The trial branch and the work branch of the name `step`. */
const TRIAL = 'sentinel/gate-1a-step';
const WORK = 'deliver/step';
const RECORD = 'steps/step/record.json';
/**
 * A scenario speaks of commits by short names (`h1`, `p0`); the ports hold 40 hexadecimal characters, which the names
 * stand for on the way in (`hex`) and on the way out (`named`).
 */
const LETTERS = 'abcdefabcd';
const hex = (name: string): string => {
  const match = /^([hp])([0-9])$/.exec(name);
  if (match === null) return name;
  return (match[1] === 'h' ? (match[2] as string) : (LETTERS[Number(match[2])] as string)).repeat(40);
};
const SHORT_NAMES = ['h', 'p'].flatMap((letter) =>
  Array.from({ length: 10 }, (_, digit) => `${letter}${digit}`),
);
const named = (text: string): string =>
  text.replace(/[0-9a-f]{40}/g, (found) => SHORT_NAMES.find((name) => hex(name) === found) ?? found);

const scene = (world: DeliverWorld): Scene => world.state['delivery'] as Scene;
const result = (world: DeliverWorld): Delivery => scene(world).result as Delivery;

const job = (
  name: string,
  conclusion: CiRun['jobs'][number]['conclusion'],
  hadRunner: boolean,
  failedStep: boolean,
) => ({
  name,
  conclusion,
  hadRunner,
  failedStep,
});

/** The runs a scenario can make the forge answer; the id is that of the run all along (a rerun keeps it). */
function ciRun(kind: string): CiRun | undefined {
  switch (kind) {
    case 'admission-1':
    case 'admission-unnumbered':
    case 'accepted-2': {
      const passed = kind === 'accepted-2';
      return {
        id: 42,
        completed: true,
        ...(kind === 'admission-unnumbered' ? {} : { attempt: passed ? 2 : 1 }),
        jobs: [
          {
            ...job('gate-linux', passed ? 'success' : 'failure', true, !passed),
            ...(passed ? {} : { firstStepFailure: 'Require all producers' }),
          },
          job('producer', passed ? 'success' : 'cancelled', passed, false),
          job('gate-macos', 'success', true, false),
        ],
      };
    }
    case 'missing':
      return undefined;
    case 'waiting':
      return { id: 42, completed: false, jobs: [] };
    case 'green':
      return {
        id: 42,
        completed: true,
        jobs: [job('gate-linux', 'success', true, false), job('gate-macos', 'success', true, false)],
      };
    case 'no-runner':
      return {
        id: 42,
        completed: true,
        jobs: [job('gate-linux', 'success', true, false), job('gate-macos', 'cancelled', false, false)],
      };
    case 'failed':
      return {
        id: 42,
        completed: true,
        jobs: [job('gate-linux', 'failure', true, true), job('gate-macos', 'success', true, false)],
      };
    default:
      throw new Error(`unknown CI run kind: ${kind}`);
  }
}

Given('the delivery Linux gate has a required producer', function () {
  const { ci } = scene(this).target.requires;
  assert.ok(ci !== 'none');
  ci.dependencies = {
    'gate-linux': { producers: ['producer'], admissionStep: 'Require all producers' },
  };
});

Given(
  'a delivery over the in-memory ports, the commit {string} ahead of the destination at {string}',
  function (commit: string, parent: string) {
    const journal = new Journal();
    const repository = new InMemoryRepository(journal, hex(commit));
    repository.link(hex(parent), hex(commit));
    repository.remotes.set('main', hex(parent));
    repository.addresses = ['https://github.com/cdeust/architect-os.git'];
    repository.files.set(
      `${hex(commit)} ${RECORD}`,
      Buffer.from(`${JSON.stringify(recordFor(hex(parent)), null, 2)}\n`),
    );
    const forge = new InMemoryForge(journal, 'cdeust/architect-os', repository.remotes);
    // The operator's account: the one the forge answers for, and the author of what it opens.
    forge.acting = 'cdeust';
    forge.script(hex(commit), TRIAL, [ciRun('green')]);
    const gate = new InMemoryGate(journal);
    gate.afterRun = { hash: hex(commit), destination: hex(parent) };
    const admissions = new InMemoryAdmissions(journal);
    admissions.add(DEFAULT_ADMISSION_DIGEST, {
      step: 'step',
      worktree: { commit: hex(parent), tree: DEFAULT_TREE },
      target: {
        path: '/host/target.json',
        sha256: DEFAULT_TARGET_SHA,
        repository: 'cdeust/architect-os',
        destination: 'main',
      },
    });
    this.state['delivery'] = {
      target: {
        description: 'scenario',
        repository: 'cdeust/architect-os',
        remote: 'origin',
        destination: 'main',
        workPrefix: 'deliver/',
        pullRequestTitle: 'Deliver the step ${name}',
        trialPrefix: 'sentinel/gate-1a-',
        requires: {
          step: { outcome: 'passed', checks: 'none' },
          gate: { command: ['npm', 'run', 'gate'] },
          ci: { workflow: 'gate', jobs: ['gate-linux', 'gate-macos'], attempts: 3, polls: 5 },
          identity: 'operator',
        },
        appendOnly: ['docs/design/journal.md'],
        skills: 'none',
      },
      targetSha256: DEFAULT_TARGET_SHA,
      config: { pollSeconds: 30, pullRequestPolls: 3 },
      commit: hex(commit),
      parent: hex(parent),
      journal,
      repository,
      forge,
      gate,
      clock: new InMemoryClock(journal),
      log: new InMemoryLog(journal),
      progress: new InMemoryProgress(),
      admissions,
      parseRecord: parseStepRecord,
    } satisfies Scene;
  },
);

Then(
  'a publication with {string} is {string} before the next effect',
  async function (change: string, result: string) {
    const s = scene(this);
    const repository = s.target.repository;
    const options = { name: 'step', until: 'end' as const, targetSha256: s.targetSha256 };
    // Reuse the standard delivery fixture, with its ordinary gate and CI.
    const name = 'sample-delivery';
    const app = change === 'App';
    const trialRequired = change !== 'no trial';
    if (!trialRequired) s.target.requires.ci = 'none';
    if (app) {
      s.target.requires.identity = { app: name };
      s.forge.acting = name + '[bot]';
    } else s.repository.addresses = ['git@github.com:' + repository + '.git'];
    const expected: Audience = {
      target_sha256: s.targetSha256,
      repository,
      id: 27,
      visibility: 'internal',
      base: 'main',
      work: WORK,
      trial: trialRequired ? TRIAL : null,
    };
    const files = { 'intent.md': 'Intent', 'spec.md': 'Specification', 'plan.md': 'Plan' };
    const digests = { 'intent.md': '', 'spec.md': '', 'plan.md': '' };
    for (const file of Object.keys(files) as (keyof typeof files)[]) {
      const bytes = Buffer.from(files[file] + '\n');
      digests[file] = createHash('sha256').update(bytes).digest('hex');
      const key = s.commit + ' steps/step/' + file;
      if (change !== 'absent ' + file)
        s.repository.files.set(key, change === 'edited ' + file ? Buffer.from(files[file]) : bytes);
    }
    const updates: Record<string, Partial<Audience>> = {
      target: { target_sha256: CHANGED_TARGET_SHA },
      repository: { repository: 'example-owner/fresh' },
      id: { id: 28 },
      visibility: { visibility: 'private' },
      base: { base: 'stable' },
      work: { work: 'aos/future' },
      trial: { trial: null },
    };
    const admission = s.admissions.receipt('step', DEFAULT_ADMISSION_DIGEST)!;
    const published = {
      ...admission,
      publication: { digests, audience: { ...expected, ...updates[change] } },
    };
    const otherTarget = { ...published, target: { ...admission.target, sha256: CHANGED_TARGET_SHA } };
    s.admissions.add(DEFAULT_ADMISSION_DIGEST, change === 'receipt target' ? otherTarget : published);
    const { forge, repository: git, progress } = s;
    forge.metadata = change === 'missing metadata' ? undefined : { id: 27, visibility: 'internal' };
    if (change === 'second parent') git.link(hex('p1'), s.commit);
    if (change === 'refused Step') {
      s.target.requires.step.outcome = 'any';
      git.files.set(
        s.commit + ' ' + RECORD,
        Buffer.from(JSON.stringify({ ...recordFor(s.parent), outcome: 'refused' })),
      );
    }
    if (change === 'unchanged intent')
      git.files.set(s.parent + ' steps/step/intent.md', git.files.get(s.commit + ' steps/step/intent.md')!);
    if (change === 'incomplete listing') {
      const list = git.committedEntries.bind(git);
      git.committedEntries = (hash, path) =>
        list(hash, path).filter((entry) => entry.path !== 'steps/step/spec.md');
    }

    // Vary the observable state at a port boundary, not after an assumed number of authorization reads.
    const phase = progress.phase.bind(progress);
    progress.phase = (stage) => {
      phase(stage);
      if (stage === "branche d'essai") {
        if (change === 'before trial') forge.metadata = undefined;
        if (change === 'receipt gone') s.admissions.receipt = () => undefined;
        if (change === 'selection gone') s.admissions.add(DEFAULT_ADMISSION_DIGEST, admission);
        if (change === 'receipt moved') s.admissions.add(DEFAULT_ADMISSION_DIGEST, otherTarget);
      }
      if (stage === 'publication' && change === 'before fetch') forge.metadata = undefined;
      if (stage === 'rangement' && change === 'before cleanup') forge.metadata = undefined;
    };
    if (change === 'before work') {
      const fetch = git.fetch.bind(git);
      git.fetch = () => {
        fetch();
        if (progress.phases.at(-1) === 'publication') forge.metadata = undefined;
      };
    }
    if (change === 'before pull request') {
      const push = git.push.bind(git);
      git.push = (hash, branch) => {
        const result = push(hash, branch);
        if (branch === WORK) forge.metadata = undefined;
        return result;
      };
    }
    if (change === 'before create') {
      const open = forge.openPullRequest.bind(forge);
      forge.openPullRequest = (request) => {
        forge.metadata = undefined;
        return open(request);
      };
    }
    if (change === 'before poll') {
      forge.staleReads = 1;
      const sleep = s.clock.sleep.bind(s.clock);
      s.clock.sleep = async (seconds) => {
        await sleep(seconds);
        forge.metadata = undefined;
      };
    }
    if (change === 'before retry' || change === 'retry') {
      forge.script(s.commit, TRIAL, [ciRun('no-runner'), ciRun('green')]);
      const run = forge.run.bind(forge);
      forge.run = (...args) => {
        const answer = run(...args);
        if (change === 'before retry') forge.metadata = undefined;
        return answer;
      };
    }
    const delivery = await deliver(options, s.target, s.config, { ...s, gate: () => s.gate });
    assert.equal(s.journal.calls.filter((call) => call.startsWith('parents ')).length, 1);
    const effects = s.journal.calls
      .filter((c) => /^(push |pullRequest |delete )/.test(c))
      .map((c) => c.split(' ')[0]);
    const calls = s.journal.calls;
    assert.deepEqual(
      calls.filter((c) => c.startsWith('rerun ')),
      change === 'retry' ? ['rerun 42'] : [],
    );
    assert.equal(forge.pulls.length, Number(result === 'delivered' || change === 'before cleanup'));
    if (change === 'before fetch') assert.equal(calls.filter((c) => c === 'fetch').length, 1);
    if (change === 'before poll') {
      assert.equal(s.clock.slept, s.config.pollSeconds);
      assert.equal(progress.phases.at(-1), 'publication');
      assert.ok(!('pullRequest' in delivery));
    }
    if (result === 'delivered') {
      assert.equal(delivery.outcome, 'delivered', JSON.stringify(delivery));
      assert.deepEqual(
        effects,
        trialRequired ? ['push', 'push', 'pullRequest', 'delete'] : ['push', 'pullRequest'],
      );
      assert.equal(
        calls.some((call) => call.startsWith('ci ')),
        trialRequired,
      );
      assert.ok(!s.repository.remotes.has(TRIAL));
      // A repeated delivery still binds the original branches, not a fresh local prefix.
      for (const what of ['trialPrefix', 'workPrefix'] as const) {
        if (!trialRequired && what === 'trialPrefix') continue;
        const original = s.target[what];
        s.target[what] = 'future/';
        const before = s.journal.calls.length;
        const replay = await deliver(options, s.target, s.config, { ...s, gate: () => s.gate });
        assert.ok('reason' in replay && replay.reason === 'accord de publication non vérifié');
        assert.equal(
          s.journal.calls.slice(before).some((c) => /^(push |pullRequest |delete )/.test(c)),
          false,
        );
        s.target[what] = original;
      }
    } else {
      assert.equal(delivery.outcome, 'stopped', JSON.stringify(delivery));
      assert.ok(
        'reason' in delivery && delivery.reason === 'accord de publication non vérifié',
        JSON.stringify(delivery),
      );
      const trial = ['before trial', 'receipt gone', 'selection gone', 'receipt moved'];
      const expectedPhase = trial.includes(change)
        ? "branche d'essai"
        : change === 'before retry'
          ? 'CI'
          : result === 'none'
            ? 'préalables'
            : 'publication';
      assert.equal(delivery.phase, expectedPhase);
      assert.deepEqual(effects, result === 'none' ? [] : result.split(' '));
      assert.equal(git.remotes.has(TRIAL), effects.includes('push'));
      assert.equal(git.remotes.has(WORK), effects[1] === 'push');
    }
    if (!app) assert.ok(!s.journal.calls.includes('identity'));
  },
);

/** Sets a key of the target description by its dotted path, or a cadence of the command by its name. */
function setting(world: DeliverWorld, key: string, value: unknown): void {
  const { target, config } = scene(world);
  if (Object.hasOwn(config, key)) {
    (config as unknown as Record<string, unknown>)[key] = value;
    return;
  }
  const keys = key.split('.');
  let at = target as unknown as Record<string, unknown>;
  for (const name of keys.slice(0, -1)) at = at[name] as Record<string, unknown>;
  assert.ok(Object.hasOwn(at, keys.at(-1) as string), `no setting ${key}`);
  at[keys.at(-1) as string] = value;
}

Given('the delivery setting {string} is {int}', function (key: string, value: number) {
  setting(this, key, value);
});

Given('the delivery target declares no CI', function () {
  scene(this).target.requires.ci = 'none';
});

Given('the delivery target declares no gate, and no append-only file', function () {
  const { target } = scene(this);
  target.requires.gate = 'none';
  target.appendOnly = [];
});

Given('the delivery target requires the step outcome {string}', function (outcome: string) {
  assert.ok(outcome === 'passed' || outcome === 'any', outcome);
  scene(this).target.requires.step.outcome = outcome;
});

Given('the record of the step names tickets {string}', function (ids: string) {
  const { repository, commit, parent } = scene(this);
  const tickets = ids.split(', ').map((id) => ({
    id,
    story_points: 1,
    depends_on: [],
    acceptance_ids: ['AC-1'],
  }));
  repository.files.set(`${commit} ${RECORD}`, Buffer.from(JSON.stringify({ ...recordFor(parent), tickets })));
});

Given('the record of the step has outcome {string}', function (outcome: string) {
  const { repository, commit, parent } = scene(this);
  repository.files.set(`${commit} ${RECORD}`, Buffer.from(JSON.stringify({ ...recordFor(parent), outcome })));
});

Given('the record of the step names no admission receipt', function () {
  const { repository, commit, parent } = scene(this);
  const record = recordFor(parent) as Record<string, unknown>;
  delete record['admission_sha256'];
  repository.files.set(`${commit} ${RECORD}`, Buffer.from(JSON.stringify(record)));
});

Given('the admission receipt is absent', function () {
  const s = scene(this);
  s.admissions = new InMemoryAdmissions(s.journal);
});

Given(
  'the admission receipt names commit {string} and tree {string}',
  function (commitLabel: string, tree: string) {
    const s = scene(this);
    s.admissions.add(DEFAULT_ADMISSION_DIGEST, {
      step: 'step',
      worktree: { commit: hex(commitLabel), tree },
      target: {
        path: '/host/target.json',
        sha256: DEFAULT_TARGET_SHA,
        repository: 'cdeust/architect-os',
        destination: 'main',
      },
    });
  },
);

Given(
  'the admission receipt names target repository {string} and destination {string}',
  function (repository: string, destination: string) {
    const s = scene(this);
    s.admissions.add(DEFAULT_ADMISSION_DIGEST, {
      step: 'step',
      worktree: { commit: s.parent, tree: DEFAULT_TREE },
      target: {
        path: '/host/target.json',
        sha256: DEFAULT_TARGET_SHA,
        repository,
        destination,
      },
    });
  },
);

Given('the applied target description has a different digest', function () {
  scene(this).targetSha256 = CHANGED_TARGET_SHA;
});

Given('the delivery commit has no parent', function () {
  const s = scene(this);
  const repo = new InMemoryRepository(s.journal, s.commit);
  repo.remotes.set('main', s.parent);
  repo.addresses = [...s.repository.addresses];
  for (const [k, v] of s.repository.files) repo.files.set(k, v);
  s.repository = repo;
});

Given('the delivery commit parent is {string}', function (otherParent: string) {
  const s = scene(this);
  const repo = new InMemoryRepository(s.journal, s.commit);
  repo.link(hex(otherParent), s.commit);
  repo.remotes.set('main', s.parent);
  repo.addresses = [...s.repository.addresses];
  for (const [k, v] of s.repository.files) repo.files.set(k, v);
  s.repository = repo;
});

Given('the delivery remote push addresses are {string}', function (addresses: string) {
  scene(this).repository.addresses = addresses === '' ? [] : addresses.split(', ');
});

Given('the forge reports canonical name {string}', function (name: string) {
  scene(this).forge.canonical = name;
});

Given('the delivery target requires the identity of the application {string}', function (app: string) {
  scene(this).target.requires.identity = { app };
});

Given('the forge of the delivery answers for the account {string}', function (account: string) {
  scene(this).forge.acting = account;
});

Given('the forge of the delivery does not say whom it answers for', function () {
  scene(this).forge.acting = undefined;
});

Given(
  'the account {string} opened a pull request from {string} to {string}',
  function (author: string, head: string, base: string) {
    scene(this).forge.openAs(author, head, base);
  },
);

Given('the forge does not know the repository', function () {
  scene(this).forge.canonical = undefined;
});

Given(
  'the admissions authority returns a receipt naming {string} for {string}',
  function (actualStep: string, requestedStep: string) {
    const s = scene(this);
    const wrongReceipt = {
      step: actualStep,
      worktree: { commit: s.parent, tree: DEFAULT_TREE },
      target: {
        path: '/host/target.json',
        sha256: DEFAULT_TARGET_SHA,
        repository: s.target.repository,
        destination: s.target.destination,
      },
    };
    s.admissions = {
      add: () => undefined,
      receipt: (step: string, digest: string) => {
        s.journal.record('admission', step, digest);
        return step === requestedStep && digest === DEFAULT_ADMISSION_DIGEST ? wrongReceipt : undefined;
      },
    } as unknown as InMemoryAdmissions;
  },
);

Then('the delivery entry records that requirements changed after admission', function () {
  const entry = result(this);
  assert.ok('target' in entry);
  assert.deepEqual(entry.target, {
    repository: 'cdeust/architect-os',
    destination: 'main',
    admittedSha256: DEFAULT_TARGET_SHA,
    appliedSha256: CHANGED_TARGET_SHA,
    requirementsChanged: true,
    identity: 'operator',
  });
});

Given('the delivery target requires the checks {string} of the step', function (names: string) {
  scene(this).target.requires.step.checks = names.split(', ');
});

Given('the record of the step holds the checks {string}', function (checks: string) {
  const { repository, commit, parent } = scene(this);
  // `name passed` or `name failed`; a record with a failed check is the record of a refused pass.
  const recorded = checks.split(', ').map((check) => {
    const [name, state] = check.split(' ');
    assert.ok(state === 'passed' || state === 'failed', check);
    return { name: name as string, passed: state === 'passed', stopped: false, durationSeconds: 1 };
  });
  const outcome = recorded.every((check) => check.passed) ? 'passed' : 'refused';
  repository.files.set(
    `${commit} ${RECORD}`,
    Buffer.from(JSON.stringify({ ...recordFor(parent), checks: recorded, outcome })),
  );
});

Given('the delivery tree holds a nested repository', function () {
  scene(this).repository.nested = true;
});

Given('the delivery tree is not clean', function () {
  scene(this).repository.clean = false;
});

Given('the delivery remote branch {string} is at {string}', function (branch: string, hash: string) {
  scene(this).repository.remotes.set(branch, hex(hash));
});

Given('the delivery remote branch {string} is absent', function (branch: string) {
  scene(this).repository.remotes.delete(branch);
});

Given(
  'the delivery remote branch {string} moves to {string} after the first fetch',
  function (branch: string, hash: string) {
    scene(this).repository.moved.set(branch, hex(hash));
  },
);

Given('the delivery remote branch {string} is deleted after the first fetch', function (branch: string) {
  scene(this).repository.deleted.add(branch);
});

Given(
  'the delivery history holds {string} as an ancestor of {string}',
  function (ancestor: string, descendant: string) {
    scene(this).repository.link(hex(ancestor), hex(descendant));
  },
);

Given('the receipt of the delivery gate names no destination', function () {
  const { gate } = scene(this);
  for (const verdict of [gate.held, gate.afterRun])
    if (verdict !== undefined) verdict.destination = undefined;
});

Given('the receipt of the delivery gate names the destination {string}', function (hash: string) {
  const { gate } = scene(this);
  for (const verdict of [gate.held, gate.afterRun])
    if (verdict !== undefined) verdict.destination = hex(hash);
});

Given('the delivery commit {string} records a link at {string}', function (hash: string, path: string) {
  scene(this).repository.others.add(`${hex(hash)} ${path}`);
});

Given(
  'the delivery file {string} holds {string} at {string}',
  function (path: string, text: string, hash: string) {
    // `{lf}` is a line break; `none`: the commit records no such file.
    const { files } = scene(this).repository;
    if (text === 'none') files.delete(`${hex(hash)} ${path}`);
    else files.set(`${hex(hash)} ${path}`, Buffer.from(text.replaceAll('{lf}', '\n')));
  },
);

Given('the delivery append-only files are {string}', function (paths: string) {
  scene(this).target.appendOnly = paths === '' ? [] : paths.split(', ');
});

Given('the delivery push to {string} is refused', function (branch: string) {
  scene(this).repository.refusing.add(branch);
});

Given('the delivery gate verdict already names {string}', function (hash: string) {
  scene(this).gate.held = { hash: hex(hash), destination: scene(this).parent };
});

Given(
  'the delivery gate exits {int} and then leaves the verdict {string}',
  function (code: number, verdict: string) {
    scene(this).gate.code = code;
    scene(this).gate.afterRun =
      verdict === 'none' ? undefined : { hash: hex(verdict), destination: scene(this).parent };
  },
);

Given('the delivery CI answers {string}', function (kinds: string) {
  const { forge, commit } = scene(this);
  forge.script(commit, TRIAL, kinds.split(', ').map(ciRun));
});

Given('the delivery commit records no record of the step', function () {
  const { repository, commit } = scene(this);
  repository.files.delete(`${commit} ${RECORD}`);
});

Given('the delivery commit records as the record of the step the text {string}', function (text: string) {
  const { repository, commit } = scene(this);
  // `{bytes}`: two bytes that are not UTF-8.
  repository.files.set(
    `${commit} ${RECORD}`,
    text === '{bytes}' ? Buffer.from([0xff, 0xfe]) : Buffer.from(text),
  );
});

Given(
  'the delivery commit records as the record of the step the record of the step {string}',
  function (step: string) {
    const { repository, commit, parent } = scene(this);
    repository.files.set(
      `${commit} ${RECORD}`,
      Buffer.from(`${JSON.stringify(recordFor(parent, step), null, 2)}\n`),
    );
  },
);

Given(
  'the delivery commit records as the record of the step one that its schema accepts but for a byte that is not UTF-8',
  function () {
    const { repository, commit } = scene(this);
    // A model name is any text to the schema: decoded without refusal, the byte would become U+FFFD and pass.
    const session = {
      role: 'review',
      name: 'correctness',
      model: 'MODEL-X',
      effort: 'high',
      completed: true,
      stopped: false,
      durationSeconds: 1,
      costUsd: 0,
      costByModel: {},
    };
    const text = JSON.stringify({ ...stepRecord(), sessions: [session] });
    assert.ok(
      parseStepRecord(Buffer.from(text)) !== undefined,
      'the record is valid before its byte is changed',
    );
    const bytes = Buffer.from(text);
    bytes[bytes.indexOf('MODEL-X') + 6] = 0xff;
    repository.files.set(`${commit} ${RECORD}`, bytes);
  },
);

Given('the forge of the delivery sequence refuses every new pull request', function () {
  scene(this).forge.refusing = 'refused';
});

Given('the forge of the delivery sequence answers that the destination holds the commit', function () {
  scene(this).forge.refusing = 'merged';
});

Given(
  'the forge of the delivery sequence shows the head of the work branch at another commit for {int} reads',
  function (reads: number) {
    scene(this).forge.staleReads = reads;
  },
);

Given('the delivery commit adds {int} paths with spaces', function (count: number) {
  const { repository, commit } = scene(this);
  // 24 spaces take 72 characters once encoded. The raw names alone would fit.
  for (let i = 0; i < count; i++)
    repository.files.set(`${commit} src/a${' '.repeat(24)}${i}`, Buffer.from(''));
});

Given('the record of the step has {int} checks', function (count: number) {
  const { repository, commit, parent } = scene(this);
  const checks = Array.from({ length: count }, (_, i) => ({
    // Names of 32 characters, the longest the schema takes: about 70 characters a row of the body.
    name: `check-${String(i).padStart(26, '0')}`,
    passed: true,
    stopped: false,
    durationSeconds: 1,
  }));
  repository.files.set(`${commit} ${RECORD}`, Buffer.from(JSON.stringify({ ...recordFor(parent), checks })));
});

Given(
  'a draft pull request from {string} to {string} is open on the forge of the delivery sequence',
  function (head: string, base: string) {
    scene(this).forge.openDraft(head, base);
  },
);

Given('the forge of the delivery sequence opens pull requests again', function () {
  scene(this).forge.refusing = undefined;
});

Given(
  'the delivery commit {string} follows {string}, records the record of the step, and is the one to deliver',
  function (commit: string, parent: string) {
    const { repository, forge, gate, admissions } = scene(this);
    repository.link(hex(parent), hex(commit));
    repository.files.set(
      `${hex(commit)} ${RECORD}`,
      Buffer.from(`${JSON.stringify(recordFor(hex(parent)), null, 2)}\n`),
    );
    admissions.add(DEFAULT_ADMISSION_DIGEST, {
      step: 'step',
      worktree: { commit: hex(parent), tree: DEFAULT_TREE },
      target: {
        path: '/host/target.json',
        sha256: DEFAULT_TARGET_SHA,
        repository: 'cdeust/architect-os',
        destination: 'main',
      },
    });
    repository.hash = hex(commit);
    forge.script(hex(commit), TRIAL, [ciRun('green')]);
    gate.afterRun = { hash: hex(commit), destination: scene(this).parent };
    scene(this).commit = hex(commit);
  },
);

Then('the delivery entry names the identity {string}', function (expected: string) {
  const entry = result(this);
  assert.ok('target' in entry);
  assert.deepEqual(entry.target.identity, JSON.parse(expected));
});

Then('the body of the delivery pull request holds {string}', function (expected: string) {
  const body = scene(this).forge.requests[0]?.body ?? '';
  assert.ok(body.includes(expected), body);
});

Then('the body of the delivery pull request does not hold {string}', function (unexpected: string) {
  const body = scene(this).forge.requests[0]?.body;
  assert.ok(body !== undefined && !body.includes(unexpected), body ?? 'no pull request was asked');
});

Then('the delivery forge holds only the draft pull request', function () {
  assert.deepEqual(scene(this).forge.pulls, [
    { number: 1, head: WORK, base: 'main', draft: true, author: 'cdeust' },
  ]);
});

Then('the delivery forge holds {int} pull request(s), none a draft', function (count: number) {
  const { pulls } = scene(this).forge;
  assert.equal(pulls.length, count);
  assert.ok(pulls.every((pull) => !pull.draft));
});

Then(
  'the delivery pull request was asked from {string} to {string} with the title {string} and the body of the record',
  function (head: string, base: string, title: string) {
    const { forge, commit } = scene(this);
    assert.ok(forge.requests.length > 0);
    for (const request of forge.requests) {
      assert.deepEqual(
        { head: request.head, base: request.base, hash: request.hash, title: request.title },
        { head, base, hash: commit, title },
      );
      assert.equal(
        request.body,
        pullRequestBody(recordFor(scene(this).parent), {
          repository: 'cdeust/architect-os',
          hash: commit,
          name: 'step',
          requires: scene(this).target.requires,
          appendOnly: scene(this).target.appendOnly,
          targetDigests: { admittedSha256: DEFAULT_TARGET_SHA, appliedSha256: scene(this).targetSha256 },
          checkCommands: undefined,
          stepFiles: [RECORD],
        }),
      );
    }
  },
);

When('I deliver {string} until {string}', async function (name: string, until: string) {
  const s = scene(this);
  // The gate of the scenario is the gate of whatever command the target declares.
  s.result = await deliver(
    { name, until: until as 'end' | 'ci', targetSha256: s.targetSha256 },
    s.target,
    s.config,
    {
      ...s,
      gate: () => s.gate,
    },
  );
});

/** The result as JSON: the maps of a result become objects, the keys left undefined are absent. */
const describe = (value: unknown): unknown =>
  JSON.parse(
    named(
      JSON.stringify(value, (_key, item: unknown) => (item instanceof Map ? Object.fromEntries(item) : item)),
    ),
  );

Then('the delivery result is:', function (expected: string) {
  assert.deepEqual(describe(result(this)), JSON.parse(expected));
});

Then('the delivery log holds exactly the result', function () {
  assert.equal(scene(this).log.entries.length, 1);
  assert.equal(scene(this).log.entries[0], result(this));
});

Then('the delivery log holds no entry', function () {
  assert.deepEqual(scene(this).log.entries, []);
});

const ACTS = ['fetch', 'push', 'gate', 'sleep', 'rerun', 'pullRequest', 'delete', 'log'];

const lines = (text: string): string[] => text.split('\n').filter((line) => line !== '');

Then('the delivery acts are:', function (expected: string) {
  const acts = scene(this)
    .journal.calls.filter((call) => ACTS.includes(call.split(' ')[0] as string))
    .map(named);
  assert.deepEqual(acts, lines(expected));
});

Then('the delivery phases reported are:', function (expected: string) {
  assert.deepEqual(scene(this).progress.phases, lines(expected));
});

Then('the delivery calls named {string} are:', function (names: string, expected: string) {
  const wanted = names.split(', ');
  const calls = scene(this)
    .journal.calls.filter((call) => wanted.includes(call.split(' ')[0] as string))
    .map(named);
  assert.deepEqual(calls, lines(expected));
});

Then('the delivery clock slept {int} seconds', function (seconds: number) {
  assert.equal(scene(this).clock.slept, seconds);
});

Then('the delivery stopped at the phase {string} because {string}', function (phase: string, reason: string) {
  const got = result(this);
  assert.equal(got.outcome, 'stopped');
  assert.equal(got.phase, phase);
  assert.equal(got.reason, reason);
});

Given('the delivery commit to deliver is {string}', function (hash: string) {
  scene(this).repository.hash = hex(hash);
});

Given('the delivery setting {string} is the text {string}', function (key: string, value: string) {
  setting(this, key, value);
});

Then('the entry of the delivery says it required the checks {string} of the step', function (names: string) {
  const entry = result(this);
  assert.ok('checks' in entry);
  assert.deepEqual(entry.checks, names.split(', '));
});

Then('the delivery outcome is {string}', function (outcome: string) {
  assert.equal(result(this).outcome, outcome);
});

Then('the delivery journal is empty', function () {
  assert.deepEqual(scene(this).journal.calls, []);
});

When('the delivery repository pushes {string} to {string}', function (hash: string, branch: string) {
  assert.equal(scene(this).repository.push(hex(hash), branch), 'pushed');
});

Given('the delivery CI follows {string} exactly across a rerun request', function (timeline: string) {
  const { forge, commit, journal } = scene(this);
  forge.script(commit, TRIAL, timeline.split(', ').map(ciRun));
  forge.rerunFailed = (id) => journal.record('rerun', id);
});

Then(
  'delivery is ready after {int} attempts and {int} polls, with one rerun',
  function (attempts: number, polls: number) {
    const delivered = result(this);
    assert.equal(delivered.outcome, 'ready');
    assert.deepEqual(delivered.ci, { run: 42, attempts, polls });
    assert.deepEqual(
      scene(this).journal.calls.filter((call) => call.startsWith('rerun ')),
      ['rerun 42'],
    );
  },
);

Given(
  'the commit holds a verified step.json with check command {string} for {string} and extra step files {string}',
  function (command: string, checkName: string, extraFiles: string) {
    const s = scene(this);
    const stepJson = JSON.stringify({ checks: [{ name: checkName, command: command.split(' ') }] });
    const stepJsonSha = createHash('sha256').update(stepJson).digest('hex');
    const updated = {
      ...recordFor(s.parent),
      inputs: { ...recordFor(s.parent).inputs, 'step.json': stepJsonSha },
    };
    s.repository.files.set(`${s.commit} ${RECORD}`, Buffer.from(JSON.stringify(updated)));
    s.repository.files.set(`${s.commit} steps/step/step.json`, Buffer.from(stepJson));
    for (const file of extraFiles.split(', ')) {
      s.repository.files.set(`${s.commit} ${file}`, Buffer.from('content\n'));
    }
  },
);

Then('the listed pass paths decode exactly to:', function (expected: string) {
  const body = scene(this).forge.requests[0]?.body;
  assert.ok(body);
  const list = body.split('### Files changed by this pass outside `steps/step/`\n\n')[1]?.split('\n\n')[0];
  assert.ok(list);
  const names = list.split('\n').map((line) => {
    assert.match(line, /^- `[^`]+`$/);
    return decodeURIComponent(line.slice(3, -1));
  });
  assert.deepEqual(names, expected.split('\n'));
});

Then('the delivery pull request body holds:', function (expected: string) {
  const { forge } = scene(this);
  assert.ok(forge.requests.length > 0);
  const body = forge.requests[0]!.body;
  assert.ok(body.includes(expected), body);
});

// A durable intent before each effect (intents.feature; docs/design/journal/214.md)

Given('the delivery log cannot record an intent', function () {
  scene(this).log.unwritable = true;
});

Given(
  'the {word} of the delivery remote branch {string} is interrupted {word} it changes the remote',
  function (act: string, branch: string, when: string) {
    assert.ok(act === 'push' || act === 'deletion');
    assert.ok(when === 'before' || when === 'after');
    scene(this).repository.interrupting = { act: act === 'push' ? 'push' : 'delete', branch, when };
  },
);

Given(
  'the request for the delivery pull request is interrupted {word} the forge opens it',
  function (when: string) {
    assert.ok(when === 'before' || when === 'after');
    scene(this).forge.interrupting = when;
  },
);

Given(
  'an interrupted delivery of the step {string}, at the commit {string}, left the intent to {word} the branch {string}',
  function (step: string, commit: string, act: string, branch: string) {
    assert.ok(act === 'push' || act === 'delete');
    scene(this).log.intend({
      step,
      hash: hex(commit),
      admission: 'e'.repeat(64),
      target: 'f'.repeat(64),
      effect: { kind: act, branch },
    });
  },
);

When(
  'I deliver {string} until {string}, and the run ends on the error {string}',
  async function (name: string, until: string, message: string) {
    const s = scene(this);
    await assert.rejects(
      deliver({ name, until: until as 'end' | 'ci', targetSha256: s.targetSha256 }, s.target, s.config, {
        ...s,
        gate: () => s.gate,
      }),
      { message },
    );
  },
);

Then(
  'the delivery log holds {int} open intent(s) for the step {string}',
  function (count: number, step: string) {
    assert.equal(scene(this).log.interrupted(step).length, count);
  },
);

Then('the delivery log holds {int} entry/entries', function (count: number) {
  assert.equal(scene(this).log.entries.length, count);
});

Then(
  'the delivery entry says it resumed {int} intent(s) and superseded {int}',
  function (resumed: number, superseded: number) {
    const entry = result(this);
    assert.ok('hash' in entry);
    assert.deepEqual(
      { resumed: entry.resumed, superseded: entry.superseded },
      { resumed: resumed === 0 ? undefined : resumed, superseded: superseded === 0 ? undefined : superseded },
    );
  },
);

Then(
  'every intent the delivery recorded is bound to the step {string}, the commit {string}, the admission receipt of its record and the target applied',
  function (step: string, commit: string) {
    const { intents } = scene(this).log;
    assert.ok(intents.length > 0);
    for (const { effect: _effect, ...binding } of intents) {
      assert.deepEqual(binding, {
        step,
        hash: hex(commit),
        admission: DEFAULT_ADMISSION_DIGEST,
        target: scene(this).targetSha256,
      });
    }
  },
);

Then(
  'the intent of the pull request names the head {string}, the base {string} and the SHA-256 of the body it was asked with',
  function (head: string, base: string) {
    const s = scene(this);
    const effects = s.log.intents.map(({ effect }) => effect).filter(({ kind }) => kind === 'pull request');
    const body = createHash('sha256')
      .update(s.forge.requests[0]?.body ?? '')
      .digest('hex');
    assert.deepEqual(effects, [{ kind: 'pull request', head, base, body }]);
  },
);

Then(
  'the interrupted delivery left the remote branch {string} at {string}',
  function (branch: string, hash: string) {
    const at = scene(this).repository.remotes.get(branch);
    assert.equal(at, hash === 'nowhere' ? undefined : hex(hash));
  },
);

Then('the delivery remote holds the branch {string} at {string}', function (branch: string, hash: string) {
  assert.equal(scene(this).repository.remotes.get(branch), hex(hash));
});

Then('the delivery remote holds no branch {string}', function (branch: string) {
  assert.equal(scene(this).repository.remotes.has(branch), false);
});

// The table of what an interrupted delivery left (domain/intents.ts), over intents and a remote the scenario writes.

interface Table {
  open: DeliveryIntent[];
  remote: Map<string, string>;
  extended: Set<string>;
  /** The target the intents were made under, and the one the delivery applies. */
  target: { intents: string; applied: string };
}

const table = (world: DeliverWorld): Table =>
  (world.state['intentTable'] ??= {
    open: [],
    remote: new Map(),
    extended: new Set(),
    target: { intents: 't', applied: 't' },
  }) as Table;

Given(
  'the open intents were made under the target {string}, and the delivery applies the target {string}',
  function (intents: string, applied: string) {
    table(this).target = { intents, applied };
  },
);

Given(
  'an open intent to {} of the commit {string} under the receipt {string}',
  function (effect: string, hash: string, admission: string) {
    const [kind, branch] = effect.split(' of ') as [string, string];
    const effects: Record<string, DeliveryIntent['effect']> = {
      push: { kind: 'push', branch },
      delete: { kind: 'delete', branch },
      'open a pull request': { kind: 'pull request', head: branch, base: 'main', body: 'b' },
    };
    const found = effects[kind];
    assert.ok(found, `no effect named "${kind}"`);
    table(this).open.push({
      step: 'step',
      hash,
      admission,
      target: table(this).target.intents,
      effect: found,
    });
  },
);

Given(
  'the remote of the intents has the branch {string} at {string}',
  function (branch: string, hash: string) {
    table(this).remote.set(branch, hash);
  },
);

Given('the commit delivered extends the commit {string}', function (hash: string) {
  table(this).extended.add(hash);
});

Then(
  'a delivery of the commit {string} under the receipt {string} is {}',
  function (hash: string, admission: string, expected: string) {
    const { open, remote, extended, target } = table(this);
    const found = resumption(
      open,
      { hash, admission, target: target.applied },
      (branch) => remote.get(branch),
      (ancestor) => ancestor === hash || extended.has(ancestor),
    );
    const refusals = { branch: 'refused', target: 'refused for its target' };
    const said =
      found.refused === false
        ? `resumed ${found.resumed}, superseded ${found.superseded}`
        : refusals[found.refused];
    assert.equal(said, expected);
  },
);
