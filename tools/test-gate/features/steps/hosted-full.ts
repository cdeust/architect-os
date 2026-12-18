import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Instrumenter } from '@stryker-mutator/instrumenter';
import { noopLogger } from '@stryker-mutator/util';
import { debtEntries } from '../../src/domain/debt.js';
import { runHostedGate } from '../../src/infrastructure/hosted-gate.js';
import { combineNative } from '../../src/infrastructure/mutation-shards.js';
import { parseMutationReport } from '../../src/infrastructure/mutation-report.js';
import { parseThroughput } from '../../src/infrastructure/full-throughput.js';
import { FULL_THROUGHPUT, planFullSlices } from '../../src/infrastructure/hosted-lots.js';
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
  'the full throughput of the gate repository counts {string} as lower bounds',
  function (bounds: string) {
    const repo = repository(this);
    const throughput = JSON.parse(repo.read(FULL_THROUGHPUT)) as Record<string, unknown>;
    repo.write(
      FULL_THROUGHPUT,
      JSON.stringify({ ...throughput, lowerBounds: bounds === '' ? [] : bounds.split(', ') }),
    );
  },
);

Given(
  'the full throughput of the gate repository admits lanes of at most {int} covered mutants, on {int} free jobs',
  function (capacity: number, free: number) {
    repository(this).write(FULL_THROUGHPUT, JSON.stringify(fixtureThroughput(free, capacity)));
  },
);

Given('the gate repository declares a mutation profile of one scenario', function () {
  // The full pass estimates the dry run and the replay of the whole suite on the scenarios of the commit's mutation
  // profile (infrastructure/mutation-catalog.ts): a fixture holds one.
  const repo = repository(this);
  repo.write('cucumber.mjs', "export default {};\nexport const mutation = { paths: ['specs/*.feature'] };\n");
  repo.write('specs/one.feature', 'Feature: one\n  Scenario: one\n    Given one\n');
});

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

const REFUSAL = 'reports/mutation-full-refusal.json';
const OBSERVATION = 'reports/mutation-observation.json';

