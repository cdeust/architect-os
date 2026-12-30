import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Delivery } from '../../src/application/deliver.js';
import {
  deliverFromFork,
  type ForkOptions,
  type ForkTarget,
} from '../../src/application/deliver-from-fork.js';
import type { DeliveryEntry } from '../../src/domain/ports.js';
import { InMemoryAdmissions } from '../../src/infrastructure/in-memory-admissions.js';
import { InMemoryAssembly } from '../../src/infrastructure/in-memory-assembly.js';
import { InMemoryClock } from '../../src/infrastructure/in-memory-clock.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryLog } from '../../src/infrastructure/in-memory-log.js';
import { InMemoryOperator } from '../../src/infrastructure/in-memory-operator.js';
import { InMemoryProgress } from '../../src/infrastructure/in-memory-progress.js';
import { InMemoryReplay } from '../../src/infrastructure/in-memory-replay.js';
import { InMemoryRepository } from '../../src/infrastructure/in-memory-repository.js';
import { parseStepRecord } from '../../src/infrastructure/step-record.js';
import { DEFAULT_ADMISSION_DIGEST, STEP_REPORT, STEP_REPORT_PATH, stepRecord } from './record-fixture.js';
import { Given, Then, When, type DeliverWorld } from './support.js';

const MAINTAINER = 'maintainer/project';
const FORK = 'operator/project';
const TREE = 'd'.repeat(40);
const TARGET_SHA = '7'.repeat(64);
export const WORK = 'deliver/step';
const TEXT = { title: 'Fix the parser', body: 'It lost @the last #1 line.\n\nfixes #12\n' };

/** The commits of the scenario by name. */
const COMMITS: Readonly<Record<string, string>> = {
  base: 'a'.repeat(40),
  ledger: 'b'.repeat(40),
  first: 'c'.repeat(40),
  reviewed: 'e'.repeat(40),
  other: 'f'.repeat(40),
};
export const at = (name: string): string => COMMITS[name]!;

interface Scene {
  target: ForkTarget;
  targetSha256: string;
  journal: Journal;
  repository: InMemoryRepository;
  head: InMemoryRepository;
  forge: InMemoryForge;
  assembly: InMemoryAssembly;
  replay: InMemoryReplay;
  operator: InMemoryOperator;
  admissions: InMemoryAdmissions;
  clock: InMemoryClock;
  log: InMemoryLog;
  progress: InMemoryProgress;
  origin: string | undefined;
  result?: Delivery;
}

export const scene = (world: DeliverWorld): Scene => world.state['fork'] as Scene;

/** What each commit of the scenario holds, besides what the one before it does. */
function record(
  repository: InMemoryRepository,
  name: string,
  parent: string | undefined,
  files: string[],
): void {
  if (parent !== undefined) {
    repository.link(at(parent), at(name));
    for (const [key, bytes] of [...repository.files])
      if (key.startsWith(`${at(parent)} `)) repository.files.set(key.replace(at(parent), at(name)), bytes);
  }
  for (const path of files) repository.files.set(`${at(name)} ${path}`, Buffer.from(`${name} ${path}`));
}

/** The record and the report of the reviewed pass, which started from `parent`, and the receipt that admitted it. */
function review(s: Pick<Scene, 'repository' | 'admissions'>, parent: string): void {
  const text = { ...stepRecord(), tree: { commit: at(parent), tree: TREE, clean: true } };
  s.repository.files.set(`${at('reviewed')} steps/step/record.json`, Buffer.from(JSON.stringify(text)));
  s.repository.files.set(`${at('reviewed')} ${STEP_REPORT_PATH}`, Buffer.from(STEP_REPORT));
  s.admissions.add(DEFAULT_ADMISSION_DIGEST, {
    step: 'step',
    worktree: { commit: at(parent), tree: TREE },
    target: { path: '/host/target.json', sha256: TARGET_SHA, repository: MAINTAINER, destination: 'main' },
  });
}

