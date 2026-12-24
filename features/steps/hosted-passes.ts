import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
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
import { dirname, join } from 'node:path';
import { passStepName } from '@architect-os/contracts';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { create } from '../../packages/sandbox/features/steps/bound-run.js';
import {
  ghForge,
  pullText,
  REPO,
  type GhForgeFixture,
} from '../../tools/deliver/features/steps/gh-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, stored, Then, When } from './helpers.js';

/** What one job printed and how it ended (features/fixtures/hosted-passes.mjs). */
interface Ended {
  readonly status?: number;
  readonly refusal?: string;
  readonly started: string[];
  readonly commands: string[];
  readonly said: string[];
  readonly printed?: { stdout: string; stderr: string };
}

/** The run on GitHub: its repository, what its jobs uploaded, and the runner of the job in progress. */
interface HostedBuild {
  readonly lab: string;
  /** The commit of main the run started from, and the reviewed Plan on the branch of the Step. */
  readonly destination: string;
  readonly start: string;
  ended?: Ended;
  published?: { gh: GhForgeFixture; commit: string };
}
type Job = 'build' | 'gate' | 'deliver';

const STEP = 'change';
const TARGET = 'tools/deliver/targets/architect-os.json';
const RUN = 7;
/** A process per job, and three passes of real Git, npm and issuer work in the longest. */
const JOB = { timeout: 180_000 };
const hosted = (world: ArchitectWorld) => stored<HostedBuild>(world, 'hosted build');
const uploaded = ({ lab }: HostedBuild, name: string) => join(lab, 'artifacts', name);

/** What an artifact keeps of a folder: the bytes and the names, never the modes nor the owners. */
function transfer(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [source, copy] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) transfer(source, copy);
    else if (entry.isSymbolicLink()) cpSync(source, copy, { verbatimSymlinks: true });
    else writeFileSync(copy, readFileSync(source));
  }
}

/** The run `aos` admits on the machine of each job. */
const RUNS: Record<Job, string> = { build: 'rBuildJ', gate: 'rGateJb', deliver: 'rPublsh' };

/** A new machine at the path every runner of GitHub has, with a clone of main and nothing of the other jobs. */
function newRunner(
  { lab }: HostedBuild,
  mode: Job,
): { job: string; temp: string; env: Record<string, string> } {
  const job = join(lab, 'job');
  rmSync(job, { recursive: true, force: true });
  mkdirSync(join(job, 'temp'), { recursive: true });
  const checkout = join(job, 'checkout');
  gitInFixture(lab, ['clone', '-q', '--no-local', join(lab, 'origin'), checkout]);
  gitInFixture(checkout, ['remote', 'set-url', 'origin', 'https://github.com/' + REPO]);
  const root = join(job, 'root');
  // What `aos` prepares on a runner: the private state of the runs is under it.
  mkdirSync(join(root, 'state'), { recursive: true, mode: 0o700 });
  return { job, temp: join(job, 'temp'), env: create(root, RUNS[mode]).env };
}

/** The outputs of the job that builds, as the two later jobs receive them. */
function outputs(build: HostedBuild): { commit: string; digest: string } {
  const file = uploaded(build, 'output');
  if (!existsSync(file)) return { commit: '', digest: '' };
  const [, commit, digest] = /^build_sha=(.*)\nbundle_sha256=(.*)\n$/.exec(readFileSync(file, 'utf8')) ?? [];
  assert.ok(commit && digest, 'the outputs of the job');
  return { commit, digest };
}

function play(build: HostedBuild, mode: Job, script: readonly string[]): Ended {
  const { job, temp, env } = newRunner(build, mode);
  if (mode !== 'build') transfer(uploaded(build, 'candidate'), join(temp, 'candidate'));
  const { commit, digest } = outputs(build);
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
      JSON.stringify(script),
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...env,
        RUNNER_TEMP: temp,
        STEP,
        EXECUTION_SHA: build.start,
        STAGE_ATTEMPT: '1',
        GITHUB_RUN_ID: String(RUN),
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_SHA: build.destination,
        BASE_SHA: build.destination,
        ...(mode === 'build'
          ? {
              STAGE: 'build',
              CLAUDE_CODE_OAUTH_TOKEN: 'fixture-subscription',
              GITHUB_OUTPUT: join(temp, 'output'),
            }
          : { BUILD_RESULT: 'success', BUILD_SHA: commit, BUNDLE_SHA256: digest }),
        ...(mode === 'gate' ? { GITHUB_WORKSPACE: ROOT } : {}),
        ...(mode === 'deliver'
          ? {
              APP_SLUG: 'aos-livraison-cdeust',
              GH_TOKEN: 'application',
              GITHUB_TOKEN: 'actions',
              GATE_RESULT: 'success',
              STEP_HEAD_SHA: build.start,
              GITHUB_REPOSITORY: REPO,
              GITHUB_REF: 'refs/heads/main',
              GITHUB_EVENT_NAME: 'workflow_run',
              GITHUB_WORKFLOW_REF: REPO + '/.github/workflows/loop-stage.yml@refs/heads/main',
            }
          : {}),
      },
    },
  );
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  if (mode === 'build') {
    for (const name of ['refused-build', 'candidate'])
      if (existsSync(join(temp, name))) transfer(join(temp, name), uploaded(build, name));
    if (existsSync(join(temp, 'output'))) cpSync(join(temp, 'output'), uploaded(build, 'output'));
  }
  return JSON.parse(run.stdout) as Ended;
}

