import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { After, type DataTable } from '@cucumber/cucumber';
import { committedSteps } from '../../src/committed-tree.js';
import { runStepCost, stepCostDependencies, type StepCostDependencies } from '../../src/step-cost-tool.js';
import {
  costRegister,
  type CostRegister,
  type CostResult,
  type PublishedPass,
  type ReflectionCost,
} from '../../src/step-series.js';
import { commitAllInFixture, gitBytesInFixture, gitInFixture } from '../git-fixture.js';
import { Given, INSTALLED_ROOT, ROOT, Then, When, stored, type SandboxWorld } from './helpers.js';
import { fixtureGit } from './pass-repository.js';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** A session of a table row: its cost (`null` for unknown) and its tokens `input/cacheCreation/cacheRead/output` or `-`. */
function session(cost: string, tokens: string | undefined) {
  const counts = tokens === undefined || tokens === '-' ? undefined : tokens.split('/').map(Number);
  return {
    role: 'build' as const,
    model: 'claude-sonnet-5-5',
    effort: 'medium' as const,
    completed: true,
    stopped: false,
    durationSeconds: 1,
    costUsd: cost === 'null' ? null : Number(cost),
    costByModel: {},
    ...(counts === undefined
      ? {}
      : {
          tokensByModel: {
            'claude-sonnet-5-5': {
              input: counts[0]!,
              cacheCreation: counts[1]!,
              cacheRead: counts[2]!,
              output: counts[3]!,
            },
          },
        }),
  };
}

Given('the published passes:', function (table: DataTable) {
  const passes = table.hashes().map((row): PublishedPass => {
    const tokens = row['tokens']!.split(' ');
    return {
      name: row['name']!,
      ...(row['after'] === '-'
        ? {}
        : {
            pass: {
              number: Number(row['number']),
              after: row['after']!,
              record_sha256: row['link'] === 'ok' ? sha256(row['after']!) : 'f'.repeat(64),
            },
          }),
      recordSha256: sha256(row['name']!),
      record: {
        outcome: row['outcome'] as 'passed' | 'refused',
        sessions: row['costs']!.split(' ').map((cost, index) => session(cost, tokens[index])),
      },
    };
  });
  this.state['passes'] = passes;
  this.state['reflections'] = [];
});

Given('the reflections cost {string}', function (given: string) {
  this.state['reflections'] =
    given === '-'
      ? []
      : given.split(' ').map((pair): ReflectionCost => {
          const [step, cost] = pair.split('=') as [string, string];
          return { step, costUsd: cost === 'null' ? null : Number(cost) };
        });
});

When('the cost register is computed', function () {
  this.state['costResult'] = costRegister(
    stored<PublishedPass[]>(this, 'passes'),
    stored<ReflectionCost[]>(this, 'reflections'),
  );
});

/** The register of a computation that succeeded. */
function register(world: SandboxWorld): CostRegister {
  const result = stored<CostResult>(world, 'costResult');
  assert.ok(result.ok, JSON.stringify(result));
  return result.register;
}

Then('the cost register is:', function (expected: string) {
  assert.deepEqual(register(this), JSON.parse(expected));
});

Then('the series {int} of the register is:', function (index: number, expected: string) {
  assert.deepEqual(register(this).series[index - 1], JSON.parse(expected));
});

Then('the series {int} of the register costs {string}', function (index: number, expected: string) {
  assert.equal(register(this).series[index - 1]!.costUsd, JSON.parse(expected));
});

Then(
  'the register gives the accepted {string}, the open {string} and all per accepted {string}',
  function (accepted: string, open: string, all: string) {
    const { accepted: gotAccepted, open: gotOpen, allPerAccepted } = register(this);
    assert.deepEqual(gotAccepted, JSON.parse(accepted));
    assert.deepEqual(gotOpen, JSON.parse(open));
    assert.equal(allPerAccepted, JSON.parse(all));
  },
);

Then('the series of the register are {string}', function (expected: string) {
  assert.equal(
    register(this)
      .series.map(({ steps }) => steps.join(' '))
      .join(', '),
    expected,
  );
});

Then(
  'the cost register is refused with {string} for the step {string}',
  function (code: string, step: string) {
    assert.deepEqual(stored<CostResult>(this, 'costResult'), { ok: false, code, step });
  },
);

// --- the command, on the commit of the installed checkout and on temporary repositories ------------------------------

interface CostRun {
  deps: StepCostDependencies;
  stdout: PassThrough;
  stderr: PassThrough;
}

/** The real dependencies, with streams the scenario reads. */
function costRun(argv: readonly string[], cwd: string): CostRun {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const deps = stepCostDependencies({
    argv: ['node', 'step-cost.ts', ...argv],
    cwd: () => cwd,
    stdout,
    stderr,
  });
  return { deps, stdout, stderr };
}

