// Check the public Step orchestration with a refused commit and a separate, scripted Docker Build.
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexModels } from '@architect-os/contracts';
import { measureSession } from '../../src/measure.js';
import { sha256 } from '../../src/step-record.js';
import { retainedBuildProof } from '../../src/step-tool.js';
import type { ChangedFile } from '../../src/tree-fingerprint.js';
import { Given, PKG, Then, When, type SandboxWorld, stored } from './helpers.js';
import { checkoutPass } from './step-tool.js';
import { create as boundRun } from './bound-run.js';

Then('the checkout delivery rejects malformed names even for a complete proof', function () {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'checkout-proof-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const { env } = boundRun(root, 'rProof1');
  const proof = { commit: 'a'.repeat(40), record_sha256: 'b'.repeat(64) };
  const read = (run: string, step = 'checkout', content = JSON.stringify(proof)) => {
    const folder = join(root, 'state', 'steps', run, step);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(join(folder, 'pass.commit.json'), content, { mode: 0o600 });
    return retainedBuildProof(env, step, run);
  };
  assert.equal(retainedBuildProof(env, 'checkout', 'missing'), undefined);
  assert.equal(read('invalid', 'checkout', '{}'), undefined);
  assert.deepEqual(read('r'), proof);
  assert.deepEqual(read('R_9-'.repeat(16)), proof);
  for (const run of ['!run', 'run!', 'r'.repeat(65)]) assert.equal(read(run), undefined);
  assert.equal(read('r', 'not_a_step'), undefined);
});

const [author, reviewer] = codexModels;
const feature = 'features/repository/launcher-checkout.feature';
const journal = 'docs/design/journal/524.md';
const files = [feature, journal];
const brief =
  '# Approved plan inputs\n\nUse the following record as planning data.\n\n' +
  '```json\n' +
  JSON.stringify({ files }) +
  '\n```\n';
const build = { provider: 'openai', model: author, effort: 'high', limitSeconds: 90 };
const check = (name: string) => ({
  name,
  command: ['node', '${launcher}/change-check.mjs', name],
  limitSeconds: 60,
});
const checks = [check('compile'), check('scenarios')];
const added = (path: string): ChangedFile => ({ status: 'A', path });

type Fixture = ReturnType<typeof checkoutPass>;
interface Observations {
  fixture: Fixture;
  before: string;
  builds: string[];
  reviews: string[];
}
const seen = (world: SandboxWorld) => stored<Observations>(world, 'checkoutPass');
const retain = (world: SandboxWorld, fixture: Fixture): Observations => {
  const view: Observations = {
    fixture,
    before: fixture.state.repository.snapshot().tree,
    builds: [],
    reviews: [],
  };
  world.state['checkoutPass'] = view;
  return view;
};

const claude = { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 };

When('the Claude Build adapter includes an unrelated Docker label', async function () {
  const { state, run } = checkoutPass(this, 'checkout');
  writeFileSync(join(state.folder, 'step.json'), JSON.stringify({ build: claude, reviews: [] }));
  writeFileSync(join(state.folder, 'brief.md'), brief);
  state.fixtureBuilder = {
    build: async () => ({
      provider: 'anthropic',
      backend: 'docker',
      exitCode: 0,
      stopped: false,
      measure: measureSession(readFileSync(join(PKG, 'fixtures/session.jsonl'), 'utf8')),
    }),
  };
  await run();
});

When('the checkout host runs a Claude Build that writes the journal', async function () {
  const { state, run } = checkoutPass(this, 'checkout');
  writeFileSync(join(state.folder, 'step.json'), JSON.stringify({ build: claude, checks, reviews: [] }));
  writeFileSync(join(state.folder, 'brief.md'), brief);
  state.fixtureDocker = () => 'cdeust/architect-os';
  state.behaviours['code.json'] = { fixture: 'session.jsonl' };
  state.onBuild.push(() => {
    state.change.files = [added(journal)];
    state.repository.files.set(journal, 'Claude verification');
  });
  await run();
});

