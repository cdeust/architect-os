import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CALLER, download, producer, providerFixture, RUN } from './hosted-download.js';
import { ROOT, Then } from './helpers.js';
import type { ArchitectWorld } from '../support/world.js';

type Row = { name: string; run_attempt?: number };
const upTo = (count: number) => JSON.stringify(Array.from({ length: count }, (_, i) => i + 1));
/** The job and the artifact of one producer, whatever the attempt that ran it. */
const of = (kind: string, number: number) => (name: string) =>
  name === producer(kind, number) || new RegExp(`^gate-${kind}-linux-[0-9]+-${number}$`).test(name);

function runReader(
  world: ArchitectWorld,
  dir: string,
  provider: ReturnType<typeof providerFixture>,
  plan: string | null,
  args: readonly string[],
) {
  const root = join(dir, 'runtime');
  mkdirSync(root);
  writeFileSync(
    join(root, '.architect-os-runtime-root'),
    'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
  );
  const admitted = world.admitFixture(root);
  const reports = join(admitted.ARCHITECT_OS_RUN_DIR!, 'reports');
  mkdirSync(reports, { recursive: true });
  if (plan !== null) writeFileSync(join(reports, 'mutation-plan.json'), plan + '\n');
  const output = join(dir, 'output');
  const result = spawnSync('/bin/sh', [join(ROOT, 'tools/test-gate/fetch-ci-artifacts.sh'), ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...admitted, ...provider, GITHUB_OUTPUT: output },
  });
  /** The names of the artifacts it chose, or null when it refused, which leaves nothing for the steps after it. */
  const chosen = (): string[] | null => {
    if (result.status !== 0) {
      assert.ok(!existsSync(output));
      assert.ok(!existsSync(join(reports, 'downloads.json')));
      return null;
    }
    const uploaded = JSON.parse(readFileSync(provider.ARTIFACTS, 'utf8')) as { id: number; name: string }[];
    const ids = /^ids=(.+)$/m.exec(readFileSync(output, 'utf8'))![1]!.split(',');
    const names = ids.map((id) => uploaded.find((one) => String(one.id) === id)!.name);
    const { artifacts } = JSON.parse(readFileSync(join(reports, 'downloads.json'), 'utf8')) as {
      artifacts: Row[];
    };
    assert.deepEqual(
      artifacts.map(({ name }) => name),
      names,
    );
    return names;
  };
  return { result, chosen };
}

/** What a run of the fixture holds that its own plan does not, or the other way round, by the situation. */
type Situation = {
  jobs?: (rows: Row[]) => Row[];
  artifacts?: (rows: Row[]) => Row[];
  plan?: string | null;
  units?: string;
  /** How many producers of each kind it chooses; none when it refuses. */
  chosen?: Record<keyof typeof RUN, number>;
};
const plan = (jobs: Record<string, unknown>) =>
  JSON.stringify({ jobs: { suite: RUN.cucumber, first: RUN.first, lanes: RUN.lane, ...jobs } });
const without = (kind: string, number: number) => (rows: Row[]) =>
  rows.filter(({ name }) => !of(kind, number)(name));
const added = (name: string) => (rows: Row[]) => [...rows, { ...rows[5]!, id: 30000, name }];
/** A producer of the first attempt, that « Re-run all jobs » left there: the run of the fixture is at its second. */
const earlier = (kind: string, number: number | string) => (rows: Row[]) => [
  ...rows,
  {
    ...rows.find(({ run_attempt }) => run_attempt === 1)!,
    id: 30000,
    name: producer(kind, number),
  },
];
const renamed = (rename: (name: string) => string) => (rows: Row[]) =>
  rows.map((row) => ({ ...row, name: rename(row.name) }));