// The commit of the installed checkout: Stryker's copy of the sources has no git history.
Given('the committed folders of steps\\/ started before {string}', function (before: string) {
  const run = costRun([INSTALLED_ROOT], INSTALLED_ROOT);
  const all = run.deps.committed;
  // The tree of the commit without the folders of the steps started from `before` on.
  const committed: StepCostDependencies['committed'] = (root) => {
    const tree = all(root);
    const late = new Set(
      committedSteps(tree)
        .filter(({ record }) => (JSON.parse(record!) as { startedAt: string }).startedAt >= before)
        .map(({ name }) => name),
    );
    const entries = tree.entries.filter(
      ({ path }) => !(path.startsWith('steps/') && late.has(path.split('/')[1]!)),
    );
    return { entries, bytes: (chosen) => tree.bytes(chosen) };
  };
  this.state['costRun'] = { ...run, deps: { ...run.deps, committed } };
});

Given('the committed folders of steps\\/', function () {
  this.state['costRun'] = costRun([INSTALLED_ROOT], INSTALLED_ROOT);
});

When('I run the cost register of the repository', function () {
  const run = stored<CostRun>(this, 'costRun');
  this.state['costExit'] = runStepCost(run.deps);
});

/** What a stream received. */
const read = (stream: PassThrough): string => (stream.read() as Buffer | null)?.toString() ?? '';

/** The one JSON line printed. */
function printed(world: SandboxWorld): CostRegister {
  if (world.state['printed'] === undefined) {
    const text = read(stored<CostRun>(world, 'costRun').stdout);
    assert.ok(text.endsWith('\n') && !text.slice(0, -1).includes('\n'), text);
    world.state['printed'] = JSON.parse(text) as CostRegister;
  }
  return world.state['printed'] as CostRegister;
}

Then('the cost command exits with 0 and writes nothing on its error output', function () {
  assert.equal(read(stored<CostRun>(this, 'costRun').stderr), '');
  assert.equal(stored<number>(this, 'costExit'), 0);
});

Then(
  'the printed register has {int} records, {int} accepted series and {int} open series, each of one pass',
  function (records: number, accepted: number, open: number) {
    const got = printed(this);
    assert.deepEqual([got.records, got.accepted.count, got.open.count], [records, accepted, open]);
    assert.ok(got.series.every(({ steps }) => steps.length === 1));
  },
);

Then(
  'the printed register has {int} records, {int} accepted series and {int} open series',
  function (records: number, accepted: number, open: number) {
    const got = printed(this);
    assert.deepEqual([got.records, got.accepted.count, got.open.count], [records, accepted, open]);
  },
);

Then(
  'the printed register rounds to {string} accepted, {string} open, {string} per accepted Step and {string} over all per accepted Step',
  function (accepted: string, open: string, perStep: string, all: string) {
    const got = printed(this);
    assert.deepEqual(
      [got.accepted.costUsd, got.open.costUsd, got.accepted.perStep, got.allPerAccepted].map((value) =>
        value!.toFixed(2),
      ),
      [accepted, open, perStep, all],
    );
  },
);

Then('no series of the printed register knows its tokens', function () {
  assert.ok(
    printed(this).series.every(({ tokens, cacheReadShare }) => tokens === null && cacheReadShare === null),
  );
});

Then(
  'the printed register holds every committed step once, and its sums are those of their sessions and reflections',
  function () {
    const got = printed(this);
    // What the commit of HEAD holds, by the git of the scenario, never by the reader under test.
    const show = (path: string): string => gitInFixture(INSTALLED_ROOT, ['show', `HEAD:${path}`]);
    const names = gitInFixture(INSTALLED_ROOT, ['ls-tree', '-r', '--name-only', 'HEAD', 'steps/'])
      .split('\n')
      .filter((line) => /^steps\/[^/]+\/record\.json$/.test(line))
      .map((path) => path.split('/')[1]!)
      .sort();
    assert.deepEqual(got.series.flatMap(({ steps }) => steps).sort(), names);
    // An unknown cost (an OpenAI build, a session without a result) makes the total unknown: `null`, as the command says.
    let total: number | null = 0;
    let passed = 0;
    const add = (cost: number | null) => {
      total = total === null || cost === null ? null : total + cost;
    };
    for (const name of names) {
      const record = JSON.parse(show(`steps/${name}/record.json`)) as {
        outcome: string;
        sessions: { costUsd: number | null }[];
      };
      if (record.outcome === 'passed') passed += 1;
      for (const { costUsd } of record.sessions) add(costUsd);
    }
    const base = JSON.parse(show('reflection/errors.json')) as {
      provenance: { costUsd: number | null }[];
    };
    for (const { costUsd } of base.provenance) add(costUsd);
    assert.equal(got.records, names.length);
    assert.equal(got.accepted.count, passed);
    const known = total as number | null;
    if (known === null) {
      assert.ok(got.accepted.costUsd === null || got.open.costUsd === null);
      assert.equal(got.allPerAccepted, null);
    } else {
      // The order of the additions differs from the command's: the sums agree to a nanodollar.
      assert.ok(Math.abs(got.accepted.costUsd! + got.open.costUsd! - known) < 1e-9);
      assert.ok(Math.abs(got.allPerAccepted! - known / passed) < 1e-9);
    }
  },
);