Given(
  'a step reviewed on a clone of a repository the operator does not own, whose pull request comes from a fork',
  function () {
    const journal = new Journal();
    const repository = new InMemoryRepository(journal, at('reviewed'));
    record(repository, 'base', undefined, ['README.md', 'src/fix.ts']);
    record(repository, 'ledger', 'base', ['reflection/errors.json']);
    record(repository, 'reviewed', 'ledger', ['src/fix.ts', 'test/fix.test.ts']);
    repository.remotes.set('main', at('base'));
    repository.reading = [`https://github.com/${MAINTAINER}.git`];
    const head = new InMemoryRepository(journal, at('reviewed'));
    head.addresses = [`https://github.com/${FORK}.git`];
    const forge = new InMemoryForge(journal, MAINTAINER, head.remotes);
    forge.acting = 'operator';
    forge.facts = { name: FORK, forkOf: [MAINTAINER], push: true };
    const admissions = new InMemoryAdmissions(journal);
    review({ repository, admissions }, 'ledger');
    this.state['fork'] = {
      target: {
        description: 'scenario',
        repository: MAINTAINER,
        remote: 'origin',
        destination: 'main',
        workPrefix: 'deliver/',
        pullRequestTitle: 'Step ${name}',
        trialPrefix: 'trial/',
        requires: {
          step: { outcome: 'passed', checks: ['types-deliver'] },
          gate: 'none',
          ci: 'none',
          identity: 'operator',
        },
        appendOnly: [],
        skills: 'none',
        publication: {
          repository: FORK,
          remote: 'fork',
          author: { name: 'Ada Lovelace', email: 'ada@example.invalid' },
          content: 'change',
          checks: [{ name: 'test', command: ['npm', 'test'], limitSeconds: 60 }],
        },
      },
      targetSha256: TARGET_SHA,
      journal,
      repository,
      head,
      forge,
      assembly: new InMemoryAssembly(journal, repository),
      replay: new InMemoryReplay(journal),
      operator: new InMemoryOperator(journal),
      admissions,
      clock: new InMemoryClock(journal),
      log: new InMemoryLog(journal),
      progress: new InMemoryProgress(),
      origin: at('ledger'),
    } satisfies Scene;
  },
);

async function run(world: DeliverWorld, own: Partial<ForkOptions> = {}): Promise<void> {
  const s = scene(world);
  s.result = await deliverFromFork(
    { name: 'step', until: 'end', targetSha256: s.targetSha256, text: TEXT, ...own },
    s.target,
    { pollSeconds: 30 },
    { ...s, parseRecord: parseStepRecord, origin: () => s.origin },
  );
}

When('the step is delivered from the fork', async function () {
  await run(this);
});

When('the step is delivered from the fork until its checks', async function () {
  await run(this, { until: 'ci' });
});

When('the step is delivered from the fork as a draft', async function () {
  await run(this, { draft: true });
});

When('the step is delivered from the fork under another target description', async function () {
  await run(this, { targetSha256: '8'.repeat(64) });
});

When('the step is delivered from the fork under another prefix and another title', async function () {
  scene(this).target.workPrefix = 'step/';
  await run(this, { text: { ...TEXT, title: 'Another title' } });
});

When('the step is delivered from the fork, and the port throws', async function () {
  await assert.rejects(run(this), { message: 'interrupted' });
});

/** The commits the assembly wrote, in order. */
export const written = (s: Scene): string[] => [...s.assembly.requests.keys()];
export const entryOf = (world: DeliverWorld): DeliveryEntry => {
  const result = scene(world).result!;
  assert.ok('target' in result, JSON.stringify(result));
  return result;
};

/** The hashes by the names of the scenario. */
function named(s: Scene, text: string): string {
  const names = [...Object.entries(COMMITS), ...written(s).map((hash) => ['published', hash] as const)];
  return names.reduce((shown, [name, hash]) => shown.replaceAll(hash, name), text);
}

Then('the delivery from the fork ends {string}', function (outcome: string) {
  const entry = entryOf(this);
  assert.equal(entry.outcome, outcome, String(entry.reason));
  assert.deepEqual(scene(this).log.entries.at(-1), entry);
});