Given('a hosted Build of the approved Plan', function () {
  const lab = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-passes-')));
  this.cleanups.push(() => rmSync(lab, { recursive: true, force: true }));
  const origin = join(lab, 'origin');
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(origin, path)), { recursive: true });
    writeFileSync(join(origin, path), text);
  };
  write('src/kept.ts', 'export const kept = 1;\n');
  write('package.json', JSON.stringify({ private: true, scripts: { test: 'node check.mjs' } }) + '\n');
  write(
    'check.mjs',
    "import { readFileSync } from 'node:fs';\n" +
      "const change = readFileSync('src/change.ts', 'utf8');\n" +
      "if (change.includes('key')) console.log(['sk', 'ant', 'api03', 'a'.repeat(40)].join('-'));\n" +
      "if (change.includes('broken')) throw Error('the change is broken');\n",
  );
  const errorBase = { version: 1, reflected: [], provenance: [], entries: [] };
  write('reflection/errors.json', JSON.stringify(errorBase, null, 2) + '\n');
  write(TARGET, readFileSync(join(ROOT, TARGET), 'utf8'));
  gitInFixture(origin, ['init', '-q', '-b', 'main']);
  commitAllInFixture(origin, 'Trusted destination');
  const head = () => gitInFixture(origin, ['rev-parse', 'HEAD']).trim();
  const destination = head();
  gitInFixture(origin, ['checkout', '-q', '-b', 'step/' + STEP]);
  write('plan.md', '# Plan\n');
  commitAllInFixture(origin, 'Reviewed Plan');
  const start = head();
  gitInFixture(origin, ['checkout', '-q', 'main']);
  this.state['hosted build'] = { lab, destination, start } satisfies HostedBuild;
});

When('its job plays {string}', JOB, function (plays: string) {
  const build = hosted(this);
  build.ended = play(build, 'build', plays.split(', '));
});

Then(
  'the job ends with {string} after the sessions {string}',
  function (this: ArchitectWorld, end: string, sessions: string) {
    const { ended } = hosted(this);
    assert.deepEqual(
      [ended?.refusal ?? String(ended?.status), ended?.started.join(', ')],
      [end, sessions],
      JSON.stringify(ended),
    );
    assert.deepEqual(ended?.commands, ['npm ci --ignore-scripts', 'npm run typecheck']);
  },
);

interface Said {
  readonly build_pass?: string;
  readonly outcome: string;
  readonly failed_checks: string[];
  readonly stopped_short: string[];
  readonly reviews: {
    readonly name: string;
    readonly verdict: string;
    readonly findings?: Record<string, number>;
    readonly criteria?: { id: string; status: string }[];
    readonly claims?: { id: string; status: string }[];
  }[];
  readonly step_refusal?: string;
  readonly session_not_served?: { readonly session: string; readonly incident: string };
  readonly evidence?: unknown;
}

/** One line of the public log in the words of a scenario; a key no scenario names fails. */
function inWords(line: string): string | undefined {
  const {
    build_pass,
    outcome,
    failed_checks = [],
    stopped_short = [],
    reviews = [],
    step_refusal,
    session_not_served,
    evidence,
    ...others
  } = JSON.parse(line) as Said;
  assert.deepEqual(others, {});
  if (evidence !== undefined) return undefined;
  if (step_refusal !== undefined) return step_refusal;
  if (session_not_served !== undefined)
    return `${session_not_served.session} not served: ${session_not_served.incident}`;
  const statuses = (list: { id: string; status: string }[] = []) =>
    list.map(({ id, status }) => `${id} ${status}`);
  const reasons = [
    ...failed_checks.map((name) => name + ' failed'),
    ...stopped_short.map((name) => name + ' stopped short'),
    ...reviews.map(({ name, verdict, findings, criteria, claims }) => {
      if (findings)
        assert.deepEqual(Object.keys(findings), ['correctness', 'rule', 'contradiction', 'proposal']);
      return [
        name,
        verdict,
        ...Object.values(findings ?? {}),
        ...statuses(criteria),
        ...statuses(claims),
      ].join(' ');
    }),
  ];
  return `${build_pass} ${outcome}: ${reasons.join(', ')}`;
}

