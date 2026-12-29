// The Gate and the publisher of features/repository/hosted-passes.feature: what they take from the job that builds.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import {
  ghForge,
  pullText,
  REPO,
  type GhForgeFixture,
} from '../../tools/deliver/features/steps/gh-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Then, When } from './helpers.js';
import {
  hosted,
  JOB,
  outputs,
  play,
  RUN,
  STEP,
  TARGET,
  uploaded,
  type HostedBuild,
} from './hosted-passes-run.js';

/** The commits of the passes, first to last, each with its name and its outcome: one parent each, the one before. */
function chain(repository: string, build: HostedBuild, last: string): string {
  let before = build.start;
  return gitInFixture(repository, ['rev-list', '--reverse', '--parents', `${build.start}..${last}`])
    .trim()
    .split('\n')
    .map((line) => {
      const [commit, ...parents] = line.split(' ');
      assert.deepEqual(parents, [before]);
      before = commit!;
      const changed = gitInFixture(repository, ['diff-tree', '--no-commit-id', '--name-only', '-r', before])
        .split('\n')
        .flatMap((path) => /^steps\/([^/]+)\/record\.json$/.exec(path)?.[1] ?? []);
      assert.equal(changed.length, 1);
      const [name] = changed;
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
  readonly plannedProducers: readonly { readonly prefix: string; readonly suffixes: string[] }[];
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
  // A green fixture names every required job and one complete member of each planned job family.
  const names = [
    ...ci.jobs,
    ...Object.values(ci.dependencies).flatMap(({ producers, plannedProducers }) => [
      ...producers,
      ...plannedProducers.flatMap(({ prefix, suffixes }) => suffixes.map((suffix) => prefix + '1' + suffix)),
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
  // The two jobs of build-delivery.yml, each on a machine of its own: the first leaves the trial, and publishes nothing.
  const origin = join(build.lab, 'origin');
  const trial = play(build, 'deliver', gh.prefix, 'ci');
  assert.deepEqual([trial.refusal, trial.status], [undefined, 0], JSON.stringify(trial.printed));
  assert.equal(gh.created().length, 0);
  assert.equal(gitInFixture(origin, ['rev-parse', `sentinel/gate-1a-${commit}-${STEP}`]).trim(), commit);
  const { status, refusal, printed, said } = play(build, 'deliver', gh.prefix);
  assert.deepEqual([refusal, status, said], [undefined, 0, []], JSON.stringify(printed));
  const delivered = JSON.parse(printed!.stdout) as { outcome: string; hash: string; published: string[] };
  assert.deepEqual(
    [delivered.outcome, delivered.hash, delivered.published],
    ['delivered', commit, ['deliver/' + STEP]],
  );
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