const noUnit = (rows: Row[]) => without('unit', 2)(without('unit', 1)(rows));
const SITUATIONS: Record<string, Situation> = {
  'the plan the run followed': { chosen: RUN },
  'a run that started fewer lanes, the plan being its lanes': {
    jobs: without('lane', 16),
    artifacts: without('lane', 16),
    plan: plan({ lanes: 15 }),
    chosen: { ...RUN, lane: 15 },
  },
  'a run whose units GitHub skipped': {
    // GitHub reports the matrix that did not start as one job, whose name keeps the expression of its number.
    jobs: (rows) => [
      ...noUnit(rows),
      {
        ...rows[5]!,
        id: 30000,
        name: CALLER + 'gate-linux-unit-${{ matrix.unit }}',
        conclusion: 'skipped',
        steps: [],
      },
    ],
    artifacts: noUnit,
    units: '[1]',
  },
  'a plan of fewer lanes than the run started': { plan: plan({ lanes: 15 }) },
  'a plan of more lanes than the run started': { plan: plan({ lanes: 17 }) },
  'a plan of fewer Cucumber shards than the run started': { plan: plan({ suite: 1 }) },
  'a plan of fewer parts of the first run than the run started': { plan: plan({ first: 2 }) },
  'fewer units announced than the run started': { units: '[1]' },
  'more units announced than the run started': { units: '[1,2,3]' },
  'no unit announced by a run that started two': { units: '[]' },
  'units announced that skip one': { units: '[2]' },
  'units announced that are no list': { units: '2' },
  'more units announced than a matrix holds': { units: upTo(257) },
  // The lanes ran again and left less: the unit that this attempt does not have is still a job of the first one.
  'an earlier attempt that had one unit more, and its artifact': {
    jobs: earlier('unit', 3),
    artifacts: added('gate-unit-linux-1-3'),
    chosen: RUN,
  },
  'an earlier attempt that had one unit more, whose artifact is gone': {
    jobs: earlier('unit', 3),
    chosen: RUN,
  },
  'an earlier attempt that had one lane more': { jobs: earlier('lane', 17) },
  'an artifact of one lane more, from an earlier attempt': { artifacts: added('gate-lane-linux-1-17') },
  'an earlier attempt with a unit under a number no plan gives': { jobs: earlier('unit', '03') },
  'an artifact of one unit more, from this attempt': { artifacts: added('gate-unit-linux-2-3') },
  'an artifact of one unit more, from an attempt to come': { artifacts: added('gate-unit-linux-3-3') },
  'an artifact of a unit, from an earlier attempt, under a number no plan gives': {
    artifacts: added('gate-unit-linux-1-x'),
  },
  'an artifact of a lane outside the plan, without its job': {
    jobs: without('lane', 16),
    plan: plan({ lanes: 15 }),
  },
  'a job of a lane outside the plan, without its artifact': {
    artifacts: without('lane', 16),
    plan: plan({ lanes: 15 }),
  },
  'a job under a number no plan gives': { jobs: added(producer('lane', '01')) },
  'an artifact under a number no plan gives': { artifacts: added('gate-unit-linux-2-x') },
  'a planned producer that GitHub skipped': {
    jobs: (rows) => rows.map((row) => (of('lane', 16)(row.name) ? { ...row, conclusion: 'skipped' } : row)),
  },
  'an artifact that is expired': {
    artifacts: (rows) => rows.map((row) => (of('lane', 16)(row.name) ? { ...row, expired: true } : row)),
  },
  // The producers are jobs of gate-run.yml, named under the job that calls it: the same jobs under another name are
  // not the producers of the gate.
  'a run whose producers are jobs of the entry itself': {
    jobs: renamed((name) => name.slice(CALLER.length)),
  },
  'a run whose producers are under another calling job': {
    jobs: renamed((name) => 'other / ' + name.slice(CALLER.length)),
  },
  'a run whose Cucumber producers alone are jobs of the entry itself': {
    jobs: renamed((name) =>
      name.startsWith(CALLER + 'gate-linux-cucumber-') ? name.slice(CALLER.length) : name,
    ),
  },
  'no plan': { plan: null },
  'a plan without lanes': { plan: plan({ lanes: 0 }) },
  'a plan whose lanes are a list': { plan: plan({ lanes: [1, 2] }) },
  'a plan of a lane and a half': { plan: plan({ lanes: 1.5 }) },
  'a plan that does not count the first run': { plan: '{"jobs":{"suite":2,"lanes":16}}' },
  'a plan larger than a matrix': { plan: plan({ lanes: 257 }) },
};

/**
 * The run of the fixture holds the jobs and the artifacts of two Cucumber shards, three parts of the first run,
 * sixteen lanes and two units (features/steps/hosted-download.ts). The judge reads them with the plan it derived,
 * written where `hosted-gate plan` leaves it, and the units the job before it announced.
 */
