import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { passStepName } from '@architect-os/contracts';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { create } from '../../packages/sandbox/features/steps/bound-run.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, stored, Then, When } from './helpers.js';

/** What one attempt of the job printed and how it ended (features/fixtures/hosted-passes.mjs). */
interface Ended {
  readonly status?: number;
  readonly refusal?: string;
  readonly started: string[];
  readonly found: boolean[];
  readonly said: { log: string[]; error: string[] };
  readonly build?: { step: string; start: string };
  readonly step?: string;
  readonly commit?: string;
}

/** The run on GitHub: its repository, what its attempts uploaded, and the runner of the attempt in progress. */
interface HostedBuild {
  readonly lab: string;
  readonly start: string;
  attempt: number;
  ended?: Ended;
}
const hosted = (world: ArchitectWorld) => stored<HostedBuild>(world, 'hosted build');
const STEP = 'change';
const uploaded = ({ lab }: HostedBuild, name: string) => join(lab, 'artifacts', name);
const names = (count: number) => Array.from({ length: count }, (_, n) => passStepName(STEP, n + 1));

/** A new machine at the path every runner of GitHub has, with a clone of the repository and nothing of the others. */
function newRunner({ lab, attempt }: HostedBuild): {
  job: string;
  temp: string;
  env: Record<string, string>;
} {
  const job = join(lab, 'job');
  rmSync(job, { recursive: true, force: true });
  mkdirSync(join(job, 'temp'), { recursive: true });
  gitInFixture(lab, ['clone', '-q', '--no-local', join(lab, 'origin'), join(job, 'checkout')]);
  const root = join(lab, 'job', 'root');
  // What `aos` prepares on a runner: the private state of the runs is under it.
  mkdirSync(join(root, 'state'), { recursive: true, mode: 0o700 });
  return { job, temp: join(job, 'temp'), env: create(root, `rAttem${attempt}`).env };
}

function play(
  build: HostedBuild,
  mode: 'build' | 'deliver',
  plays: readonly string[],
  prepare: string[],
): Ended {
  const { job, temp, env } = newRunner(build);
  for (const name of prepare)
    if (existsSync(uploaded(build, name)))
      cpSync(uploaded(build, name), join(temp, name === 'pause' ? 'paused-session' : name), {
        recursive: true,
      });
  const output = join(temp, 'output');
  const outputs = existsSync(uploaded(build, 'output'))
    ? readFileSync(uploaded(build, 'output'), 'utf8')
    : '';
  const [, sha = '', digest = ''] = /^build_sha=(.*)\nbundle_sha256=(.*)\n$/.exec(outputs) ?? [];
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-test-module-mocks',
      '--disable-warning=ExperimentalWarning',
      '--import',
      'tsx',
      'features/fixtures/hosted-passes.mjs',
      mode,
      job,
      JSON.stringify(plays),
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...env,
        RUNNER_TEMP: temp,
        STAGE: 'build',
        STEP,
        EXECUTION_SHA: build.start,
        STAGE_ATTEMPT: '1',
        GITHUB_RUN_ID: '7',
        GITHUB_RUN_ATTEMPT: String(build.attempt),
        GITHUB_TRIGGERING_ACTOR: 'github-actions[bot]',
        GITHUB_REPOSITORY: 'cdeust/architect-os',
        GITHUB_TOKEN: 'fixture-only',
        CLAUDE_CODE_OAUTH_TOKEN: 'fixture-subscription',
        ...(mode === 'build' ? { GITHUB_OUTPUT: output } : {}),
        BUILD_RESULT: 'success',
        BUILD_SHA: sha,
        BUNDLE_SHA256: digest,
      },
    },
  );
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  for (const name of ['pause', 'refused-build', 'candidate', 'output'])
    if (mode === 'build' && existsSync(join(temp, name)))
      cpSync(join(temp, name), uploaded(build, name), { recursive: true });
  return JSON.parse(run.stdout) as Ended;
}

Given('a hosted Build of the accepted Plan', function (this: ArchitectWorld) {
  const lab = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-passes-')));
  this.cleanups.push(() => rmSync(lab, { recursive: true, force: true }));
  const origin = join(lab, 'origin');
  mkdirSync(join(origin, 'src'), { recursive: true });
  gitInFixture(origin, ['init', '-q', '-b', 'main']);
  writeFileSync(join(origin, 'src', 'kept.ts'), 'export const kept = 1;\n');
  mkdirSync(join(origin, 'reflection'));
  const errorBase = { version: 1, reflected: [], provenance: [], entries: [] };
  writeFileSync(join(origin, 'reflection', 'errors.json'), JSON.stringify(errorBase, null, 2) + '\n');
  commitAllInFixture(origin, 'Reviewed Plan');
  const start = gitInFixture(origin, ['rev-parse', 'HEAD']).trim();
  this.state['hosted build'] = { lab, start, attempt: 0 } satisfies HostedBuild;
});