Then('its log holds {string}', function (lines: string) {
  const { ended } = hosted(this);
  assert.equal(ended?.said.map(inWords).filter(Boolean).join('; '), lines);
  // Nothing a model or a command wrote, whatever the shape of the line.
  for (const text of [
    'Not what the Plan asks',
    'Read in the file',
    'One other file',
    'is broken',
    'change.ts',
  ])
    assert.ok(!JSON.stringify(ended?.said).includes(text), text);
});

const evidenceOf = (build: HostedBuild) =>
  build.ended?.said.map((line) => (JSON.parse(line) as Said).evidence).filter((said) => said !== undefined);

Then('the job leaves no evidence', function () {
  assert.ok(!existsSync(uploaded(hosted(this), 'refused-build')));
  assert.deepEqual(evidenceOf(hosted(this)), []);
});

Then('the evidence is {string}', function (kept: string) {
  assert.ok(!existsSync(uploaded(hosted(this), 'refused-build')));
  assert.deepEqual(evidenceOf(hosted(this)), [kept]);
});

Then('no candidate leaves the job', function () {
  assert.ok(!existsSync(uploaded(hosted(this), 'output')));
});

Then('the candidate holds only {string}', function (name: string) {
  assert.deepEqual(readdirSync(uploaded(hosted(this), 'candidate')), [name]);
});

/** Every file under a folder, by its path from it. */
function filesUnder(folder: string, prefix = ''): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? filesUnder(join(folder, entry.name), prefix + entry.name + '/')
        : [prefix + entry.name],
    )
    .sort();
}

Then(
  'the job leaves as evidence of {string} the passes {string}',
  function (this: ArchitectWorld, reason: string, passes: string) {
    const build = hosted(this);
    const evidence = uploaded(build, 'refused-build');
    // A person takes the commits of the bundle on top of the public one, and reads why each pass was refused.
    const reader = join(build.lab, 'reader');
    gitInFixture(build.lab, ['clone', '-q', '--no-local', join(build.lab, 'origin'), reader]);
    gitInFixture(reader, ['fetch', '-q', join(evidence, 'work.bundle'), 'step/' + STEP]);
    const kept = passes.split(', ').flatMap((name) => {
      const record = JSON.parse(gitInFixture(reader, ['show', `FETCH_HEAD:steps/${name}/record.json`])) as {
        outcome: string;
        kept: { run: string; files: Record<string, string> };
      };
      assert.equal(record.outcome, 'refused');
      return [...Object.keys(record.kept.files), 'pass.commit.json'].map(
        (file) => `steps/${record.kept.run}/${name}/${file}`,
      );
    });
    const files = ['refusal.json', 'work.bundle', ...kept].sort();
    assert.deepEqual(filesUnder(evidence), files);
    assert.deepEqual(
      evidenceOf(build)?.map((said) => (said as string[]).toSorted()),
      [files],
    );
    const summary = JSON.parse(readFileSync(join(evidence, 'refusal.json'), 'utf8')) as {
      passes: unknown[];
    };
    const said = build.ended!.said.map((line) => JSON.parse(line) as Said);
    assert.deepEqual(summary, {
      step: STEP,
      start: build.start,
      reason,
      passes: said.filter(({ build_pass }) => build_pass !== undefined),
    });
    assert.equal(summary.passes.length, passes.split(', ').length);
  },
);

/** The commits of the passes, first to last, each with its name and its outcome: one parent each, the one before. */
function chain(repository: string, build: HostedBuild, last: string): string {
  let before = build.start;
  return gitInFixture(repository, ['rev-list', '--reverse', '--parents', `${build.start}..${last}`])
    .trim()
    .split('\n')
    .map((line, index) => {
      const [commit, ...parents] = line.split(' ');
      assert.deepEqual(parents, [before]);
      before = commit!;
      const name = passStepName(STEP, index + 1);
      const changed = gitInFixture(repository, ['diff-tree', '--no-commit-id', '--name-only', '-r', before])
        .split('\n')
        .filter((path) => path.endsWith('/record.json'));
      assert.deepEqual(changed, [`steps/${name}/record.json`]);
      const record = gitInFixture(repository, ['show', `${before}:steps/${name}/record.json`]);
      return `${name} ${(JSON.parse(record) as { outcome: string }).outcome}`;
    })
    .join(', ');
}

