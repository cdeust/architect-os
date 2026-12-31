// The publisher of features/repository/hosted-passes.feature: what it takes from the job that builds.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import {
  ghForge,
  keyOf,
  pullText,
  REPO,
  type GhForgeFixture,
} from '../../tools/deliver/features/steps/gh-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { Then, When } from './helpers.js';
import { STEP } from './hosted-passes-plan.js';
import { hosted, JOB, outputs, play, RUN, uploaded, type HostedBuild } from './hosted-passes-run.js';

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
    GITHUB_REPOSITORY: build.target.repository,
    GITHUB_REF: 'refs/heads/' + build.target.destination,
    RUNNER_TEMP: build.placed?.temp,
  };
  const answer = {
    id: 11,
    name: `build-${STEP}-${build.start}`,
    expired: false,
    workflow_run: { id: RUN, head_branch: build.target.destination, head_sha: build.destination },
  };
  await checkBuildArtifact(env, (url, options) => {
    assert.equal(url, `https://api.github.com/repos/${build.target.repository}/actions/artifacts/11`);
    assert.deepEqual(options, { headers: { authorization: 'Bearer actions' }, redirect: 'error' });
    return Promise.resolve(Response.json(answer));
  });
}

/** What GitHub answers of the run in progress: its attempt lists the Build, copied there when an earlier one built. */
function attemptOf(gh: GhForgeFixture, build: HostedBuild, attempt: number): void {
  const run = { run_attempt: attempt, head_sha: build.destination };
  gh.answers('run', String(RUN), {
    stdout: JSON.stringify({
      ...run,
      id: RUN,
      head_branch: build.target.destination,
      path: '.github/workflows/loop-stage.yml',
      status: 'in_progress',
      event: 'workflow_run',
    }),
  });
  const job = {
    ...run,
    // The caller of a target puts its own job before those of the launcher.
    name: build.target.repository === REPO ? 'loop / build' : 'loop / loop / build',
    id: 1,
    run_id: RUN,
    status: 'completed',
    runner_name: 'runner',
    conclusion: 'success',
  };
  gh.answers('attempt', `${RUN}/${attempt}`, { stdout: JSON.stringify([{ total_count: 1, jobs: [job] }]) });
}

/** What GitHub answers the publisher: the Build of this run, the CI of the trial branch, and the new draft. */
function forge(world: ArchitectWorld, build: HostedBuild, commit: string): GhForgeFixture {
  const { ci } = build.target.requires;
  const gh = ghForge(world, ci.workflow, build.target);
  gh.setIdentity(botOf(build));
  attemptOf(gh, build, 1);
  // A green fixture names every required job and one complete member of each planned job family.
  const names = [
    ...ci.jobs,
    ...Object.values(ci.dependencies ?? {}).flatMap(({ producers, plannedProducers }) => [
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
          name: ci.workflow,
          head_sha: commit,
          event: 'push',
          head_branch: trialOf(build, commit),
          status: 'completed',
        },
      ],
    }),
  });
  gh.hasBranch(workOf(build), commit);
  opens(gh, build, commit, (pull) => ({ stdout: JSON.stringify(pull) }));
  return gh;
}

/** GitHub opens the pull request it is asked for, and lists it from then on, whatever it answers. */
function opens(
  gh: GhForgeFixture,
  build: HostedBuild,
  commit: string,
  answer: (pull: object) => { exit?: number; stdout: string },
): void {
  const pull = pullText(1, workOf(build), commit, true, botOf(build), build.target);
  const list = { [keyOf('pulls', workOf(build), build.target)]: { stdout: JSON.stringify([pull]) } };
  gh.answers('open', '', { ...answer(pull), then: list });
}

/** The first job of build-delivery.yml: it leaves the trial at the commit, judged, and publishes nothing. */
async function playTrial(world: ArchitectWorld): Promise<{ gh: GhForgeFixture; commit: string }> {
  const build = hosted(world);
  await checkArtifact(build);
  const { commit } = outputs(build);
  const gh = forge(world, build, commit);
  const trial = play(build, 'deliver', gh.prefix, 'ci');
  assert.deepEqual([trial.refusal, trial.status], [undefined, 0], JSON.stringify(trial.printed));
  assert.equal(gh.created().length, 0);
  assert.deepEqual(branchesOf(build), { [trialOf(build, commit)]: commit });
  return { gh, commit };
}

const botOf = ({ target }: HostedBuild) => target.requires.identity.app + '[bot]';
const workOf = ({ target }: HostedBuild) => target.workPrefix + STEP;
const trialOf = ({ target }: HostedBuild, commit: string) => `${target.trialPrefix}${commit}-${STEP}`;

/** The branch of the Step, and those the approved documents were proposed on. */
const APPROVED = new RegExp(`^(?:step|intent)/${STEP}$|^(?:spec|plan)/${STEP}/`);

