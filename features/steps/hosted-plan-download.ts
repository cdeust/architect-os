import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import { CALLER, providerFixture } from './hosted-download.js';
import { ROOT, Then } from './helpers.js';
import type { ArchitectWorld } from '../support/world.js';

type Row = { name: string };
const lanesUpTo = (count: number) => JSON.stringify(Array.from({ length: count }, (_, i) => i + 1));
const ofLane = (lane: number) => (name: string) =>
  name === `${CALLER}gate-linux-lane-${lane} / mutation` ||
  name === `${CALLER}gate-linux-lane-${lane} / replay` ||
  new RegExp(`^gate-(mutation|replay)-linux-[0-9]+-${lane}$`).test(name);

function runReader(
  world: ArchitectWorld,
  dir: string,
  provider: ReturnType<typeof providerFixture>,
  plan: string | null,
  mutationLane?: number,
  scope?: string,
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
  if (plan !== null) writeFileSync(join(reports, 'mutation-lanes.json'), plan + '\n');
  const args = mutationLane === undefined ? [] : ['mutation', String(mutationLane)];
  const result = spawnSync('/bin/sh', [join(ROOT, 'tools/test-gate/fetch-ci-artifacts.sh'), ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...admitted, ...provider, ...(scope === undefined ? {} : { AOS_MUTATION_SCOPE: scope }) },
  });
  return { result, reports };
}

/**
 * The run of the fixture holds the jobs and the artifacts of sixteen lanes (features/steps/hosted-download.ts). The
 * judge downloads with the plan it derived, written where `hosted-gate lanes` leaves it.
 */