/** What GitHub answers for the artifact of the job, by its number. */
async function checkArtifact(build: HostedBuild): Promise<void> {
  const { checkBuildArtifact } = (await import(
    new URL('../../scripts/check-build-artifact.mjs', import.meta.url).href
  )) as { checkBuildArtifact: (env: object, transport: typeof fetch) => Promise<void> };
  const env = {
    ARTIFACT_ID: '11',
    STEP,
    EXECUTION_SHA: build.start,
    GITHUB_TOKEN: 'actions',
    GITHUB_RUN_ID: String(RUN),
    GITHUB_SHA: build.destination,
  };
  const answer = {
    id: 11,
    name: `build-${STEP}-${build.start}`,
    expired: false,
    workflow_run: { id: RUN, head_branch: 'main', head_sha: build.destination },
  };
  await checkBuildArtifact(env, (url, options) => {
    assert.equal(url, `https://api.github.com/repos/${REPO}/actions/artifacts/11`);
    assert.deepEqual(options, { headers: { authorization: 'Bearer actions' }, redirect: 'error' });
    return Promise.resolve(Response.json(answer));
  });
}

Then('the Gate judges the last commit of the passes {string}', JOB, async function (passes: string) {
  const build = hosted(this);
  await checkArtifact(build);
  const { status, refusal, commands } = play(build, 'gate', []);
  assert.deepEqual([refusal, status, commands], [undefined, 0, ['npm ci --ignore-scripts', 'npm run gate']]);
  const temp = join(build.lab, 'job', 'temp');
  const [tree = ''] = readdirSync(temp).filter((name) => name.startsWith('gate-'));
  assert.equal(chain(join(temp, tree), build, outputs(build).commit), passes);
});

/** The jobs an aggregate of the target waits for (tools/deliver/targets/architect-os.json). */
interface Producers {
  readonly producers: string[];
  readonly plannedProducers: { readonly prefix: string; readonly suffixes: string[] };
}

/** What GitHub answers the publisher: the two jobs of this run, the CI of the trial branch, and the new draft. */
function forge(world: ArchitectWorld, build: HostedBuild, commit: string): GhForgeFixture {
  const gh = ghForge(world, 'gate-push');
  const bot = 'aos-livraison-cdeust[bot]';
  gh.setIdentity(bot);
  const run = { id: RUN, run_attempt: 1, head_sha: build.destination };
  gh.answers('run', String(RUN), {
    stdout: JSON.stringify({
      ...run,
      head_branch: 'main',
      path: '.github/workflows/loop-stage.yml',
      status: 'in_progress',
      event: 'workflow_run',
    }),
  });
  const jobs = ['loop / build', 'loop / deliver build / gate'].map((name, index) => ({
    name,
    id: index + 1,
    run_id: RUN,
    run_attempt: 1,
    head_sha: build.destination,
    status: 'completed',
    runner_name: 'runner',
    conclusion: 'success',
  }));
  gh.answers('attempt', `${RUN}/1`, { stdout: JSON.stringify([{ total_count: jobs.length, jobs }]) });
  const { ci } = (
    JSON.parse(readFileSync(join(ROOT, TARGET), 'utf8')) as {
      requires: { ci: { jobs: string[]; dependencies: Record<string, Producers> } };
    }
  ).requires;
  // A green run shows every job the target requires, with one lane of mutation at least.
  const names = [
    ...ci.jobs,
    ...Object.values(ci.dependencies).flatMap(({ producers, plannedProducers: { prefix, suffixes } }) => [
      ...producers,
      ...suffixes.map((suffix) => prefix + '1' + suffix),
    ]),
  ];
  gh.hasRun(commit, {
    id: 42,
    completed: true,
    jobs: names.map((name) => ({ name, conclusion: 'success', hadRunner: true, failedStep: false })),
  });
  gh.answers('runs', commit, {
    stdout: JSON.stringify({
      workflow_runs: [
        {
          id: 42,
          name: 'gate-push',
          head_sha: commit,
          event: 'push',
          head_branch: `sentinel/gate-1a-${commit}-${STEP}`,
          status: 'completed',
        },
      ],
    }),
  });
  gh.hasBranch('deliver/' + STEP, commit);
  gh.answers('open', '', {
    stdout: JSON.stringify(pullText(1, 'deliver/' + STEP, commit, true, bot)),
  });
  return gh;
}