Then('the acts of the delivery from the fork are:', function (expected: string) {
  const s = scene(this);
  const acts = ['commit', 'rehearsePush', 'replay', 'confirms', 'push', 'pullRequest', 'delete'];
  const shown = s.journal.calls
    .filter((call) => acts.includes(call.split(' ')[0]!))
    .map((call) => named(s, call));
  assert.deepEqual(shown, expected.split('\n'));
});

const list = (text: string): string[] => text.split(', ');
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

Then('the phases of the delivery from the fork are {string}', function (phases: string) {
  assert.deepEqual(scene(this).progress.phases, list(phases));
});

Then(
  'the log holds, before each act, the intent to push {string} and the one to ask for its pull request',
  function (branch: string) {
    const s = scene(this);
    const binding = {
      step: 'step',
      hash: written(s).at(-1),
      admission: DEFAULT_ADMISSION_DIGEST,
      target: TARGET_SHA,
    };
    assert.deepEqual(s.log.intents, [
      { ...binding, effect: { kind: 'push', branch } },
      { ...binding, effect: { kind: 'pull request', head: branch, base: 'main', body: sha256(TEXT.body) } },
    ]);
    const acts = s.journal.calls.map((call) => call.split(' ')[0]!);
    assert.deepEqual(
      acts.filter((act) => ['intend', 'push', 'pullRequest'].includes(act)),
      ['intend', 'push', 'intend', 'pullRequest'],
    );
  },
);

Then('the published commit follows {string} and holds {string}', function (parent: string, files: string) {
  const s = scene(this);
  const commit = written(s).at(-1)!;
  assert.deepEqual(s.repository.parents(commit), [at(parent)]);
  const held = [...s.repository.files.keys()].filter((key) => key.startsWith(`${commit} `));
  assert.deepEqual(held.map((key) => key.slice(41)).sort(), list(files));
  // Each file is the reviewed one, byte for byte.
  for (const path of list(files))
    assert.deepEqual(
      s.repository.files.get(`${commit} ${path}`),
      s.repository.files.get(`${at('reviewed')} ${path}`),
    );
});

Then(
  'the published commit is written by {string} at {string}, dated as {string}, with the message {string}',
  function (name: string, email: string, dated: string, message: string) {
    const request = [...scene(this).assembly.requests.values()].at(-1)!;
    assert.deepEqual(
      { author: request.author, datedAs: request.datedAs, message: request.message },
      { author: { name, email }, datedAs: at(dated), message },
    );
  },
);

Then('the pull request asks for the text of the operator, byte for byte', function () {
  const s = scene(this);
  assert.deepEqual(s.forge.requests, [
    { head: WORK, base: 'main', hash: written(s).at(-1), title: TEXT.title, body: TEXT.body },
  ]);
});

Then(
  'the operator was shown the text, both repositories, the branch, the commits, the author and the files {string}',
  function (files: string) {
    const s = scene(this);
    assert.equal(
      named(s, s.operator.pages.join('\n----\n')),
      [
        `Pull request to ${MAINTAINER}, branch main`,
        `From ${FORK}, new branch ${WORK}`,
        'Published commit: published',
        '  follows base, of the maintainer',
        '  holds the change reviewed at reviewed, without steps/ nor reflection/',
        '  written by Ada Lovelace <ada@example.invalid>',
        'Files changed:',
        ...list(files).map((file) => `  ${file}`),
        'Checks replayed on the published commit:',
        '  test: passed in 1 s',
        '',
        `Title: ${TEXT.title}`,
        'Body:',
        TEXT.body,
        '',
      ].join('\n'),
    );
  },
);