Then(
  'a later plan of the full scope whose lanes cannot end within the hour is refused by name for every command',
  async function () {
    const repo = repository(this);
    const throughput = repo.read(FULL_THROUGHPUT);
    // A lane of one covered mutant at most: the canary alone holds two in every lane. Three lanes, the most of three
    // free jobs, hold seven, six and five: the slowest, seven mutants of half an hour each.
    repo.write(FULL_THROUGHPUT, JSON.stringify(fixtureThroughput(3, 1)));
    const reason = 'passage complet refusé : 3 lot(s), 211 min estimées, au moins 60';
    try {
      // The plan names the refusal, announces no lane and leaves the record its judge reads, green: the pass is not
      // broken, its estimate refuses it.
      repo.write(ANNOUNCED, 'earlier');
      const planned = await hostedUnder(FULL_PASS, repo, 'lanes');
      assert.equal(planned.status, 0, planned.output);
      assert.equal(planned.output, `${reason} -> ${REFUSAL}\n`);
      assert.equal(repo.read(ANNOUNCED), '[]\n');
      const record = JSON.parse(repo.read(REFUSAL)) as Record<string, unknown>;
      assert.deepEqual(Object.keys(record), [
        'reason',
        'lanes',
        'estimateMs',
        'hourMs',
        'lowerBounds',
        'throughput',
      ]);
      assert.deepEqual(record['lowerBounds'], []);
      assert.equal(record['reason'], reason);
      assert.equal(record['lanes'], 3);
      assert.equal(record['hourMs'], 3_600_000);
      assert.equal(
        record['throughput'],
        createHash('sha256').update(repo.read(FULL_THROUGHPUT)).digest('hex'),
      );
      // The inventory of a lane derives the plan and refuses it by name. The verification and the replay derive none,
      // and the judge collects on the plan its `lanes` kept, which a refused plan does not keep: each refuses on the
      // file it lacks.
      for (const [args, refusal] of [
        [['inventory', '1'], reason],
        [['verify', '1'], 'reports/mutation-inventory.json absent'],
        [['replay', '1'], 'reports/mutation-shards/1/mutation-inventory.json absent'],
        [['collect', '[1,2,3]'], 'reports/mutation-plan.json absent'],
      ] as const) {
        const refused = await hostedUnder(FULL_PASS, repo, ...args);
        assert.equal(refused.status, 1, args.join(' ') + ' : ' + refused.output);
        assert.equal(refused.output, `porte de test hébergée : ${refusal}\n`, args.join(' '));
      }
      // The judge names the refusal and is red; outside the scheduled pass of main it holds no claim.
      repo.write(OBSERVATION, 'earlier');
      const judged = await hostedUnder(FULL_PASS, repo, 'refused');
      assert.deepEqual(judged, { status: 1, output: `porte de test hébergée : ${reason}\n` });
      assert.equal(repo.exists(OBSERVATION), false);
      // A record outside its schema is refused by name before anything is claimed: a bound that is not a term name.
      const written = repo.read(REFUSAL);
      for (const bounds of [['JudgeMs'], ['judgeMs!'], ['judge Ms'], ['']]) {
        repo.write(REFUSAL, JSON.stringify({ ...record, lowerBounds: bounds }));
        const broken = await hostedUnder(FULL_PASS, repo, 'refused');
        assert.equal(broken.status, 1, JSON.stringify(bounds));
        assert.ok(broken.output.startsWith(`porte de test hébergée : ${REFUSAL} : `), broken.output);
        assert.ok(!broken.output.includes(reason), broken.output);
      }
      // A record whose throughput is not one digest, before or after its 64 characters.
      for (const throughput of ['x' + String(record['throughput']), String(record['throughput']) + 'x']) {
        repo.write(REFUSAL, JSON.stringify({ ...record, throughput }));
        const broken = await hostedUnder(FULL_PASS, repo, 'refused');
        assert.equal(broken.status, 1, throughput);
        assert.ok(broken.output.startsWith(`porte de test hébergée : ${REFUSAL} : `), broken.output);
      }
      repo.write(REFUSAL, JSON.stringify({ ...record, lowerBounds: ['j'] }));
      assert.deepEqual(await hostedUnder(FULL_PASS, repo, 'refused'), {
        status: 1,
        output: `porte de test hébergée : ${reason}\n`,
      });
      repo.write(REFUSAL, written);
      // An admitted plan leaves no record, and its judge finds nothing to refuse.
      repo.write(FULL_THROUGHPUT, throughput);
      await plannedLanes(repo, FULL_PASS);
      assert.equal(repo.exists(REFUSAL), false);
      assert.deepEqual(await hostedUnder(FULL_PASS, repo, 'refused'), {
        status: 0,
        output: 'plan du passage complet admis : aucun refus par son estimation\n',
      });
      // The gate of a change never reads the throughput of the full pass.
      repo.write(FULL_THROUGHPUT, JSON.stringify(fixtureThroughput(3, 1)));
      await plannedLanes(repo);
    } finally {
      repo.write(FULL_THROUGHPUT, throughput);
    }
  },
);

/** The environment of the judge of the scheduled full pass of main, as GitHub gives it. */
function scheduledJudge(repo: ReturnType<typeof repository>, output: string): NodeJS.ProcessEnv {
  return {
    ...FULL_PASS,
    GITHUB_ACTIONS: 'true',
    GITHUB_JOB: 'mutation-full',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main',
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_SHA: fixtureGit(repo.dir, ['rev-parse', 'HEAD']).trim(),
    GITHUB_OUTPUT: output,
  };
}

When(
  'the judge of the scheduled full pass of main names the refusal {int} seconds after the throughput was committed',
  async function (seconds: number) {
    const repo = repository(this);
    const output = repo.path('reports/github-output');
    repo.write('reports/github-output', '');
    const env = scheduledJudge(repo, output);
    // The last commit that changed what decides the estimate, as the judge reads it.
    const decides = ['tools/test-gate/full-pass-throughput.json', 'tools/test-gate/src/domain/full-pass.ts'];
    const changed = fixtureGit(repo.dir, ['log', '-1', '--format=%ct', 'HEAD', '--', ...decides]).trim();
    const now = new Date((Number(changed) + seconds) * 1000);
    let text = '';
    const out = { write: (chunk: string) => (text += chunk) };
    const planned = await runHostedGate(['lanes'], {
      root: repo.dir,
      out,
      workspace: repo.workspace(),
      env,
      now,
    });
    assert.equal(planned, 0, text);
    const status = await runHostedGate(['refused'], {
      root: repo.dir,
      out,
      workspace: repo.workspace(),
      env,
      now,
    });
    this.state['judged refusal'] = { status, text, now, output: repo.read('reports/github-output') };
  },
);