Then('the judge chooses the producers of its own plan alone, for {string}', function (situation: string) {
  const { jobs, artifacts, plan: own = plan({}), units = '[1,2]', chosen } = SITUATIONS[situation]!;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-plan-download-')));
  try {
    const provider = providerFixture(dir);
    const edit = (file: string, change: (rows: Row[]) => Row[] = (rows) => rows) =>
      writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf8')) as Row[])));
    edit(provider.JOBS, jobs);
    edit(provider.ARTIFACTS, artifacts);
    const read = runReader(this, dir, provider, own, ['judge', units]);
    if (chosen === undefined) assert.notEqual(read.result.status, 0);
    else assert.equal(read.result.status, 0, read.result.stderr);
    const expected = Object.entries(chosen ?? {}).flatMap(([kind, count]) =>
      Array.from(
        { length: count },
        (_, i) => `gate-${kind}-linux-${kind === 'lane' && i === 0 ? 1 : 2}-${i + 1}`,
      ),
    );
    assert.deepEqual(read.chosen(), chosen === undefined ? null : expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then('the choice of the artifacts to read refuses {string}', function (words: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-plan-words-')));
  try {
    const read = runReader(this, dir, providerFixture(dir), plan({}), words === '' ? [] : words.split(' '));
    assert.equal(read.result.status, 1);
    assert.match(read.result.stderr, /^expected first, lanes or judge <units>$/m);
    assert.equal(read.chosen(), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then(
  'the Gate reader sees {string} for {string} and {string} its evidence',
  function (situation: string, source: string, outcome: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-rest-pages-')));
    try {
      const provider = providerFixture(dir);
      type Evidence = {
        id: number;
        name: string;
        run_attempt?: number;
        status?: string;
        conclusion?: string | null;
      };
      const read = (file: string): Evidence[] => JSON.parse(readFileSync(file, 'utf8'));
      const jobs = read(provider.JOBS);
      const artifacts = read(provider.ARTIFACTS);
      const planned = ({ name }: Evidence) =>
        ['cucumber', 'first', 'lane', 'unit'].some((k) => of(k, 1)(name));
      writeFileSync(provider.JOBS, JSON.stringify(jobs.filter(planned)));
      writeFileSync(provider.ARTIFACTS, JSON.stringify(artifacts.filter(planned)));
      const key = source === 'run artifacts' ? 'artifacts' : 'jobs';
      const attempt = source === 'historical jobs' ? 1 : 2;
      const cutting = source === 'current jobs of the lanes';
      const targetName = producer('lane', 1);
      const rows =
        key === 'artifacts'
          ? read(provider.ARTIFACTS)
          : read(provider.JOBS).filter((row) => row.run_attempt === attempt);
      // The REST endpoint returns up to 100 entries per page and the full collection count on each.
      const sample = key === 'jobs' ? jobs[0]! : artifacts[0]!;
      while (rows.length <= 100) {
        const i = rows.length;
        rows.push({
          ...sample,
          id: 40000 + i,
          name: 'other-' + i,
          ...(key === 'jobs' ? { run_attempt: attempt } : {}),
        });
      }
      // On a complete list, place the first producer on the last page so the judge must read both.
      if (situation === 'complete pages') rows.push(rows.shift()!);
      const pages = [
        { total_count: rows.length, [key]: rows.slice(0, 100) },
        { total_count: rows.length, [key]: rows.slice(100) },
      ];
      // What the collection answers on its first reads, when it settles after them.
      let unsettled: { reads: number; pages: unknown } | null = null;
      switch (situation) {
        case 'complete pages':
          break;
        case 'a total above its rows on the first three reads':
          unsettled = { reads: 3, pages: pages.map((page) => ({ ...page, total_count: rows.length + 1 })) };
          break;
        case 'a producer still in progress on the first three reads': {
          const lagging = rows.map((row) =>
            row.name === targetName ? { ...row, status: 'in_progress', conclusion: null } : row,
          );
          unsettled = {
            reads: 3,
            pages: [
              { total_count: lagging.length, [key]: lagging.slice(0, 100) },
              { total_count: lagging.length, [key]: lagging.slice(100) },
            ],
          };
          break;
        }
        case 'a producer still in progress on every read': {
          const target = rows.find((row) => row.name === targetName)!;
          target.status = 'in_progress';
          target.conclusion = null;
          break;
        }
        case 'a producer that completed in failure': {
          const target = rows.find((row) => row.name === targetName)!;
          target.status = 'completed';
          target.conclusion = 'failure';
          break;
        }
        case 'a repeated ID across pages on the first three reads':
          unsettled = {
            reads: 3,
            pages: [pages[0], { ...pages[1], [key]: [rows[0], ...rows.slice(101)] }],
          };
          break;
        case 'an omitted outside-plan entry':
          rows[100]!.name = key === 'jobs' ? producer('lane', 2) : 'gate-lane-linux-1-2';
          pages.pop(); // The outside-plan entry occupied the missing last page.
          break;
        case 'a missing total':
          Reflect.deleteProperty(pages[0]!, 'total_count');
          break;
        case 'a different total on the second page':
          pages[1]!.total_count--;
          break;
        case 'a repeated ID across pages':
          rows[100]!.id = rows[0]!.id;
          break;
        case 'a fractional ID on an unrelated entry':
          rows[100]!.id = 99.5;
          break;
        case 'a zero ID on an unrelated entry':
          rows[100]!.id = 0;
          break;
        case 'no pages':
          pages.length = 0;
          break;
        default:
          throw new Error(situation);
      }
      const scope = key === 'jobs' ? 'attempt-' + attempt : key;
      writeFileSync(
        provider.PAGES,
        JSON.stringify({
          [scope]: pages,
          ...(unsettled === null ? {} : { unsettled: { [scope]: unsettled } }),
        }),
      );
      const read1 = JSON.stringify({ jobs: { suite: 1, first: 1, lanes: 1 } });
      const { result, chosen } = runReader(
        this,
        dir,
        provider,
        read1,
        cutting ? ['lanes'] : ['judge', '[1]'],
      );
      // An inconsistent collection or a pending expected producer is read at most four times. A terminal
      // failure is refused immediately; neither the terminal nor the exhausted outcome chooses an artifact.
      const fourth = outcome.endsWith(' on the fourth read');
      assert.equal(
        existsSync(provider.PAUSES) ? readFileSync(provider.PAUSES, 'utf8') : '',
        fourth ? '3\n3\n3\n' : '',
        result.stderr,
      );
      assert.equal(readFileSync(provider.PAGES + '.' + scope, 'utf8'), fourth ? '4' : '1');
      const names = chosen();
      if (outcome.startsWith('chooses')) {
        const lane = 'gate-lane-linux-1-1';
        const all = ['gate-cucumber-linux-2-1', 'gate-first-linux-2-1', lane, 'gate-unit-linux-2-1'];
        assert.deepEqual(names, cutting ? [lane] : all, result.stderr);
      } else {
        assert.notEqual(result.status, 0, source + ': ' + situation);
        if (situation === 'a producer still in progress on every read') {
          const expected = 'producer still pending after four reads: ' + targetName;
          assert.ok(result.stderr.split('\n').includes(expected), result.stderr);
        } else if (situation === 'a producer that completed in failure') {
          assert.ok(result.stderr.split('\n').includes('producer failed: ' + targetName), result.stderr);
        } else {
          assert.match(result.stderr, new RegExp('(invalid pages for |incomplete or invalid )' + key));
        }
        assert.equal(names, null);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

/** `report-files.mjs` in an admitted hosted run under `dir`, with the reports of that run and a fresh output. */
function reportFiles(dir: string, admit: (root: string) => NodeJS.ProcessEnv) {
  const root = join(dir, 'runtime');
  mkdirSync(root);
  writeFileSync(
    join(root, '.architect-os-runtime-root'),
    'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
  );
  const admitted = admit(root);
  const reports = join(admitted.ARCHITECT_OS_RUN_DIR!, 'reports');
  mkdirSync(reports, { recursive: true });
  const output = join(dir, 'output');
  const run = (command: string) => {
    rmSync(output, { force: true });
    return spawnSync(process.execPath, [join(ROOT, 'tools/test-gate/report-files.mjs'), command], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...admitted, PATH: process.env['PATH'], GITHUB_OUTPUT: output },
    });
  };
  return { run, reports, output };
}

Then('the announcement {string} gives the matrices {string}', function (jobs: string, given: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-plan-announce-')));
  try {
    const { run, reports, output } = reportFiles(dir, (root) => this.admitFixture(root));
    const lists = jobs.split(', ').map((one) => one.split('=') as [string, string]);
    if (jobs !== '')
      writeFileSync(join(reports, 'gate-jobs.json'), JSON.stringify(Object.fromEntries(lists)));
    const announced = run('announce');
    if (given === 'nothing') {
      assert.notEqual(announced.status, 0);
      assert.ok(!existsSync(output));
    } else {
      assert.equal(announced.status, 0, announced.stderr);
      assert.equal(readFileSync(output, 'utf8'), given.split(', ').join('\n') + '\n');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const HEAD = 'a'.repeat(40);
/** What the download can leave that is not what the producers uploaded, by the name of the fault. */
const LEFT: Record<string, { fault: (reports: string) => void; refusal: RegExp }> = {
  'a file that is missing': {
    fault: (reports) => rmSync(join(reports, 'downloads/gate-lane-linux-2-2/found.json')),
    refusal: /GATE_DOWNLOAD_INCOMPLETE : gate-lane-linux-2-2 found\.json/,
  },
  'an artifact that is missing': {
    fault: (reports) => rmSync(join(reports, 'downloads/gate-lane-linux-2-2'), { recursive: true }),
    refusal: /GATE_DOWNLOAD_INCOMPLETE : gate-lane-linux-2-2 head/,
  },
  'a symbolic link': {
    fault: (reports) => {
      const file = join(reports, 'downloads/gate-lane-linux-2-2/found.json');
      rmSync(file);
      symlinkSync(join(reports, 'downloads.json'), file);
    },
    refusal: /GATE_DOWNLOAD_INCOMPLETE : gate-lane-linux-2-2 found\.json/,
  },
  'a file with a second name': {
    fault: (reports) =>
      linkSync(join(reports, 'downloads/gate-lane-linux-2-2/found.json'), join(reports, 'other')),
    refusal: /GATE_DOWNLOAD_INCOMPLETE : gate-lane-linux-2-2 found\.json/,
  },
  'the files of another commit': {
    fault: (reports) =>
      writeFileSync(join(reports, 'downloads/gate-lane-linux-2-2/head'), 'b'.repeat(40) + '\n'),
    refusal: /GATE_DOWNLOAD_HEAD : gate-lane-linux-2-2/,
  },
  'files already in their place': {
    fault: (reports) => mkdirSync(join(reports, 'lanes/2'), { recursive: true }),
    refusal: /GATE_DOWNLOAD_TWICE : lanes\/2/,
  },
};
/** The lanes of a run as fetch-ci-artifacts.sh lists them and as actions/download-artifact leaves them. */
function downloaded(reports: string, count: number): void {
  const artifacts = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: `gate-lane-linux-2-${i + 1}`,
  }));
  const listed = artifacts.map(({ name }, i) => ({
    name,
    target: `lanes/${i + 1}`,
    files: ['head', 'found.json', 'timings.json'],
  }));
  writeFileSync(join(reports, 'downloads.json'), JSON.stringify({ head: HEAD, artifacts: listed }));
  download(artifacts, artifacts.map(({ id }) => id).join(','), join(reports, 'downloads'));
}

Then('the files of {int} lane(s) go where the gate reads them', function (count: number) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-place-')));
  try {
    const { run, reports } = reportFiles(dir, (root) => this.admitFixture(root));
    downloaded(reports, count);
    const placed = run('place');
    assert.equal(placed.status, 0, placed.stderr);
    assert.deepEqual(readdirSync(reports), ['lanes']);
    for (let lane = 1; lane <= count; lane++) {
      assert.deepEqual(readdirSync(join(reports, `lanes/${lane}`)), ['found.json', 'head', 'timings.json']);
      assert.equal(
        readFileSync(join(reports, `lanes/${lane}/found.json`), 'utf8'),
        `gate-lane-linux-2-${lane}`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then('a download that left {} is refused before any file moves', function (fault: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-place-')));
  try {
    const { run, reports } = reportFiles(dir, (root) => this.admitFixture(root));
    downloaded(reports, 2);
    LEFT[fault]!.fault(reports);
    const refused = run('place');
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, LEFT[fault]!.refusal);
    assert.ok(existsSync(join(reports, 'downloads/gate-lane-linux-2-1/found.json')));
    assert.ok(!existsSync(join(reports, 'lanes/1')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