Then(
  'the Claude session kept the approved brief without Docker instructions or a Docker receipt',
  function () {
    const state = stored<Fixture['state']>(this, 'step');
    assert.equal(state.calls.length, 1);
    assert.equal(state.calls[0]!.brief, brief);
    assert.equal(existsSync(join(state.outputs.retained, 'pass.commit.json')), false);
    assert.equal(JSON.parse(state.published.get('checkout')!['record.json']!).outcome, 'passed');
  },
);

Then(
  'the host uses the same scenario rules for the Build instructions and the completed change',
  async function () {
    const { state, builder, run } = checkoutPass(this, 'checkout');
    const trigger = 'features/steps/other.ts';
    const suites = ['features/other.feature'];
    writeFileSync(join(state.folder, 'step.json'), JSON.stringify({ build, checks, reviews: [] }));
    writeFileSync(join(state.folder, 'brief.md'), brief.replace(feature, trigger));
    state.replaced.set(
      'scenario-suites.json',
      JSON.stringify({ repository: 'another/project', rules: [{ triggers: [trigger], suites }] }),
    );
    state.fixtureDocker = () => 'another/project';
    state.fixtureBuilder = {
      build: async (request) => {
        assert.match(request.brief, /Do not create or edit any journal file/);
        state.replaced.set('scenario-suites.json', '[]');
        state.change.files = [added(trigger)];
        state.repository.files.set(trigger, 'changed');
        return builder.build(request);
      },
    };
    state.checks.behaviours.set(3, { exitCode: 1 });
    await run();
    assert.equal(state.code, 1, state.stderr);
    const [ordinary, scenarios, selected] = state.change.given;
    assert.ok(ordinary);
    assert.deepEqual(scenarios, ordinary);
    assert.deepEqual(selected, { ...ordinary, selectedFeatures: suites });
    const record = JSON.parse(state.published.get('checkout')!['record.json']!);
    assert.equal(record.outcome, 'refused');
  },
);

Then('the checkout host stops before Build when the supplemental suites are invalid', async function () {
  const { state, run } = checkoutPass(this, 'checkout');
  writeFileSync(join(state.folder, 'step.json'), JSON.stringify({ build, checks, reviews: [] }));
  writeFileSync(join(state.folder, 'brief.md'), brief);
  state.replaced.set('scenario-suites.json', '[]');
  state.fixtureDocker = () => 'cdeust/architect-os';
  state.fixtureBuilder = { build: async () => assert.fail('invalid rules reached Build') };
  await run();
  assert.equal(state.code, 2);
  assert.equal(state.stderr, 'architect-os step: STEP_SCENARIO_SUITES_INVALID\n');
  assert.deepEqual(state.checkCalls, []);
  assert.equal(state.published.size, 0);
});