Then(
  'the judge is red with {string} and holds the dated claim of the refusal, {word} for the operator',
  async function (reason: string, standing: string) {
    const repo = repository(this);
    const judged = this.state['judged refusal'] as {
      status: number;
      text: string;
      now: Date;
      output: string;
    };
    assert.equal(judged.status, 1);
    assert.equal(judged.text, `${reason} -> ${REFUSAL}\nporte de test hébergée : ${reason}\n`);
    const body = repo.read(OBSERVATION);
    assert.equal(
      judged.output,
      `mutation_observation_sha256=${createHash('sha256').update(body).digest('hex')}\n`,
    );
    const record = JSON.parse(repo.read(REFUSAL)) as {
      lanes: number;
      estimateMs: number;
      lowerBounds: string[];
      throughput: string;
    };
    assert.equal(record.throughput, createHash('sha256').update(repo.read(FULL_THROUGHPUT)).digest('hex'));
    assert.equal(
      body,
      JSON.stringify({
        version: 1,
        workflow: 'mutation-full.yml',
        job: 'mutation-full',
        run: '42',
        attempt: '1',
        commit: fixtureGit(repo.dir, ['rev-parse', 'HEAD']).trim(),
        kind: 'refused-by-estimate',
        observedUtcDay: judged.now.toISOString().slice(0, 10),
        lanes: record.lanes,
        estimateMs: record.estimateMs,
        hourMs: 3_600_000,
        lowerBounds: record.lowerBounds,
        throughput: record.throughput,
        standing: standing === 'new',
      }) + '\n',
    );
    // The record holds what the reason says: the lanes, the minutes and the lower bounds that refused it, if any.
    const minutes = Math.ceil(record.estimateMs / 60_000);
    assert.equal(
      reason,
      `passage complet refusé : ${record.lanes} lot(s), ${minutes} min estimées` +
        (record.lowerBounds.length === 0
          ? ', au moins 60'
          : ' sur des bornes basses : ' + record.lowerBounds.join(', ')),
    );
    // Only the scheduled pass of main claims: a judge that differs from it by any one of its facts writes no claim.
    const scheduled = scheduledJudge(repo, repo.path('reports/github-output'));
    for (const [key, value] of [
      ['GITHUB_OUTPUT', undefined],
      ['GITHUB_ACTIONS', 'false'],
      ['GITHUB_JOB', 'mutation-full-plan'],
      ['GITHUB_EVENT_NAME', 'workflow_dispatch'],
      ['GITHUB_WORKFLOW_REF', 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/other'],
      ['GITHUB_RUN_ID', undefined],
      ['GITHUB_RUN_ID', '042'],
      ['GITHUB_RUN_ID', '42x'],
      ['GITHUB_RUN_ID', 'x42'],
      ['GITHUB_RUN_ATTEMPT', undefined],
      ['GITHUB_RUN_ATTEMPT', '1x'],
      ['GITHUB_RUN_ATTEMPT', 'x1'],
      ['GITHUB_SHA', fixtureGit(repo.dir, ['rev-parse', 'HEAD~1']).trim()],
    ] as const) {
      repo.write('reports/github-output', '');
      repo.remove(OBSERVATION);
      let text = '';
      const out = { write: (chunk: string) => (text += chunk) };
      const env = { ...scheduled, [key]: value };
      assert.equal(
        await runHostedGate(['refused'], {
          root: repo.dir,
          out,
          workspace: repo.workspace(),
          env,
          now: judged.now,
        }),
        1,
        key,
      );
      assert.equal(text, `porte de test hébergée : ${reason}\n`, key);
      assert.equal(repo.exists(OBSERVATION), false, `${key}=${value}`);
      assert.equal(repo.read('reports/github-output'), '', key);
    }
    // A run and an attempt of several digits are the scheduled pass's own.
    repo.write('reports/github-output', '');
    await runHostedGate(['refused'], {
      root: repo.dir,
      out: { write: () => undefined },
      workspace: repo.workspace(),
      env: { ...scheduled, GITHUB_RUN_ID: '4207', GITHUB_RUN_ATTEMPT: '12' },
      now: judged.now,
    });
    assert.match(repo.read(OBSERVATION), /"run":"4207","attempt":"12"/);
    // A shallow checkout does not hold the history that tells a new refusal from a held one: the judge refuses to say.
    const head = fixtureGit(repo.dir, ['rev-parse', 'HEAD']).trim();
    repo.write('.git/shallow', head + '\n');
    try {
      repo.write('reports/github-output', '');
      let text = '';
      const env = scheduledJudge(repo, repo.path('reports/github-output'));
      const out = { write: (chunk: string) => (text += chunk) };
      assert.equal(
        await runHostedGate(['refused'], {
          root: repo.dir,
          out,
          workspace: repo.workspace(),
          env,
          now: judged.now,
        }),
        1,
      );
      assert.equal(
        text,
        'porte de test hébergée : historique tronqué : le dernier changement de ' +
          'tools/test-gate/full-pass-throughput.json, tools/test-gate/src/domain/full-pass.ts est illisible\n',
      );
      assert.equal(repo.exists(OBSERVATION), false);
      assert.equal(repo.read('reports/github-output'), '');
    } finally {
      repo.remove('.git/shallow');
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

// The recombination of the lanes of a full pass (infrastructure/mutation-shards.ts, `combineNative`): every verdict of
// every lane, its status, its static mark and its scenarios, as one lane holding them all would report it.
const KEPT = 'src/kept.mjs';
const KEPT_SOURCE = "export function keep(value) {\n  return value > 1 ? 'many' : 'one';\n}\n";

/** One verdict of the native report, at its own column of the second line of the kept file. */
function verdict(id: string, kind: string, column: number) {
  const [status, mark] = kind.startsWith('static ') ? [kind.slice(7), true] : [kind, false];
  return {
    id,
    mutatorName: 'StringLiteral',
    replacement: '""',
    status,
    static: mark,
    coveredBy: status === 'NoCoverage' ? [] : ['0'],
    killedBy: status === 'Killed' ? ['0'] : [],
    location: { start: { line: 2, column }, end: { line: 2, column: column + 1 } },
  };
}

/** The native report of a lane holding `mutants`, on the one scenario of the fixture's mutation profile. */
function laneReport(mutants: ReturnType<typeof verdict>[]) {
  const raw = {
    schemaVersion: '1.0',
    thresholds: { high: 80, low: 60, break: null },
    config: { mutate: [KEPT] },
    files: { [KEPT]: { source: KEPT_SOURCE, language: 'javascript', mutants } },
    testFiles: {
      'specs/one.feature': { tests: [{ id: '0', name: 'one', location: { start: { line: 2, column: 3 } } }] },
    },
  };
  const report = parseMutationReport(JSON.stringify(raw));
  assert.ok(!('failure' in report), JSON.stringify(report));
  return { raw, report };
}

/** Each verdict of a combined report by the id it had in its lane: what the judge and the registry read of it. */
function verdicts(combined: {
  readonly files: Readonly<Record<string, { readonly mutants: readonly { readonly id: string }[] }>>;
}) {
  return Object.fromEntries(
    combined.files[KEPT]!.mutants.map(({ id, ...rest }) => [id.slice(id.indexOf('/') + 1), rest]),
  );
}

/** The registry of a combined report, as the comparison of tools/test-gate/mutation-debt.json computes it. */
function registryOf(combined: unknown) {
  const report = parseMutationReport(JSON.stringify(combined));
  assert.ok(!('failure' in report), JSON.stringify(report));
  return JSON.stringify(debtEntries(report));
}

Then(
  'the lanes {string} recombine to the report of one lane holding them all, and a combiner that flattens their statuses is refused',
  async function (lanes: string) {
    const repo = repository(this);
    let next = 0;
    const split = lanes
      .split(' | ')
      .map((lane) => lane.split(', ').map((kind) => verdict(String(next), kind, 10 + next++)));
    // The combiner reads of a lot its file and its scope only; the proof of its mutants is the judge's, not this one's.
    const lots = [{ file: KEPT, sourceSha256: '', whole: true, nativeMutants: 0, lines: [], mutants: [] }];
    const combined = await combineNative(repo.dir, split.map(laneReport), lots);
    const single = await combineNative(repo.dir, [laneReport(split.flat())], lots);
    const kinds = new Set(split.flat().map(({ status, static: mark }) => (mark ? 'static ' : '') + status));
    assert.deepEqual([...kinds].sort(), [
      'Ignored',
      'Killed',
      'NoCoverage',
      'Survived',
      'static Killed',
      'static Survived',
    ]);
    // The identity the full pass rests on: the same verdicts, the same registry, whatever lanes held them.
    const identical = (candidate: typeof combined) => {
      assert.deepEqual(verdicts(candidate), verdicts(single));
      assert.equal(registryOf(candidate), registryOf(single));
    };
    identical(combined);
    assert.ok(JSON.parse(registryOf(combined)).length > 0);
    // A combiner that flattens the statuses of the lanes into one, or drops their static marks or their scenarios,
    // makes another report: the identity refuses each.
    const flatten = (change: (mutant: Record<string, unknown>) => Record<string, unknown>) => ({
      ...combined,
      files: {
        [KEPT]: {
          ...combined.files[KEPT]!,
          mutants: combined.files[KEPT]!.mutants.map((m) => change({ ...m })),
        },
      },
    });
    for (const change of [
      (m: Record<string, unknown>) => ({ ...m, status: 'Survived' }),
      (m: Record<string, unknown>) => ({ ...m, status: 'Killed' }),
      (m: Record<string, unknown>) => ({ ...m, static: false }),
      (m: Record<string, unknown>) => ({ ...m, killedBy: [] }),
      (m: Record<string, unknown>) => ({
        ...m,
        status: m['status'] === 'NoCoverage' ? 'Survived' : m['status'],
      }),
    ])
      assert.throws(() => identical(flatten(change) as unknown as typeof combined), assert.AssertionError);
  },
);

Then(
  'the lanes of the full pass are balanced on what each class of mutant costs, not on how many mutants they hold',
  function () {
    // One static mutant (no body encloses it), three spans of three covered mutants (each its own body), one ignored.
    const at = (line: number, mutatorName: string, ignored: string | null = null) => ({
      start: { line, column: 1 },
      end: { line, column: 20 },
      mutatorName,
      replacement: '""',
      ignored,
    });
    const lot = (file: string, mutants: Lot['mutants']): Lot => ({
      file,
      sourceSha256: 'fixture',
      whole: true,
      nativeMutants: mutants.length,
      lines: [],
      mutants,
    });
    const lots = [
      lot(
        'src/covered.mjs',
        [1, 2, 3].flatMap((line) => [
          at(line, 'BlockStatement'),
          at(line, 'StringLiteral'),
          at(line, 'ConditionalExpression'),
        ]),
      ),
      lot('src/ignored.mjs', [at(1, 'StringLiteral', 'équivalent : fixture')]),
      lot('src/static.mjs', [at(1, 'StringLiteral')]),
      lot('zz/probe.mjs', [at(1, 'StringLiteral')]),
    ];
    // Every term a millisecond but these: a lane costs five minutes before its dry run, a run of the whole suite a
    // little under six (the dry run, and the replay of an ignored mutant), a covered mutant a little over three, a
    // static one fifteen, the replay of a lane five before any verdict. One lane would take the hour, two are admitted.
    const throughput = parseThroughput(
      JSON.stringify({
        ...fixtureThroughput(3, 1),
        laneSetupMs: 300_000,
        suiteRun: { meanMs: 350_000, sdMs: 0 },
        coveredMs: 200_000,
        staticMs: 900_000,
        replaySetupMs: 300_000,
      }),
    );
    assert.ok(!('failure' in throughput), JSON.stringify(throughput));
    const { slices, loads } = planFullSlices({
      lots,
      canary: 'zz/probe.mjs',
      throughput,
      scenarios: 1,
      root: process.cwd(),
    });
    // By weight, heaviest first, each to the lightest lane: the static (15 minutes), the spans of covered mutants (10
    // each), then the ignored mutant (a little under 6). Counted by mutants, or weighed with what every lane pays, the
    // lanes differ.
    // Each lane also holds the canary, its static mutant included.
    assert.deepEqual(loads, [
      { covered: 6, statics: 1, ignored: 1 },
      { covered: 3, statics: 2, ignored: 0 },
    ]);
    assert.deepEqual(
      slices.map(({ lots: held }) => held.map(({ file, mutants }) => `${file} ${mutants.length}`)),
      [
        ['zz/probe.mjs 1', 'src/covered.mjs 6', 'src/ignored.mjs 1'],
        ['zz/probe.mjs 1', 'src/static.mjs 1', 'src/covered.mjs 3'],
      ],
    );
  },
);