// --- temporary repositories --------------------------------------------------------------------------------------

const DIGEST = 'a'.repeat(64);

/** A step.json the schema accepts, with the `pass` it is given. */
const stepFile = (pass?: object): string =>
  `${JSON.stringify({ build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 60 }, ...(pass ? { pass } : {}) }, null, 2)}\n`;

/** A record.json the schema accepts, of one build session that cost 1. */
const recordFile = (name: string, outcome: string): string =>
  `${JSON.stringify(
    {
      step: name,
      startedAt: '2026-12-01T00:00:00.000Z',
      tree: { commit: 'b'.repeat(40), tree: 'c'.repeat(40), clean: true },
      inputs: { 'brief.md': DIGEST, 'step.json': DIGEST },
      launcher: { 'code.json': DIGEST },
      sessions: [
        {
          role: 'build',
          model: 'claude-sonnet-5-5',
          effort: 'medium',
          completed: true,
          stopped: false,
          durationSeconds: 1,
          costUsd: 1,
          costByModel: { 'claude-sonnet-5-5': 1 },
        },
      ],
      checks: [],
      reviews: [],
      outcome,
    },
    null,
    2,
  )}\n`;

function writeStep(root: string, name: string, outcome: string, pass?: object): void {
  mkdirSync(join(root, 'steps', name), { recursive: true });
  writeFileSync(join(root, 'steps', name, 'step.json'), stepFile(pass));
  writeFileSync(join(root, 'steps', name, 'record.json'), recordFile(name, outcome));
}

/** Commit at `path` a link whose blob is `text`: the index entry alone, as git records it; the disk is left as it is. */
function commitLink(root: string, path: string, text: string): void {
  const blob = gitBytesInFixture(root, ['hash-object', '-w', '--stdin'], Buffer.from(text)).toString().trim();
  fixtureGit(root, 'update-index', '--cacheinfo', `120000,${blob},${path}`);
  fixtureGit(root, 'commit', '-q', '-m', `${path} as a link`);
}

After(function (this: SandboxWorld) {
  const root = this.state['costRoot'] as string | undefined;
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

/** The base of errors of the checkout, the one a temporary repository commits. */
const BASE = readFileSync(join(ROOT, 'reflection', 'errors.json'), 'utf8');

/** A repository whose one commit holds the passes and the base of errors of the checkout. */
function costRepository(world: SandboxWorld, write: (root: string) => void): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-cost-')));
  world.state['costRoot'] = root;
  fixtureGit(root, 'init', '-q');
  write(root);
  mkdirSync(join(root, 'reflection'));
  writeFileSync(join(root, 'reflection', 'errors.json'), BASE);
  commitAllInFixture(root, 'passes');
}

Given('a repository whose steps\\/ holds the passes {string}', function (passes: string) {
  costRepository(this, (root) => {
    for (const pair of passes.split(' ')) {
      const [name, outcome] = pair.split('=') as [string, string];
      writeStep(root, name, outcome);
    }
  });
});

Given(
  'a repository whose commit holds the folders {string}, each without its record',
  function (folders: string) {
    costRepository(this, (root) => {
      for (const name of folders.split(' ')) {
        mkdirSync(join(root, 'steps', name), { recursive: true });
        writeFileSync(join(root, 'steps', name, 'step.json'), stepFile());
      }
    });
  },
);

Given('that repository commits the review paths {string}', function (paths: string) {
  const root = stored<string>(this, 'costRoot');
  for (const path of paths.split(' ')) {
    const [name, file] = path.split('/');
    const folder = join(root, 'steps', '_review', name!);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, file!), path);
  }
  commitAllInFixture(root, 'review');
});