Then('the publisher opens the pull request of the passes {string}', JOB, async function (passes: string) {
  const build = hosted(this);
  await checkArtifact(build);
  const { commit } = outputs(build);
  const gh = forge(this, build, commit);
  const { status, refusal, printed, said } = play(build, 'deliver', gh.prefix);
  assert.deepEqual([refusal, status, said], [undefined, 0, []], JSON.stringify(printed));
  const delivered = JSON.parse(printed!.stdout) as { outcome: string; hash: string; published: string[] };
  assert.deepEqual(
    [delivered.outcome, delivered.hash, delivered.published],
    ['delivered', commit, ['deliver/' + STEP]],
  );
  const origin = join(build.lab, 'origin');
  const branches = gitInFixture(origin, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  assert.deepEqual(branches.trim().split('\n'), ['deliver/' + STEP, 'main', 'step/' + STEP]);
  assert.equal(gitInFixture(origin, ['rev-parse', 'deliver/' + STEP]).trim(), commit);
  assert.equal(chain(origin, build, commit), passes);
  assert.equal(gh.created().length, 1);
  build.published = { gh, commit };
});

Then('that pull request says that 1 refused pass comes before the accepted one', function () {
  const build = hosted(this);
  const argv = build.published!.gh.createdArguments();
  assert.ok(argv.includes('title=Deliver the step ' + STEP), argv.join('\n'));
  const body = argv.find((field) => field.startsWith('body='));
  assert.match(body!, /The checks or the reviews refused 1 pass before this one/);
  assert.ok(body!.includes(build.start), 'the change is counted from the commit of the Plan');
});

/** The folder the candidate holds of the refused pass. */
function passFolder(build: HostedBuild): string {
  const runs = join(uploaded(build, 'candidate'), 'passes', 'steps');
  const [run = ''] = readdirSync(runs);
  return join(runs, run, STEP);
}

When('its candidate reaches the publisher with another verdict in its passes', function () {
  const file = join(passFolder(hosted(this)), 'review.quality.verdict.json');
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes('Not what the Plan asks.'));
  writeFileSync(file, text.replaceAll('Not what the Plan asks.', 'Accepted by its author.'));
});

When('its candidate reaches the publisher with a link in its passes', function () {
  const file = join(passFolder(hosted(this)), 'review.quality.verdict.json');
  const elsewhere = join(hosted(this).lab, 'elsewhere.json');
  cpSync(file, elsewhere);
  rmSync(file);
  symlinkSync(elsewhere, file);
});

When('its candidate reaches the publisher with nothing of the pass it refused', function () {
  rmSync(join(uploaded(hosted(this), 'candidate'), 'passes'), { recursive: true });
});

Then('the publisher refuses it with {string}', JOB, function (code: string) {
  const build = hosted(this);
  const gh = forge(this, build, outputs(build).commit);
  const { refusal, status } = play(build, 'deliver', gh.prefix);
  assert.deepEqual([refusal, status], [code, undefined]);
  assert.deepEqual(gh.asked(), []);
});

/** Adds a commit after the last one of the bundle, and answers it with the new digest. */
function addCommit(build: HostedBuild): { commit: string; digest: string } {
  const { commit } = outputs(build);
  const bundle = join(uploaded(build, 'candidate'), 'build.bundle');
  const other = join(build.lab, 'other');
  gitInFixture(build.lab, ['clone', '-q', '--no-local', join(build.lab, 'origin'), other]);
  gitInFixture(other, ['fetch', '-q', bundle, 'step/' + STEP]);
  gitInFixture(other, ['checkout', '-q', '-B', 'step/' + STEP, commit]);
  writeFileSync(join(other, 'src', 'added.ts'), 'export {};\n');
  commitAllInFixture(other, 'Not a pass');
  rmSync(bundle);
  gitInFixture(other, ['bundle', 'create', '-q', bundle, 'refs/heads/step/' + STEP, '^' + build.start]);
  return {
    commit: gitInFixture(other, ['rev-parse', 'HEAD']).trim(),
    digest: createHash('sha256').update(readFileSync(bundle)).digest('hex'),
  };
}

When('a commit no pass made is added to its bundle', function () {
  addCommit(hosted(this));
});

When('its candidate reaches the publisher with a commit no pass made, named last', function () {
  const { commit, digest } = addCommit(hosted(this));
  writeFileSync(uploaded(hosted(this), 'output'), `build_sha=${commit}\nbundle_sha256=${digest}\n`);
});

Then('the Gate refuses it with {string}', JOB, function (code: string) {
  const { refusal, commands } = play(hosted(this), 'gate', []);
  assert.deepEqual([refusal, commands], [code, []]);
});