Then(
  'the log links the published commit to the reviewed one, to the report of the step and to the checks {string}',
  function (checks: string) {
    const s = scene(this);
    const commit = written(s).at(-1)!;
    const { publication, ...entry } = s.log.entries.at(-1)!;
    assert.deepEqual(publication, {
      repository: FORK,
      branch: WORK,
      commit,
      base: at('base'),
      origin: at('ledger'),
      files: ['src/fix.ts', 'test/fix.test.ts'],
      checks: list(checks).map((name) => ({ name, passed: true, stopped: false, durationSeconds: 1 })),
      text: sha256(`${TEXT.title}\n\n${TEXT.body}`),
      report: STEP_REPORT,
    });
    assert.deepEqual(entry, {
      outcome: 'delivered',
      hash: at('reviewed'),
      step: 'step',
      target: {
        repository: MAINTAINER,
        destination: 'main',
        admittedSha256: TARGET_SHA,
        appliedSha256: TARGET_SHA,
        requirementsChanged: false,
        identity: 'operator',
      },
      checks: ['test'],
      ci: 'none declared',
      gate: 'none declared',
      published: [WORK],
      pullRequest: {
        number: 1,
        url: `https://github.com/${MAINTAINER}/pull/1`,
        created: true,
        body: sha256(TEXT.body),
      },
    });
  },
);

Given('the step started from {string}', function (name: string) {
  const s = scene(this);
  s.origin = at(name);
  // The pass itself wrote the ledger: its commit follows the maintainer's.
  const { files } = s.repository;
  const reviewed = new InMemoryRepository(s.journal, at('reviewed'));
  for (const [key, bytes] of files) reviewed.files.set(key, bytes);
  reviewed.link(at(name), at('reviewed'));
  reviewed.remotes.set('main', at('base'));
  reviewed.reading = s.repository.reading;
  s.repository = reviewed;
  s.assembly = new InMemoryAssembly(s.journal, reviewed);
  review(s, name);
});

Given('a pass refused before the reviewed one, which changed {string}', function (path: string) {
  const s = scene(this);
  const fresh = new InMemoryRepository(s.journal, at('reviewed'));
  record(fresh, 'base', undefined, ['README.md', 'src/fix.ts']);
  record(fresh, 'ledger', 'base', ['reflection/errors.json']);
  record(fresh, 'first', 'ledger', [path, 'steps/first/record.json']);
  record(fresh, 'reviewed', 'first', ['src/fix.ts', 'test/fix.test.ts']);
  fresh.remotes.set('main', at('base'));
  fresh.reading = s.repository.reading;
  s.repository = fresh;
  s.assembly = new InMemoryAssembly(s.journal, fresh);
  review(s, 'first');
});

Then('both runs wrote one published commit', function () {
  const s = scene(this);
  assert.equal(written(s).length, 1);
  assert.equal(s.journal.calls.filter((call) => call.startsWith('commit ')).length, 2);
});

Then('the pull request asked for is a draft, and the operator was told so', function () {
  const { forge, operator } = scene(this);
  assert.equal(forge.requests[0]!.draft, true);
  assert.ok(operator.pages[0]!.startsWith(`Pull request to ${MAINTAINER}, branch main, as a draft\n`));
});

Then('the fork has no branch and the destination has no pull request', function () {
  const { head, forge, repository } = scene(this);
  assert.deepEqual(
    [...head.remotes.keys()].filter((branch) => head.remotes.get(branch) !== at('other')),
    [],
  );
  assert.deepEqual(forge.requests, []);
  assert.deepEqual(
    [...repository.remotes.keys()].filter((branch) => branch !== 'main'),
    [],
  );
});

Given('the destination remote is silent once, and the fork remote twice', function () {
  const { repository, head } = scene(this);
  repository.silent.add(1);
  head.silent.add(1).add(2);
});

Then('the delivery from the fork waited {int} times', function (times: number) {
  assert.equal(scene(this).clock.slept, times * 30);
});

Then('the delivery from the fork is refused as {string}', function (reason: string) {
  assert.deepEqual(scene(this).result, { outcome: 'stopped', phase: 'préalables', reason });
});

Then('nothing of the delivery from the fork is logged', function () {
  assert.deepEqual(scene(this).log.entries, []);
});

Then('the delivery from the fork stops at {string} as {string}', function (phase: string, reason: string) {
  const { outcome, ...entry } = entryOf(this);
  assert.deepEqual(
    { outcome, phase: entry.phase, reason: entry.reason },
    { outcome: 'stopped', phase, reason },
  );
  assert.deepEqual(scene(this).log.entries.at(-1), entryOf(this));
});
