import assert from 'node:assert/strict';
import { runHostedGate } from '../../src/infrastructure/hosted-gate.js';
import type { Inventory } from '../../src/infrastructure/hosted-job.js';
import { mutationLots } from '../../src/infrastructure/mutation-inventory.js';
import { Given, Then, When, repository, type GateRepository, type GateWorld } from './repository.js';

// The derivations of a hosted campaign (tools/test-gate/src/infrastructure/hosted-job.ts, `derive`), counted by the
// inventory each command is given, by command: `lanes` and `inventory` derive the whole plan, `replay` inventories the
// files of its manifest, `verify` and `collect` inventory nothing.

const FILES = 12;
const MANIFEST = 'reports/mutation-inventory.json';
const shard = (lane: number) => `reports/mutation-shards/${lane}/mutation-inventory.json`;
type Campaign = { lanes: number[]; calls: Record<string, number> };
const campaign = (world: GateWorld) => world.state['campaign'] as Campaign;

Given('the gate repository holds twelve changed files of one mutant each', function () {
  const repo = repository(this);
  for (let index = 1; index <= FILES; index++)
    repo.write(`src/flag-${String(index).padStart(2, '0')}.mjs`, `export const flag${index} = true;\n`);
});

/** A command of a job, as hosted.ts runs it, with an inventory that counts what it is given. */
function counted(repo: GateRepository, state: Campaign) {
  return async (...args: string[]) => {
    const command = args[0] as string;
    let output = '';
    const inventory: Inventory = async (root, perimeter, canary, read) => {
      state.calls[command] = (state.calls[command] ?? 0) + 1;
      if (command === 'replay') assert.ok(perimeter.files.length < FILES || state.lanes.length === 1);
      return mutationLots(root, perimeter, canary, read);
    };
    const status = await runHostedGate(args, {
      root: repo.dir,
      out: { write: (text) => (output += text) },
      workspace: repo.workspace(),
      env: {},
      now: new Date(),
      inventory,
    });
    return { status, output };
  };
}

When(
  'every job of a hosted campaign runs its commands in the gate repository, counting what each inventories',
  async function () {
    const repo = repository(this);
    const state: Campaign = { lanes: [], calls: {} };
    this.state['campaign'] = state;
    const run = counted(repo, state);
    // The plan job.
    const planned = await run('lanes');
    assert.equal(planned.status, 0, planned.output);
    state.lanes = JSON.parse(repo.read('reports/mutation-lanes.json')) as number[];
    for (const lane of state.lanes) {
      // The native job of the lane: its inventory, Stryker (absent here), its verification.
      const inventory = await run('inventory', String(lane));
      assert.equal(inventory.status, 0, inventory.output);
      // The upload of the native job and the download of the replay job.
      repo.write(shard(lane), repo.read(MANIFEST));
      const verify = await run('verify', String(lane));
      assert.equal(verify.output, 'porte de test hébergée : reports/mutation/native.json absent\n');
      // The replay job of the lane: its manifest is verified before its report is read.
      const replay = await run('replay', String(lane));
      assert.equal(
        replay.output,
        `porte de test hébergée : reports/mutation-shards/${lane}/mutation/native.json absent\n`,
      );
    }
    // The judge: its derivation, then the collection on the plan it kept, up to the first native report it lacks.
    const judged = await run('lanes');
    assert.equal(judged.status, 0, judged.output);
    const collected = await run('collect', JSON.stringify(state.lanes));
    assert.equal(
      collected.output,
      'porte de test hébergée : reports/mutation-shards/1/mutation/native.json absent\n',
    );
  },
);

Then('the plan announced {int} lanes', function (lanes: number) {
  assert.equal(campaign(this).lanes.length, lanes);
});

Then(
  'the whole perimeter was inventoried {int} times and the files of one lane {int} times, by no other command',
  function (whole: number, slices: number) {
    const { lanes = 0, inventory = 0, replay = 0, ...rest } = campaign(this).calls;
    assert.deepEqual({ whole: lanes + inventory, slices: replay, rest }, { whole, slices, rest: {} });
  },
);

const FAULTS: Record<string, (repo: GateRepository) => Promise<void> | void> = {
  'a manifest of lane 1 whose first mutant was replaced': (repo) => {
    const manifest = JSON.parse(repo.read(shard(1)));
    manifest.lots[0].mutants[0].replacement = 'replaced';
    repo.write(shard(1), JSON.stringify(manifest, null, 2) + '\n');
  },
  'a manifest of lane 1 that names a range of no mutant': (repo) => {
    const manifest = JSON.parse(repo.read(shard(1)));
    manifest.patterns.push('src/flag-01.mjs:9:0-9:4');
    repo.write(shard(1), JSON.stringify(manifest, null, 2) + '\n');
  },
  'a manifest of lane 2 downloaded as that of lane 1': (repo) => repo.write(shard(1), repo.read(shard(2))),
  'a manifest of lane 1 without its lots and its patterns': (repo) => {
    const manifest = JSON.parse(repo.read(shard(1)));
    delete manifest.lots;
    delete manifest.patterns;
    repo.write(shard(1), JSON.stringify(manifest, null, 2) + '\n');
  },
  'its own manifest of lane 1 whose first lot names no file': (repo) => {
    const manifest = JSON.parse(repo.read(shard(1)));
    delete manifest.lots[0].file;
    repo.write(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  },
  'a plan kept without its slices': (repo) => {
    const plan = JSON.parse(repo.read('reports/mutation-plan.json'));
    delete plan.slices;
    repo.write('reports/mutation-plan.json', JSON.stringify(plan, null, 2) + '\n');
  },
  'a manifest of lane 1 without one of its files, coherent with its patterns': (repo) => {
    const manifest = JSON.parse(repo.read(shard(1))) as {
      lots: { file: string; whole: boolean }[];
      patterns: string[];
    };
    const dropped = manifest.lots.findLast(({ whole }) => !whole);
    assert.ok(dropped, 'lane 1 holds no narrowed file');
    manifest.lots = manifest.lots.filter((lot) => lot !== dropped);
    manifest.patterns = manifest.patterns.filter((pattern) => !pattern.includes(dropped.file + ':'));
    repo.write(shard(1), JSON.stringify(manifest, null, 2) + '\n');
  },
  'no plan kept by the derivation of the judge': (repo) => repo.remove('reports/mutation-plan.json'),
  'a plan kept for another commit': (repo) => {
    const plan = JSON.parse(repo.read('reports/mutation-plan.json'));
    plan.head = '0'.repeat(40);
    repo.write('reports/mutation-plan.json', JSON.stringify(plan, null, 2) + '\n');
  },
};

When('the campaign is given {}', async function (fault: string) {
  const make = FAULTS[fault];
  assert.ok(make, 'no fault named ' + fault);
  await make(repository(this));
});

Then(
  'the {word} of the campaign refuses it, saying {string}',
  async function (command: string, refusal: string) {
    const repo = repository(this);
    const run = counted(repo, campaign(this));
    const refused =
      command === 'collect'
        ? await run('collect', JSON.stringify(campaign(this).lanes))
        : await run(command, '1');
    assert.deepEqual(refused, { status: 1, output: `porte de test hébergée : ${refusal}\n` });
  },
);
