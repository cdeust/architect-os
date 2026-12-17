import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Instrumenter } from '@stryker-mutator/instrumenter';
import { noopLogger } from '@stryker-mutator/util';
import { HOSTED_LANES_FULL, parseLanePolicy } from '../../src/infrastructure/hosted-lots.js';
import type { Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { FULL_PASS, fixturePolicy, hostedUnder, plannedLanes } from './hosted-plan.js';
import { Given, Then, When, fixtureGit, names, repository, type GateWorld } from './repository.js';

// The full pass of docs/design/journal/268.md: the scope `full` plans every production file of the commit, whole,
// under its own lane policy; any other signal than none, `diff` or `full` is refused.

const ANNOUNCED = 'reports/mutation-lanes.json';
const MANIFEST = 'reports/mutation-inventory.json';
const COMMITTED = (name: string) => fileURLToPath(new URL('../../' + name, import.meta.url));
const SCOPES: Record<string, NodeJS.ProcessEnv> = {
  'no scope': {},
  'the scope "diff"': { AOS_MUTATION_SCOPE: 'diff' },
  'the scope "full"': FULL_PASS,
};
type Plan = { lanes: number[]; manifests: string[]; announced: string };
const plans = (world: GateWorld) => (world.state['scoped plans'] ??= {}) as Record<string, Plan>;

Given(
  'the full lane policy of the gate repository opens a lane per mutant, at most {int}',
  function (maxLanes: number) {
    repository(this).write(HOSTED_LANES_FULL, JSON.stringify(fixturePolicy(maxLanes)));
  },
);

When(
  /^the hosted plan is derived in the gate repository under (no scope|the scope "diff"|the scope "full")$/,
  async function (scope: string) {
    const repo = repository(this);
    const env = SCOPES[scope] as NodeJS.ProcessEnv;
    const lanes = await plannedLanes(repo, env);
    const announced = repo.read(ANNOUNCED);
    const manifests: string[] = [];
    for (const lane of lanes) {
      const inventory = await hostedUnder(env, repo, 'inventory', String(lane));
      assert.equal(inventory.status, 0, inventory.output);
      manifests.push(repo.read(MANIFEST));
    }
    plans(this)[scope] = { lanes, manifests, announced };
  },
);

/** The mutants Stryker's instrumenter finds in the whole file, every one of them. */
async function everyMutant(dir: string, file: string, source: string): Promise<number> {
  const { mutants } = await new Instrumenter(noopLogger).instrument(
    [{ name: dir + '/' + file, content: source, mutate: true }],
    { plugins: null, excludedMutations: [], ignorers: [] },
  );
  return mutants.length;
}

function mutantsByFile(manifests: readonly string[]): Map<string, Set<string>> {
  const seen = new Map<string, Set<string>>();
  for (const text of manifests)
    for (const lot of (JSON.parse(text) as { lots: Lot[] }).lots) {
      const identities = seen.get(lot.file) ?? new Set<string>();
      for (const mutant of lot.mutants) identities.add(JSON.stringify(mutant));
      seen.set(lot.file, identities);
    }
  return seen;
}

Then(
  'the plan of the full scope mutates {string} whole with the canary {string}, in {int} lanes',
  async function (files: string, canary: string, count: number) {
    const repo = repository(this);
    const { lanes, manifests } = plans(this)['the scope "full"'] as Plan;
    assert.equal(lanes.length, count);
    const head = repo.rev('HEAD');
    for (const [index, text] of manifests.entries()) {
      const manifest = JSON.parse(text) as Record<string, unknown>;
      // The scope is written in every manifest of the full pass, after the commits and before the lane.
      assert.deepEqual(Object.keys(manifest), [
        'head',
        'firstParent',
        'destination',
        'scope',
        'lane',
        'lots',
        'patterns',
      ]);
      assert.equal(manifest['scope'], 'full');
      assert.equal(manifest['lane'], index + 1);
      assert.equal(manifest['head'], head);
      // Every lane proves its run of the tool on the canary, whole.
      assert.ok((manifest['lots'] as Lot[]).some((lot) => lot.file === canary && lot.whole));
    }
    const seen = mutantsByFile(manifests);
    assert.deepEqual([...seen.keys()].sort(), [...names(files), canary].sort());
    // Each production file is split among the lanes, never cut: the lanes hold every one of its mutants.
    for (const file of names(files))
      assert.equal(seen.get(file)?.size, await everyMutant(repo.dir, file, repo.read(file)), file);
  },
);

Then(
  'the plan of the gate of a change mutates {string} alone with the canary {string}, in {int} lanes',
  function (files: string, canary: string, count: number) {
    const { lanes, manifests } = plans(this)['no scope'] as Plan;
    assert.equal(lanes.length, count);
    for (const text of manifests)
      // The manifest of the gate of a change keeps the bytes it had before the full pass existed: no scope in it.
      assert.deepEqual(Object.keys(JSON.parse(text)), [
        'head',
        'firstParent',
        'destination',
        'lane',
        'lots',
        'patterns',
      ]);
    assert.deepEqual([...mutantsByFile(manifests).keys()].sort(), [...names(files), canary].sort());
  },
);

Then('the scope "diff" plans the same lanes and manifests as no scope, byte for byte', function () {
  const none = plans(this)['no scope'] as Plan;
  const diff = plans(this)['the scope "diff"'] as Plan;
  assert.equal(diff.announced, none.announced);
  assert.deepEqual(diff.manifests, none.manifests);
});

// Values a job could pass by mistake: empty, another case, a space around the word, another word.
const UNKNOWN = ['', 'FULL', 'Full', 'full ', ' full', 'diff ', 'all', 'none'];

Then(
  'every hosted command under a scope other than diff or full is refused by name and leaves nothing of an earlier command',
  async function () {
    const repo = repository(this);
    const aggregate = 'reports/mutation/mutation.json';
    const record = 'reports/mutation/replay.json';
    for (const value of UNKNOWN) {
      const env = { AOS_MUTATION_SCOPE: value };
      const reason = `porte de test hébergée : AOS_MUTATION_SCOPE inconnu : ${JSON.stringify(value)} (diff ou full)\n`;
      for (const [args, left] of [
        [['lanes'], [ANNOUNCED]],
        [['inventory', '1'], [MANIFEST]],
        [['verify', '1'], []],
        [
          ['replay', '1'],
          ['reports/replay-shards/1/replay.json', 'reports/replay-shards/1/timings.json'],
        ],
        [
          ['collect', '[1]'],
          [aggregate, record],
        ],
      ] as const) {
        for (const path of left) repo.write(path, 'earlier');
        const refused = await hostedUnder(env, repo, ...args);
        assert.equal(refused.status, 1, refused.output);
        assert.equal(refused.output, reason, JSON.stringify(value) + ' ' + args.join(' '));
        for (const path of left) assert.equal(repo.exists(path), false, path);
      }
    }
  },
);

Then(
  'the full scope refuses a production file the checkout changed, deleted or added, by name, and no other file',
  async function () {
    const repo = repository(this);
    const kept = 'src/kept.mjs';
    const original = repo.read(kept);
    const refusedFor = async (path: string) => {
      const refused = await hostedUnder(FULL_PASS, repo, 'lanes');
      assert.equal(refused.status, 1, refused.output);
      assert.equal(refused.output, 'porte de test hébergée : GATE_FULL_TREE_CHANGED : ' + path + '\n');
      assert.equal(repo.exists(ANNOUNCED), false);
    };
    repo.write(kept, original + '\n');
    await refusedFor(kept);
    repo.remove(kept);
    await refusedFor(kept);
    repo.write(kept, original);
    repo.write('src/added.mjs', 'export const added = 1;\n');
    await refusedFor('src/added.mjs');
    rmSync(repo.path('src/added.mjs'));
    // A file outside production, tracked and changed or new, is no part of the perimeter of the commit.
    repo.write('notes.txt', 'not production\n');
    repo.write('.gitignore', repo.read('.gitignore') + '\n');
    assert.ok(fixtureGit(repo.dir, ['status', '--porcelain']).includes('.gitignore'));
    await plannedLanes(repo, FULL_PASS);
    // A production file staged as the commit holds it is still a change of the checkout until it is committed.
    repo.write(kept, original.replace('return', 'return  '));
    fixtureGit(repo.dir, ['add', '--', kept]);
    await refusedFor(kept);
    repo.write(kept, original);
    fixtureGit(repo.dir, ['add', '--', kept]);
    await plannedLanes(repo, FULL_PASS);
  },
);

Then(
  'the hosted plan of the full scope is refused with {string} and announces nothing',
  async function (reason: string) {
    const repo = repository(this);
    repo.write(ANNOUNCED, 'earlier');
    const refused = await hostedUnder(FULL_PASS, repo, 'lanes');
    assert.equal(refused.status, 1, refused.output);
    assert.equal(refused.output, 'porte de test hébergée : ' + reason + '\n');
    assert.equal(repo.exists(ANNOUNCED), false);
  },
);

Then(
  'a later plan of the full scope without its lane policy is refused and leaves no announced plan',
  async function () {
    const repo = repository(this);
    const policy = repo.read(HOSTED_LANES_FULL);
    await plannedLanes(repo, FULL_PASS);
    repo.remove(HOSTED_LANES_FULL);
    try {
      const refused = await hostedUnder(FULL_PASS, repo, 'lanes');
      assert.equal(refused.status, 1, refused.output);
      assert.equal(
        refused.output,
        'porte de test hébergée : tools/test-gate/hosted-lanes-full.json absent\n',
      );
      assert.equal(repo.exists(ANNOUNCED), false);
      // The gate of a change never reads the policy of the full pass.
      await plannedLanes(repo);
    } finally {
      repo.write(HOSTED_LANES_FULL, policy);
    }
    const broken = JSON.stringify({ ...JSON.parse(policy), maxLanes: 0 });
    repo.write(HOSTED_LANES_FULL, broken);
    try {
      const refused = await hostedUnder(FULL_PASS, repo, 'lanes');
      assert.equal(refused.status, 1, refused.output);
      assert.match(
        refused.output,
        /^porte de test hébergée : tools\/test-gate\/hosted-lanes-full\.json : hors schéma.*maxLanes/,
      );
      assert.equal(repo.exists(ANNOUNCED), false);
    } finally {
      repo.write(HOSTED_LANES_FULL, policy);
    }
  },
);

Given('the committed hosted lane policy of the full pass', function () {
  this.state['descriptive'] = JSON.parse(readFileSync(COMMITTED('hosted-lanes-full.json'), 'utf8'));
});

Then(
  'it names the run that measured the full pass, keeps the measurements of the policy of the gate and opens more lanes',
  function () {
    const full = this.state['descriptive'] as {
      description: string;
      loadTimeMutantMs: number;
      laneTargetMs: number;
      maxLanes: number;
      provenance: { runs: string[]; rule: string };
    };
    const gate = parseLanePolicy(readFileSync(COMMITTED('hosted-lanes.json'), 'utf8'));
    assert.ok(!('failure' in gate));
    const gateRuns = (JSON.parse(readFileSync(COMMITTED('hosted-lanes.json'), 'utf8')) as typeof full)
      .provenance.runs;
    // The run that hit the job ceiling of six hours with one Stryker (docs/design/journal/268.md), then the gate's.
    assert.deepEqual(full.provenance.runs, [
      'https://github.com/cdeust/architect-os/actions/runs/49535327061',
      ...gateRuns,
    ]);
    assert.match(full.description, /journal\/268\.md/);
    assert.equal(full.loadTimeMutantMs, gate.loadTimeMutantMs);
    assert.equal(full.laneTargetMs, gate.laneTargetMs);
    // Sixteen lots of six hours do not hold the estimated 99 hours: the full pass opens more, in one matrix.
    assert.ok(full.maxLanes > gate.maxLanes && full.maxLanes <= 256, String(full.maxLanes));
    assert.match(full.provenance.rule, /maxLanes à 64/);
    assert.equal(full.maxLanes, 64);
  },
);