Then(
  'the Gate downloads the producers of the plan of the judge alone, for {string}',
  function (situation: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-plan-download-')));
    try {
      const provider = providerFixture(dir);
      const edit = (file: string, change: (rows: Row[]) => Row[]) =>
        writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf8')) as Row[])));
      let plan: string | null = lanesUpTo(16);
      let accepted = false;
      let downloaded = 16;
      let scope: string | undefined;
      // The run of the full pass (docs/design/journal/268.md): the lanes are the jobs of the matrix job
      // `mutation-full-lane-<n>` of mutation-full.yml, and no Cucumber producer runs.
      const fullPass = () => {
        edit(provider.JOBS, (rows) =>
          rows
            .filter(({ name }) => !name.startsWith(CALLER + 'gate-linux-cucumber-'))
            .map((row) => ({
              ...row,
              name: row.name.replace(CALLER + 'gate-linux-lane-', 'mutation-full-lane-'),
            })),
        );
        edit(provider.ARTIFACTS, (rows) =>
          rows.filter(({ name }) => !name.startsWith('gate-cucumber-linux-')),
        );
      };
      switch (situation) {
        case 'the plan the run followed':
          accepted = true;
          break;
        case 'a plan of fewer lanes than the run started':
          plan = lanesUpTo(15);
          break;
        case 'a plan of more lanes than the run started':
          plan = lanesUpTo(17);
          break;
        case 'a run that started fewer lanes, the plan being its lanes':
          edit(provider.JOBS, (rows) => rows.filter(({ name }) => !ofLane(16)(name)));
          edit(provider.ARTIFACTS, (rows) => rows.filter(({ name }) => !ofLane(16)(name)));
          plan = lanesUpTo(15);
          accepted = true;
          downloaded = 15;
          break;
        case 'an artifact of a lane outside the plan, without its job':
          edit(provider.JOBS, (rows) => rows.filter(({ name }) => !ofLane(16)(name)));
          plan = lanesUpTo(15);
          break;
        case 'a job of a lane outside the plan, without its artifact':
          edit(provider.ARTIFACTS, (rows) => rows.filter(({ name }) => !ofLane(16)(name)));
          plan = lanesUpTo(15);
          break;
        case 'a lane job under a name no plan gives':
          edit(provider.JOBS, (rows) => [
            ...rows,
            { ...rows[5]!, id: 30000, name: CALLER + 'gate-linux-lane-01 / mutation' },
          ]);
          break;
        case 'a lane artifact under a name no plan gives':
          edit(provider.ARTIFACTS, (rows) => [
            ...rows,
            { ...rows[5]!, id: 30000, name: 'gate-replay-linux-2-x' },
          ]);
          break;
        // The producers are jobs of gate-run.yml, named under the job that calls it: the same jobs under another
        // name are not the producers of the gate.
        case 'a run whose producers are jobs of the entry itself':
          edit(provider.JOBS, (rows) => rows.map((row) => ({ ...row, name: row.name.slice(CALLER.length) })));
          break;
        case 'a run whose producers are under another calling job':
          edit(provider.JOBS, (rows) =>
            rows.map((row) => ({ ...row, name: 'other / ' + row.name.slice(CALLER.length) })),
          );
          break;
        case 'a run whose Cucumber producers alone are jobs of the entry itself':
          edit(provider.JOBS, (rows) =>
            rows.map((row) =>
              row.name.startsWith(CALLER + 'gate-linux-cucumber-')
                ? { ...row, name: row.name.slice(CALLER.length) }
                : row,
            ),
          );
          break;
        case 'the full pass the run followed, under the scope full':
          fullPass();
          scope = 'full';
          accepted = true;
          break;
        case 'the gate of a change, under the scope diff':
          scope = 'diff';
          accepted = true;
          break;
        case 'a run of the full pass read under no scope':
          fullPass();
          break;
        case 'a run of the gate of a change read under the scope full':
          scope = 'full';
          break;
        case 'a run of the full pass whose lanes are under the calling job of the gate':
          fullPass();
          edit(provider.JOBS, (rows) =>
            rows.map((row) => ({
              ...row,
              name: row.name.replace('mutation-full-lane-', CALLER + 'mutation-full-lane-'),
            })),
          );
          scope = 'full';
          break;
        case 'a run of the full pass with a lane outside the plan':
          fullPass();
          plan = lanesUpTo(15);
          scope = 'full';
          break;
        case 'an empty scope':
          scope = '';
          break;
        case 'a scope in capitals':
          fullPass();
          scope = 'FULL';
          break;
        case 'no plan':
          plan = null;
          break;
        case 'an empty plan':
          plan = '[]';
          break;
        case 'a plan that skips a lane':
          plan = '[1,3]';
          break;
        case 'a plan that does not start at the first lane':
          plan = '[2,3]';
          break;
        case 'a plan that is no list':
          plan = '16';
          break;
        case 'a plan longer than a matrix':
          plan = lanesUpTo(257);
          break;
        default:
          throw new Error(situation);
      }
      const { result, reports } = runReader(this, dir, provider, plan, undefined, scope);
      const lane = (kind: string, number: number) => join(reports, kind + '-shards', String(number));
      if (accepted) {
        assert.equal(result.status, 0, result.stderr);
        for (let number = 1; number <= downloaded; number++) {
          assert.ok(existsSync(join(lane('mutation', number), 'mutation-inventory.json')));
          assert.ok(existsSync(join(lane('replay', number), 'replay.json')));
        }
        assert.ok(!existsSync(lane('mutation', downloaded + 1)));
        assert.ok(!existsSync(lane('replay', downloaded + 1)));
        // The full pass has no Cucumber producer; the gate of a change reads its two.
        assert.equal(existsSync(join(reports, 'cucumber-shards', '2', 'cucumber.ndjson')), scope !== 'full');
      } else {
        assert.notEqual(result.status, 0);
        // Refused before any download: no archive was asked for, and no lot was written.
        const calls = existsSync(provider.CALLS) ? readFileSync(provider.CALLS, 'utf8') : '';
        assert.ok(!calls.includes('/zip'));
        // A scope that is none of absent, diff or full is refused before any request at all.
        if (situation === 'an empty scope' || situation === 'a scope in capitals') assert.equal(calls, '');
        assert.ok(!existsSync(join(reports, 'mutation-shards')));
        assert.ok(!existsSync(join(reports, 'replay-shards')));
        assert.ok(!existsSync(join(reports, 'cucumber-shards')));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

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
      const planned = (row: Evidence) => row.name.includes('cucumber') || ofLane(1)(row.name);
      writeFileSync(provider.JOBS, JSON.stringify(jobs.filter(planned)));
      writeFileSync(provider.ARTIFACTS, JSON.stringify(artifacts.filter(planned)));
      const key = source === 'run artifacts' ? 'artifacts' : 'jobs';
      const attempt = source === 'historical jobs' ? 1 : 2;
      const mutationReader = source === 'current mutation lane jobs';
      const targetName = CALLER + 'gate-linux-lane-1 / ' + (mutationReader ? 'mutation' : 'replay');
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
          rows[100]!.name =
            key === 'jobs' ? CALLER + 'gate-linux-lane-2 / mutation' : 'gate-mutation-linux-1-2';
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
      const { result, reports } = mutationReader
        ? runReader(this, dir, provider, null, 1)
        : runReader(this, dir, provider, '[1]');
      // An inconsistent collection or a pending expected producer is read at most four times. A terminal
      // failure is refused immediately; neither the terminal nor the exhausted outcome starts a download.
      const fourth = outcome.endsWith(' on the fourth read');
      assert.equal(
        existsSync(provider.PAUSES) ? readFileSync(provider.PAUSES, 'utf8') : '',
        fourth ? '3\n3\n3\n' : '',
        result.stderr,
      );
      assert.equal(readFileSync(provider.PAGES + '.' + scope, 'utf8'), fourth ? '4' : '1');
      if (outcome.startsWith('downloads')) {
        assert.equal(result.status, 0, result.stderr);
        assert.ok(existsSync(join(reports, 'mutation-shards/1/mutation-inventory.json')));
        assert.equal(existsSync(join(reports, 'replay-shards/1/replay.json')), !mutationReader);
        if (mutationReader) {
          const selected = artifacts.filter((row) => row.name === 'gate-mutation-linux-2-1');
          assert.equal(selected.length, 1, 'the fixture must name one artifact for lane 1, attempt 2');
          const downloaded = readFileSync(provider.CALLS, 'utf8')
            .trimEnd()
            .split('\n')
            .flatMap((line) => (JSON.parse(line) as string[]).filter((arg) => arg.endsWith('/zip')));
          assert.deepEqual(downloaded, [`repos/fixture/repo/actions/artifacts/${selected[0]!.id}/zip`]);
        }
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
        assert.ok(!readFileSync(provider.CALLS, 'utf8').includes('/zip'));
        for (const kind of ['cucumber', 'mutation', 'replay'])
          assert.ok(!existsSync(join(reports, kind + '-shards')));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

/**
 * `report-files.mjs announce` in an admitted hosted run under `dir`: each call writes `text` as the plan of the lanes
 * (none when null) and runs the announce with a fresh output.
 */
function announcer(dir: string, admit: (root: string) => NodeJS.ProcessEnv) {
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
  const announce = (text: string | null) => {
    rmSync(output, { force: true });
    rmSync(join(reports, 'mutation-lanes.json'), { force: true });
    if (text !== null) writeFileSync(join(reports, 'mutation-lanes.json'), text);
    return spawnSync(process.execPath, [join(ROOT, 'tools/test-gate/report-files.mjs'), 'announce'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...admitted, PATH: process.env['PATH'], GITHUB_OUTPUT: output },
    });
  };
  return { announce, output, refusal: join(reports, 'mutation-full-refusal.json') };
}

Then(
  'the plan job announces the lanes {string} to its matrix and refuses {string}, and behind a refused full pass announces no lane and refuses {string}',
  function (lanes: string, refused: string, behindRefusal: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-plan-announce-')));
    try {
      const { announce, output, refusal } = announcer(dir, (root) => this.admitFixture(root));
      const accepted = announce(lanes + '\n');
      assert.equal(accepted.status, 0, accepted.stderr);
      assert.equal(readFileSync(output, 'utf8'), 'lanes=' + lanes + '\nrefused=no\n');
      for (const text of [
        ...refused.split(' | ').map((value) => value + '\n'),
        lanes,
        lanes + '\nx=1\n',
        null,
      ]) {
        const broken = announce(text);
        assert.notEqual(broken.status, 0, String(text));
        assert.ok(!existsSync(output), String(text));
      }
      // A full pass its estimate refused leaves its record beside an empty plan: the matrix starts no lane.
      writeFileSync(refusal, '{}');
      const none = announce('[]\n');
      assert.equal(none.status, 0, none.stderr);
      assert.equal(readFileSync(output, 'utf8'), 'lanes=[]\nrefused=yes\n');
      for (const text of behindRefusal.split(' | ').map((value) => value + '\n')) {
        const broken = announce(text);
        assert.notEqual(broken.status, 0, text);
        assert.ok(!existsSync(output), text);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
