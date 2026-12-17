import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Instrumenter } from '@stryker-mutator/instrumenter';
import { noopLogger } from '@stryker-mutator/util';
import { FULL_THROUGHPUT, parseThroughput } from '../../src/infrastructure/hosted-lots.js';
import type { Lot } from '../../src/infrastructure/mutation-lot-proof.js';
import { FULL_PASS, fixtureThroughput, hostedUnder, plannedLanes } from './hosted-plan.js';
import { Given, Then, When, fixtureGit, names, repository, type GateWorld } from './repository.js';

// The full pass of docs/design/journal/268.md: the scope `full` plans every production file of the commit, whole, in
// the lanes its throughput admits within the hour (journal 272); any other signal than none, `diff` or `full` is
// refused.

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
  'the full throughput of the gate repository admits lanes of at most {int} covered mutants, on {int} free jobs',
  function (capacity: number, free: number) {
    repository(this).write(FULL_THROUGHPUT, JSON.stringify(fixtureThroughput(free, capacity)));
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
  'a later plan of the full scope without its throughput is refused and leaves no announced plan',
  async function () {
    const repo = repository(this);
    const throughput = repo.read(FULL_THROUGHPUT);
    await plannedLanes(repo, FULL_PASS);
    repo.remove(FULL_THROUGHPUT);
    try {
      const refused = await hostedUnder(FULL_PASS, repo, 'lanes');
      assert.equal(refused.status, 1, refused.output);
      assert.equal(
        refused.output,
        'porte de test hébergée : tools/test-gate/full-pass-throughput.json absent\n',
      );
      assert.equal(repo.exists(ANNOUNCED), false);
      // The gate of a change never reads the throughput of the full pass.
      await plannedLanes(repo);
    } finally {
      repo.write(FULL_THROUGHPUT, throughput);
    }
    repo.write(FULL_THROUGHPUT, JSON.stringify({ ...JSON.parse(throughput), workersPerRunner: 0 }));
    try {
      const refused = await hostedUnder(FULL_PASS, repo, 'lanes');
      assert.equal(refused.status, 1, refused.output);
      assert.match(
        refused.output,
        /^porte de test hébergée : tools\/test-gate\/full-pass-throughput\.json : hors schéma.*workersPerRunner/,
      );
      assert.equal(repo.exists(ANNOUNCED), false);
    } finally {
      repo.write(FULL_THROUGHPUT, throughput);
    }
  },
);

Then(
  'a later plan of the full scope whose lanes cannot end within the hour is refused by name for every command',
  async function () {
    const repo = repository(this);
    const throughput = repo.read(FULL_THROUGHPUT);
    // A lane of one covered mutant at most: the canary alone holds two in every lane. Three lanes, the most of three
    // free jobs, hold seven, six and five: the slowest, seven mutants of half an hour each.
    repo.write(FULL_THROUGHPUT, JSON.stringify(fixtureThroughput(3, 1)));
    try {
      for (const args of [
        ['lanes'],
        ['inventory', '1'],
        ['verify', '1'],
        ['replay', '1'],
        ['collect', '[1,2,3]'],
      ]) {
        repo.write(ANNOUNCED, 'earlier');
        const refused = await hostedUnder(FULL_PASS, repo, ...args);
        assert.equal(refused.status, 1, args.join(' ') + ' : ' + refused.output);
        assert.equal(
          refused.output,
          'porte de test hébergée : passage complet refusé : 3 lot(s), 210 min estimées, au moins 60\n',
          args.join(' '),
        );
        assert.equal(repo.exists(ANNOUNCED), args[0] !== 'lanes', args.join(' '));
      }
      // The gate of a change never reads the throughput of the full pass.
      await plannedLanes(repo);
    } finally {
      repo.write(FULL_THROUGHPUT, throughput);
    }
  },
);

Given('the committed throughput of the full pass, as written', function () {
  this.state['descriptive'] = JSON.parse(readFileSync(COMMITTED('full-pass-throughput.json'), 'utf8'));
});

Then('the throughput of the full pass is accepted', function () {
  const throughput = parseThroughput(JSON.stringify(this.state['descriptive']));
  assert.ok(!('failure' in throughput), JSON.stringify(throughput));
});

Then('the throughput of the full pass is refused with a reason holding {string}', function (field: string) {
  const throughput = parseThroughput(JSON.stringify(this.state['descriptive']));
  assert.ok('failure' in throughput, 'accepted');
  assert.match(throughput.failure, /hors schéma/);
  for (const name of field.split('.')) assert.ok(throughput.failure.includes(name), throughput.failure);
});

Then(
  'it names the runs it was measured on, and its Stryker workers per runner are the concurrency of stryker.config.mjs',
  function () {
    const full = this.state['descriptive'] as {
      description: string;
      workersPerRunner: number;
      lowerBounds: string[];
      provenance: { runs: string[] };
    };
    const runs = full.provenance.runs.map((run) =>
      run.replace('https://github.com/cdeust/architect-os/actions/runs/', ''),
    );
    // The full pass stopped by its founder (journal 272), the replay of the pull request of §268, then forty gate runs.
    assert.deepEqual(runs.slice(0, 2), ['50019634828', '48219058428']);
    assert.equal(runs.length, 42);
    assert.equal(new Set(runs).size, runs.length);
    assert.match(full.description, /journal\/272\.md/);
    // The judge of a full report is not measured yet: a pass under the hour on it is not admitted.
    assert.deepEqual(full.lowerBounds, ['judgeMs']);
    // stryker.config.mjs is read as text: loading it builds the gate first. Its concurrency is the workers per runner.
    const config = readFileSync(COMMITTED('../../stryker.config.mjs'), 'utf8');
    const concurrency = [...config.matchAll(/^\s*concurrency: (\d+),/gm)];
    assert.equal(concurrency.length, 1, 'one concurrency in stryker.config.mjs');
    assert.equal(full.workersPerRunner, Number(concurrency[0]?.[1]));
  },
);