async function firstPass(world: SandboxWorld, earlyJournal: boolean) {
  const fixture = checkoutPass(world, 'checkout');
  const { state, builder, run } = fixture;
  const { builds } = retain(world, fixture);
  writeFileSync(join(state.folder, 'step.json'), JSON.stringify({ build, checks, reviews: [] }));
  writeFileSync(join(state.folder, 'brief.md'), brief);
  state.fixtureDocker = () => 'cdeust/architect-os';
  state.fixtureBuilder = {
    build: async (request) => {
      builds.push(request.brief);
      assert.equal(state.checkCalls.length, 0);
      state.change.files = [added(feature)];
      state.repository.files.set(feature, 'Feature: checkout');
      if (earlyJournal) {
        state.change.files.push(added(journal));
        state.repository.files.set(journal, 'premature');
      }
      return builder.build(request);
    },
  };
  state.checks.behaviours.set(3, { exitCode: 1 });
  await run();
  assert.equal(builds.length, 1, state.stderr);
  assert.match(builds[0]!, /## Host instructions for this Build pass\nGate rule 8 seals a journal entry/);
  assert.match(builds[0]!, /\nImplement the regression now\. Do not create or edit any journal file/);
  assert.doesNotMatch(builds[0]!, /Host verification before/);
  if (earlyJournal) {
    assert.equal(state.checkCalls.length, 0);
    return;
  }
  assert.equal(state.code, 1, state.stderr);
  assert.deepEqual(
    state.checkCalls.map((c) => c.command[2]),
    ['compile', 'scenarios', 'scenarios'],
  );
  assert.equal(state.change.reads.length, 1);
  assert.equal(JSON.parse(state.published.get('checkout')!['record.json']!).outcome, 'refused');
}

When('the checkout host runs a first Build that writes the journal', async function () {
  await firstPass(this, true);
});

Given('a refused checkout pass with the regression but no journal', async function () {
  await firstPass(this, false);
});

When('the checkout host runs a correction with {string}', async function (kind: string) {
  const previous = seen(this).fixture.state;
  const published = previous.published.get('checkout')!;
  const fixture = checkoutPass(this, 'correction');
  const { state, builder, run } = fixture;
  state.repository = previous.repository;
  state.fingerprint = state.repository.snapshot();
  const parent = state.fingerprint.commit;
  const { builds, reviews, before } = retain(this, fixture);
  const cumulative = [added(feature)];
  for (const [file, text] of Object.entries(published)) {
    const path = 'steps/checkout/' + file;
    state.committed.set(path, text);
    cumulative.push(added(path));
  }
  const pass = { number: 2, after: 'checkout', record_sha256: sha256(published['record.json']!) };
  const panel: object[] = [
    { name: 'acceptance', provider: 'openai', model: reviewer, effort: 'high', limitSeconds: 60 },
  ];
  if (kind === 'a mixed panel')
    panel.push({ name: 'correctness', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 60 });
  const commands = kind === 'no scenarios check' ? checks.slice(0, 1) : checks;
  writeFileSync(
    join(state.folder, 'step.json'),
    JSON.stringify({ build, checks: commands, reviews: panel, pass }),
  );
  writeFileSync(join(state.folder, 'brief.md'), brief);
  if (kind !== 'no admitted Docker target')
    state.fixtureDocker = () => (kind === 'another target' ? 'other/architect-os' : 'cdeust/architect-os');
  const deferred = kind === 'a failing check before the Build';
  const current: ChangedFile[] = [];
  state.fixtureChange = (start) => {
    const tree = state.repository.snapshot().tree;
    const drift =
      start === parent
        ? kind === 'conflicting trees after the Build'
        : !builds.length && kind === 'a different starting tree';
    return {
      start,
      tree: drift ? '9'.repeat(40) : tree,
      files: [...(start === parent ? current : cumulative)],
    };
  };
  if (kind === 'a change during verification')
    state.change.onCheck = () => state.repository.files.set(feature, 'Feature: changed');
  if (!['another target', 'no scenarios check', 'no admitted Docker target'].includes(kind)) {
    state.checks.behaviours.set(1, {
      output: 'Selected on ' + before + '\nVerified prior to Build',
      exitCode: deferred || kind === 'a premature journal after a bad check' ? 1 : 0,
    });
  }
  state.fixtureBuilder = {
    build: async (request) => {
      builds.push(request.brief);
      if (!deferred) {
        current.push({ path: journal, status: kind === 'an edit to a sealed entry' ? 'M' : 'A' });
        cumulative.push(added(journal));
        state.repository.files.set(journal, 'Host evidence');
      }
      if (deferred || kind === 'a journal and a test change') {
        current.push({ path: feature, status: 'M' });
        state.repository.files.set(feature, 'Feature: corrected');
      }
      return builder.build(request);
    },
  };
  state.behaviours['review.json'] = { fixture: 'review-accept-proposal.jsonl' };
  state.fixtureReviewReady = async () => true;
  state.fixtureReviewer = async (request) => {
    assert.deepEqual(request.reviewChange, {
      start: JSON.parse(published['record.json']!).tree.commit,
      tree: state.repository.snapshot().tree,
      files: cumulative,
    });
    reviews.push(request.brief);
    request.onOutput(Buffer.from('review'));
    return {
      provider: 'openai',
      backend: 'docker',
      sessionId: 'independent-review',
      exitCode: 0,
      stopped: false,
      measure: measureSession(readFileSync(join(PKG, 'fixtures/review-accept-proposal.jsonl'), 'utf8')),
      client: { version: 'codex-cli fixture', sha256: 'd'.repeat(64) },
      receipts: [{ model: reviewer, request: 1, terminal: 'completed', inputTokens: 2, outputTokens: 3 }],
    };
  };
  await run();
});

Then(
  'the checkout host kept {string} and sent the review instructions for {string}',
  function (proof: string, panel: string) {
    const {
      fixture: { state },
      builds,
      reviews,
      before,
    } = seen(this);
    assert.equal(builds.length, 1);
    assert.equal(reviews.length, 1);
    const text = builds[0]!;
    assert.equal(readFileSync(join(state.outputs.retained, 'build.brief.md'), 'utf8'), text);
    if (proof === 'ordinary' || proof === 'compile only') {
      assert.doesNotMatch(text, /Host instructions|Host verification/);
      assert.equal(state.change.reads.length, 1);
      assert.deepEqual(
        state.checkCalls.map((c) => c.command[2]),
        proof === 'compile only' ? ['compile'] : ['compile', 'scenarios'],
      );
    } else {
      assert.deepEqual(
        state.checkCalls.map((c) => c.command[2]),
        ['scenarios', 'compile', 'scenarios', 'scenarios'],
      );
      const [prior, ordinary, regular, selected] = state.change.given;
      assert.equal(prior?.tree, before);
      assert.equal(Object.hasOwn(prior!, 'selectedFeatures'), true);
      assert.equal(Object.hasOwn(ordinary!, 'selectedFeatures'), false);
      assert.equal(Object.hasOwn(regular!, 'selectedFeatures'), false);
      assert.equal(Object.hasOwn(selected!, 'selectedFeatures'), true);
      assert.notEqual(selected?.tree, before);
      assert.equal(regular?.tree, selected?.tree);
      const [initial, all, delta] = state.change.reads;
      assert.equal(initial!.change.start, all!.change.start);
      assert.notEqual(delta!.change.start, all!.change.start);
      if (proof === 'verified') {
        assert.match(text, /Create the planned journal entry once/);
        assert.match(
          text,
          /## Host verification before this corrective Build\n\nThe host ran these commands on a verified copy/,
        );
        assert.ok(
          text.endsWith('\n\n' + JSON.stringify('Selected on ' + before + '\nVerified prior to Build')),
          text,
        );
        assert.deepEqual(delta!.change.files, [added(journal)]);
      } else {
        assert.match(text, /Do not create or edit any journal file/);
        assert.doesNotMatch(text, /Host verification before|Verified prior/);
      }
      const report = JSON.parse(readFileSync(join(state.outputs.retained, 'check.scenarios.json'), 'utf8'));
      const line = 'It judged the tree ' + selected!.tree + '.\n';
      assert.equal(report.output, line + '\n' + line);
      assert.equal(report.cut, false);
      assert.equal(report.exitCode, 0);
    }
    const review = reviews[0]!;
    assert.ok(review.includes('This is pass 2 of the step.'));
    assert.ok(review.includes('The list and the checks cover'));
    assert.equal(review.includes('omits installed dependencies'), panel === 'Docker');
    assert.equal(review.includes('with the packages installed'), panel === 'mixed' || panel === 'default');
    assert.equal(review.includes('Project files across all passes:'), panel === 'Docker');
    assert.doesNotMatch(review, /Verified prior to Build/);
    const record = state.published.get('correction')!['record.json']!;
    assert.equal(JSON.parse(record).outcome, 'passed');
    const proofFile = JSON.parse(readFileSync(join(state.outputs.retained, 'pass.commit.json'), 'utf8'));
    assert.deepEqual(proofFile, {
      commit: state.repository.snapshot().commit,
      record_sha256: sha256(record),
    });
  },
);

Then(
  'the checkout host stopped after {int} Builds and {int} checks',
  function (builds: number, checks: number) {
    const result = seen(this);
    assert.equal(result.builds.length, builds);
    assert.equal(result.fixture.state.checkCalls.length, checks);
  },
);

Then('the checkout host has no published correction', function () {
  const {
    fixture: { state },
    reviews,
  } = seen(this);
  assert.equal(state.published.size, 0);
  assert.equal(reviews.length, 0);
});