When('an attempt of its job plays {string}', function (this: ArchitectWorld, plays: string) {
  const build = hosted(this);
  build.attempt++;
  build.ended = play(build, 'build', plays.split(', '), ['pause']);
});

Then(
  'the attempt ends with {string} after the sessions {string}',
  function (this: ArchitectWorld, end: string, sessions: string) {
    const { ended } = hosted(this);
    assert.deepEqual(
      [ended?.refusal ?? String(ended?.status), ended?.started.join(', ')],
      [end, sessions],
      JSON.stringify(ended),
    );
  },
);

Then('the attempt says {string} to the program that runs jobs again', function (word: string) {
  assert.deepEqual(hosted(this).ended?.said.log, ['::notice title=Claude session failure::' + word]);
});

Then('the attempt says nothing to the program that runs jobs again', function () {
  assert.deepEqual(hosted(this).ended?.said.log, []);
});

Then('no candidate leaves the job', function () {
  for (const name of ['candidate', 'output']) assert.ok(!existsSync(uploaded(hosted(this), name)), name);
});

Then('the interrupted builder finds its work back', function () {
  assert.deepEqual(hosted(this).ended?.found, [true]);
});

Then('the job leaves to a person the {int} passes it refused', function (count: number) {
  const { lab } = hosted(this);
  const kept = join(uploaded(hosted(this), 'refused-build'), 'session');
  const reader = join(lab, 'reader');
  gitInFixture(lab, ['clone', '-q', '--no-local', join(lab, 'origin'), reader]);
  gitInFixture(reader, ['fetch', '-q', join(kept, 'work.bundle'), 'step/' + STEP]);
  for (const name of names(count)) {
    const record = JSON.parse(gitInFixture(reader, ['show', `FETCH_HEAD:steps/${name}/record.json`])) as {
      outcome: string;
      kept: { run: string; files: Record<string, string> };
    };
    assert.equal(record.outcome, 'refused');
    // The detail the record binds: the whole answer of the review, which the public commit only counts.
    for (const file of Object.keys(record.kept.files))
      assert.ok(existsSync(join(kept, 'steps', record.kept.run, name, file)), file);
  }
});

When('its candidate reaches the publisher with another verdict in its passes', function () {
  const states = join(uploaded(hosted(this), 'candidate'), 'passes', 'session', 'steps');
  const [run = ''] = readdirSync(states);
  const file = join(states, run, STEP, 'review.quality.verdict.json');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('Not what the Plan asks.', 'Accepted by its author.'),
  );
});

When('its candidate reaches the publisher with nothing of the pass it refused', function () {
  rmSync(join(uploaded(hosted(this), 'candidate'), 'passes'), { recursive: true });
});

Then('the publisher refuses it with {string}', function (code: string) {
  const { refusal, commit } = play(hosted(this), 'deliver', [], ['candidate']);
  assert.deepEqual([refusal, commit], [code, undefined]);
});

Then(
  'the publisher delivers the pass {int} of the Build, from the commit of the Plan',
  function (count: number) {
    const build = hosted(this);
    const { status: _, ...delivered } = play(build, 'deliver', [], ['candidate']);
    const [, sha] = /^build_sha=(.*)$/m.exec(readFileSync(uploaded(build, 'output'), 'utf8'))!;
    assert.deepEqual(delivered, {
      build: { step: STEP, start: build.start },
      step: names(count).at(-1),
      commit: sha,
      started: [],
      found: [],
      said: { log: [], error: [] },
    });
    // Every pass is one commit on the one before it, and each published its own record.
    const checkout = join(build.lab, 'job', 'checkout');
    const passes = gitInFixture(checkout, ['rev-list', '--reverse', `${build.start}..${sha!}`])
      .trim()
      .split('\n');
    assert.deepEqual(
      passes.map((commit) =>
        gitInFixture(checkout, ['diff-tree', '--no-commit-id', '--name-only', '-r', commit])
          .split('\n')
          .filter((path) => path.endsWith('/record.json')),
      ),
      names(count).map((name) => [`steps/${name}/record.json`]),
    );
  },
);