/** A defect, committed: what the disk then holds is the commit, except where the defect says otherwise. */
Given('that repository is broken with {}', function (defect: string) {
  const root = stored<string>(this, 'costRoot');
  const replaced = /^(.+) replaced by "(.*)"$/.exec(defect);
  const bytes = /^(.+) replaced by bytes ([0-9a-f]+)$/.exec(defect);
  if (defect === 'nothing') return;
  if (defect === 'no repository') {
    rmSync(join(root, '.git'), { recursive: true });
    return;
  }
  if (defect === 'steps/ removed from the commit alone') {
    fixtureGit(root, 'rm', '-r', '-q', '--cached', 'steps');
    fixtureGit(root, 'commit', '-q', '-m', 'steps/ removed from the commit');
    return;
  }
  if (defect === 'steps/b/record.json as a link whose blob is a valid record') {
    commitLink(root, 'steps/b/record.json', recordFile('b', 'passed'));
    return;
  }
  if (defect === 'reflection/errors.json as a link whose blob is a valid base') {
    commitLink(root, 'reflection/errors.json', BASE);
    return;
  }
  if (bytes !== null) writeFileSync(join(root, bytes[1]!), Buffer.from(bytes[2]!, 'hex'));
  else if (defect.endsWith(' removed'))
    rmSync(join(root, defect.slice(0, -' removed'.length)), { recursive: true });
  else if (replaced !== null) writeFileSync(join(root, replaced[1]!), replaced[2]!);
  else if (defect === 'the record of a copied into steps/b')
    copyFileSync(join(root, 'steps', 'a', 'record.json'), join(root, 'steps', 'b', 'record.json'));
  else if (defect === 'a pass c after a citing another record')
    writeStep(root, 'c', 'passed', {
      number: 2,
      after: 'a',
      record_sha256: 'f'.repeat(64),
      brief_bytes: 1,
      refused: [{ step: 'a', stage: 0, open: 1, cost_usd: 0.5 }],
    });
  else if (defect === 'a file steps/x') writeFileSync(join(root, 'steps', 'x'), '');
  else assert.fail(defect);
  commitAllInFixture(root, defect);
});

Given('the cost command has printed the register of that repository', function () {
  const root = stored<string>(this, 'costRoot');
  const run = costRun([root], root);
  assert.equal(runStepCost(run.deps), 0);
  this.state['costBefore'] = read(run.stdout);
});

/** A change of the disk or of the index, never committed. */
When('that repository then has {}, not committed', function (state: string) {
  const root = stored<string>(this, 'costRoot');
  const steps = join(root, 'steps');
  const changes: Record<string, () => void> = {
    'a folder steps/.c.publishing-Ab12Cd holding a step.json alone': () => {
      mkdirSync(join(steps, '.c.publishing-Ab12Cd'));
      writeFileSync(join(steps, '.c.publishing-Ab12Cd', 'step.json'), stepFile());
    },
    'a folder steps/c holding a passed pass': () => writeStep(root, 'c', 'passed'),
    'a file steps/.DS_Store': () => writeFileSync(join(steps, '.DS_Store'), ''),
    'steps/b/record.json rewritten as a refused record': () =>
      writeFileSync(join(steps, 'b', 'record.json'), recordFile('b', 'refused')),
    'steps/ removed': () => rmSync(steps, { recursive: true }),
    'a folder steps/c holding a passed pass, staged': () => {
      writeStep(root, 'c', 'passed');
      fixtureGit(root, 'add', 'steps/c');
    },
    'reflection/errors.json rewritten as "{}"': () =>
      writeFileSync(join(root, 'reflection', 'errors.json'), '{}'),
  };
  assert.ok(changes[state], state);
  changes[state]!();
});

When('I run the cost command in that repository with the arguments {string}', function (given: string) {
  const root = stored<string>(this, 'costRoot');
  const argv = given === '' ? [] : given.split(' ').map((arg) => (arg === '<root>' ? root : arg));
  const run = costRun(argv, root);
  this.state['costRun'] = run;
  this.state['costExit'] = runStepCost(run.deps);
});

Then(
  'the cost command prints the same register again, exits with 0 and writes nothing on its error output',
  function () {
    const run = stored<CostRun>(this, 'costRun');
    assert.equal(read(run.stderr), '');
    assert.equal(stored<number>(this, 'costExit'), 0);
    const before = stored<string>(this, 'costBefore');
    assert.equal(read(run.stdout), before);
    assert.equal((JSON.parse(before) as CostRegister).records, 2);
  },
);

Then(
  'the cost command exits with 2, prints nothing and writes on its error output {string}',
  function (expected: string) {
    const run = stored<CostRun>(this, 'costRun');
    assert.equal(read(run.stdout), '');
    assert.equal(read(run.stderr), `${expected}\n`);
    assert.equal(stored<number>(this, 'costExit'), 2);
  },
);