/** The branches a delivery wrote on GitHub, each with its commit. */
function branchesOf(build: HostedBuild): Record<string, string> {
  const format = '--format=%(refname:short) %(objectname)';
  const refs = gitInFixture(join(build.lab, 'origin'), ['for-each-ref', format, 'refs/heads']);
  const branches = refs
    .trim()
    .split('\n')
    .map((line) => line.split(' '));
  return Object.fromEntries(
    branches.filter(([name]) => name !== build.target.destination && !APPROVED.test(name!)),
  );
}

Then('the publisher opens the pull request of the passes {string}', JOB, async function (passes: string) {
  const build = hosted(this);
  // The two jobs of build-delivery.yml, each on a machine of its own. The second is one that a person started again:
  // another attempt of the run delivers the Build of the first.
  const { gh, commit } = await playTrial(this);
  attemptOf(gh, build, 2);
  const { status, refusal, printed, said } = play(build, 'deliver', gh.prefix, 'end', 2);
  assert.deepEqual([refusal, status, said], [undefined, 0, []], JSON.stringify(printed));
  const delivered = JSON.parse(printed!.stdout) as { outcome: string; hash: string; published: string[] };
  assert.deepEqual(
    [delivered.outcome, delivered.hash, delivered.published],
    ['delivered', commit, [workOf(build)]],
  );
  assert.deepEqual(branchesOf(build), { [workOf(build)]: commit });
  assert.equal(chain(join(build.lab, 'origin'), build, commit), passes);
  assert.equal(gh.created().length, 1);
  const body = gh.createdArguments().find((field) => field.startsWith('body='));
  assert.ok(body!.includes(`/actions/runs/${RUN}/attempts/1)`), 'the attempt that built');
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
  const { refusal, status, said } = play(build, 'deliver', gh.prefix);
  // The code of any other stop than a move can come with the text of a document: the log does not have it.
  assert.deepEqual([refusal, status, said], [code, 1, ['BUILD_PUBLICATION_FAILED']]);
  assert.deepEqual(gh.asked(), []);
});

When('GitHub opens the pull request of its delivery, then answers 502', JOB, async function () {
  const build = hosted(this);
  const { gh, commit } = await playTrial(this);
  opens(gh, build, commit, () => ({
    exit: 1,
    stdout: JSON.stringify({ message: 'Server Error', status: '502' }),
  }));
  const { refusal, status, printed } = play(build, 'deliver', gh.prefix);
  assert.deepEqual([refusal, status], [undefined, 1], JSON.stringify(printed));
  assert.equal(gh.created().length, 1);
  // The trial stays at its commit: the delivery started again has no branch to push.
  assert.deepEqual(branchesOf(build), { [workOf(build)]: commit, [trialOf(build, commit)]: commit });
  build.published = { gh, commit };
});

Then('the delivery started again finds that pull request, and opens no other', JOB, function () {
  const build = hosted(this);
  const { gh, commit } = build.published!;
  attemptOf(gh, build, 2);
  const { status, refusal, printed, said } = play(build, 'deliver', gh.prefix, 'end', 2);
  assert.deepEqual([refusal, status, said], [undefined, 0, []], JSON.stringify(printed));
  const { outcome, published, pullRequest } = JSON.parse(printed!.stdout) as {
    outcome: string;
    published: string[];
    pullRequest: { url: string; created: boolean };
  };
  const { url, created } = pullRequest;
  assert.deepEqual(
    [outcome, published, url, created],
    ['delivered', [], `https://github.com/${build.target.repository}/pull/1`, false],
  );
  assert.equal(gh.created().length, 1, 'one request for a pull request in all');
  assert.deepEqual(branchesOf(build), { [workOf(build)]: commit });
});

/** Adds a commit to a branch of the repository of the run, as a push would. */
function pushOn(build: HostedBuild, branch: string): void {
  const origin = join(build.lab, 'origin');
  gitInFixture(origin, ['checkout', '-q', branch]);
  writeFileSync(join(origin, 'pushed.md'), 'Pushed during the trial.\n');
  commitAllInFixture(origin, 'Pushed during the trial');
  gitInFixture(origin, ['checkout', '-q', build.target.destination]);
}

When('{word} moves while its trial is judged', JOB, async function (branch: string) {
  hosted(this).published = await playTrial(this);
  pushOn(hosted(this), branch);
});

Then('the job {string} of its delivery stops and says {string}', JOB, function (job: string, code: string) {
  const build = hosted(this);
  const { gh, commit } = build.published!;
  const asked = gh.asked().length;
  const { refusal, status, said } = play(build, 'deliver', gh.prefix, job === 'trial' ? 'ci' : 'end');
  assert.deepEqual([refusal, status, said], [code, 1, [code]]);
  // Stopped by the admission it reads again: nothing was asked of the forge, nothing was written on GitHub.
  assert.equal(gh.asked().length, asked);
  assert.deepEqual(branchesOf(build), { [trialOf(build, commit)]: commit });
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

When('its candidate reaches the publisher with a commit no pass made, not named', function () {
  addCommit(hosted(this));
});

When('its candidate reaches the publisher with a commit no pass made, named last', function () {
  const { commit, digest } = addCommit(hosted(this));
  writeFileSync(uploaded(hosted(this), 'output'), `build_sha=${commit}\nbundle_sha256=${digest}\n`);
});
