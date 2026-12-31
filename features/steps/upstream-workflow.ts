// Steps of features/descriptive/upstream-branch.feature (docs/design/journal/506.md): the rules of upstream-branch.yml on
// the parsed file, its broken copies, and the commands of its jobs played by bash with a stand-in for `aos` and one for `npm`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { closedGitOptions } from '@architect-os/sandbox/git-closed';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, stored, Then, When } from './helpers.js';
import { placeTarget } from './loop-jobs.js';

interface Step {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
export interface Job {
  if?: string;
  needs?: string | string[];
  environment?: string;
  env?: Record<string, string>;
  permissions?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<'decide' | 'check' | 'push', Job>;
}

export const committed = (): Workflow =>
  parse(readFileSync(join(ROOT, '.github/workflows/upstream-branch.yml'), 'utf8')) as Workflow;

/** The commands every job starts with: the launcher, installed from its lockfile. */
const INSTALL = [
  'sh "$GITHUB_WORKSPACE/tools/runtime/provision-hosted.sh"',
  './aos -- npm ci --ignore-scripts',
];

/** What each job is made of, once its launcher is there; the last command is the one the feature plays. */
const COMMANDS = {
  // scripts/place-target.mjs reads the build of both tools.
  decide: [
    './aos -- npm exec --no -- tsc -b tools/loop tools/deliver',
    placeTarget.run,
    './aos -- npm run --silent loop -- merged-build',
  ],
  push: ['./aos -- npm exec --no -- tsc -b tools/deliver'],
};

const LAUNCHER = {
  repository: '${{ job.workflow_repository }}',
  ref: '${{ job.workflow_sha }}',
  'persist-credentials': false,
};
const TARGET = {
  ref: '${{ needs.decide.outputs.after }}',
  path: 'target',
  'fetch-depth': 0,
  'persist-credentials': false,
};

const checkoutSteps = (job: Job) => job.steps.filter((step) => step.uses?.startsWith('actions/checkout@'));
const checkouts = (job: Job) => checkoutSteps(job).map((step) => step.with!);
/** The step that brings the target, after the one of the launcher. */
export const targetCheckout = (job: Job): Step => checkoutSteps(job)[1]!;

const commandsOf = (job: Job): string[] => job.steps.flatMap(({ run }) => (run === undefined ? [] : [run]));

/** The empty tree the closed Git of the host reads attributes from (packages/sandbox/git-closed.json). */
const ATTRIBUTES = closedGitOptions()
  .find((option) => option.startsWith('--attr-source='))!
  .replace('--attr-source=', '');

/** The places of the file that name the token of the job, or a secret. */
function tokenPlaces({ jobs }: Workflow): string[] {
  const names = (value: unknown): boolean =>
    /\bsecrets\b|github\s*\.\s*token|github\[/.test(JSON.stringify(value));
  return Object.entries(jobs).flatMap(([name, { steps, ...job }]) => [
    ...(names(job) ? [name] : []),
    ...steps
      .filter(names)
      .map((step) => `${name}: ${Object.keys(step.env ?? {})[0]} of ${step.id ?? step.name}`),
  ]);
}

const RULES: Readonly<Record<string, (workflow: Workflow) => void>> = {
  'it is started by a call alone, and is given no secret': ({ on }) =>
    assert.deepEqual(on, {
      workflow_call: {
        inputs: {
          launcher: {
            description: 'The commit of this repository the caller names after the @',
            type: 'string',
            required: true,
          },
        },
      },
    }),
  'a job names an environment': ({ jobs }) =>
    assert.ok(Object.values(jobs).every((job) => job.environment === undefined)),
  'the decision is of a push of the default branch': ({ jobs }) =>
    assert.equal(
      jobs.decide.if,
      "github.event_name == 'push' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    ),
  'the permissions of the jobs': ({ permissions, jobs }) =>
    assert.deepEqual(
      [permissions, jobs.decide.permissions, jobs.check.permissions, jobs.push.permissions],
      [
        {},
        { contents: 'read', 'pull-requests': 'read' },
        { contents: 'read' },
        { contents: 'write', 'pull-requests': 'write' },
      ],
    ),
  'the token is given to the decision and to the push alone': (workflow) =>
    assert.deepEqual(tokenPlaces(workflow), [
      'decide: AOS_LAUNCHER of Place the repository of the job beside the launcher',
      'decide: GITHUB_TOKEN of merge',
      'push: GH_TOKEN of Create the branch at the tested commit and write its link',
    ]),
  'the launcher is this repository at the commit of the file': ({ jobs }) => {
    for (const job of Object.values(jobs)) assert.deepEqual(checkouts(job)[0], LAUNCHER);
  },
  'a call that is not frozen stops the run before its decision': ({ jobs }) => {
    assert.deepEqual(
      jobs.decide.steps.find(({ run }) => run === placeTarget.run),
      placeTarget,
    );
  },
  'the target is apart from the launcher, with its history': ({ jobs }) => {
    assert.equal(checkouts(jobs.decide).length, 1);
    for (const job of [jobs.check, jobs.push]) assert.deepEqual(checkouts(job).slice(1), [TARGET]);
  },
  'the commands of the job push': ({ jobs }) => {
    const runs = commandsOf;
    assert.deepEqual(runs(jobs.push).slice(0, -1), [...INSTALL, ...COMMANDS.push]);
    assert.deepEqual(runs(jobs.decide), [...INSTALL, ...COMMANDS.decide]);
    assert.match(
      runs(jobs.push).at(-1)!,
      /^\.\/aos -- bash -e -o pipefail <<'ADMITTED'\ncd target\nnpm [^\n]* --upstream create [^\n]*\nADMITTED\n$/,
    );
  },
  // Git writes other bytes than its objects where an attribute of the project says so: the line ends of a file, a filter.
  'no Git reads the attributes of the target': ({ jobs }) => {
    for (const job of [jobs.check, jobs.push])
      assert.deepEqual(targetCheckout(job).env, { GIT_ATTR_SOURCE: ATTRIBUTES });
    // The programs of the launcher alone start Git, by its closed options.
    assert.doesNotMatch(Object.values(jobs).flatMap(commandsOf).join('\n'), /^\s*git\b/m);
    assert.match(
      commandsOf(jobs.check).at(-1)!,
      /^node --import tsx scripts\/upstream-worktree\.mjs target$/m,
    );
  },
  // How long a target takes is not ours to know: the limit GitHub sets on every job is the only one.
  'no job sets a limit of time': ({ jobs }) =>
    assert.deepEqual(
      Object.values(jobs).filter((job) => 'timeout-minutes' in job),
      [],
    ),
  // Without a condition of its own, a job is skipped when one it needs failed or was skipped.
  // source: https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds
  'the push waits for the checks': ({ jobs }) =>
    assert.deepEqual([jobs.push.needs, jobs.push.if], [['decide', 'check'], undefined]),
  'the checks are of a merged Build': ({ jobs }) =>
    assert.deepEqual([jobs.check.needs, jobs.check.if], ['decide', "needs.decide.outputs.step_name != ''"]),
};

Then('upstream-branch.yml holds every rule of the branch for a maintainer', function () {
  for (const rule of Object.values(RULES)) rule(committed());
});

const TOKEN = '${{ github.token }}';

/** One edit a person could make, by the words of the feature. */
const BREAKS: Readonly<Record<string, (workflow: Workflow) => void>> = {
  'started by a push of this repository too': ({ on }) => void (on['push'] = { branches: ['main'] }),
  'that takes a call without its commit': ({ on }) =>
    void ((on['workflow_call'] as { inputs: { launcher: { required: boolean } } }).inputs.launcher.required =
      false),
  'whose decision does not judge the call': ({ jobs }) =>
    void (jobs.decide.steps = jobs.decide.steps.filter(({ run }) => run !== placeTarget.run)),
  'whose decision judges the call by its own commit': ({ jobs }) =>
    void (jobs.decide.steps.find(({ run }) => run === placeTarget.run)!.env!['AOS_LAUNCHER'] =
      '${{ job.workflow_sha }}'),
  'that takes a secret': ({ on }) => void (on['workflow_call'] = { secrets: { KEY: { required: true } } }),
  'whose job takes an environment': ({ jobs }) => void (jobs.push.environment = 'delivery'),
  'whose decision runs on any event': ({ jobs }) =>
    void (jobs.decide.if = jobs.decide.if!.replace("github.event_name == 'push' && ", '')),
  'whose decision runs on any branch': ({ jobs }) => void (jobs.decide.if = "github.event_name == 'push'"),
  'whose workflow has permissions': ({ permissions }) => void (permissions['contents'] = 'read'),
  'whose checks can write': ({ jobs }) => void (jobs.check.permissions!['contents'] = 'write'),
  'whose checks have the permissions of the caller': ({ jobs }) => void delete jobs.check.permissions,
  'whose push can write the workflows': ({ jobs }) => void (jobs.push.permissions!['actions'] = 'write'),
  'whose checks are given the token': ({ jobs }) => void (jobs.check.steps.at(-1)!.env!['GH_TOKEN'] = TOKEN),
  'whose token is given to a whole job': ({ jobs }) => void (jobs.check.env = { GITHUB_TOKEN: TOKEN }),
  'whose launcher is the code of the target': ({ jobs }) =>
    void delete jobs.check.steps[0]!.with!['repository'],
  'whose launcher is the last commit of a branch': ({ jobs }) =>
    void (jobs.push.steps[0]!.with!['ref'] = 'main'),
  'whose target takes the place of the launcher': ({ jobs }) => void delete checkouts(jobs.push)[1]!['path'],
  'whose target has no history': ({ jobs }) => void delete checkouts(jobs.check)[1]!['fetch-depth'],
  'whose push prepares the project': ({ jobs }) =>
    void jobs.push.steps.splice(-1, 0, { run: 'make -C target' }),
  'whose push plays the checks': ({ jobs }) =>
    void (jobs.push.steps.at(-1)!.run = jobs.check.steps.at(-1)!.run!),
  'whose push goes on when the checks failed': ({ jobs }) => void (jobs.push.if = 'always()'),
  'whose push does not wait for the checks': ({ jobs }) => void (jobs.push.needs = 'decide'),
  'whose checkout reads the attributes of the target': ({ jobs }) =>
    void delete targetCheckout(jobs.check).env,
  'whose push reads the attributes of the target': ({ jobs }) => void delete targetCheckout(jobs.push).env,
  'whose worktree is made by the Git of the machine': ({ jobs }) => {
    const last = jobs.check.steps.at(-1)!;
    const plain = 'git -C target worktree add --detach .claude/worktrees/upstream';
    last.run = last.run!.replace(/^node .*upstream-worktree.*$/m, plain);
  },
  'that stops the preparation of a large target': ({ jobs }) => {
    Object.assign(jobs.push, { 'timeout-minutes': 10 });
  },
  'whose checks run for a push that is no Build': ({ jobs }) => void delete jobs.check.if,
};

Then(
  /^a copy of upstream-branch\.yml (.+) is refused with "([^"]*)"$/,
  function (kind: string, refusal: string) {
    const copy = committed();
    BREAKS[kind]!(copy);
    const refused = Object.keys(RULES).filter((name) => {
      try {
        RULES[name]!(copy);
        return false;
      } catch (error) {
        assert.ok(error instanceof assert.AssertionError);
        return true;
      }
    });
    assert.ok(refused.includes(refusal), refused.join(', '));
  },
);

// The commands of the two jobs, played.

export const VALUES = {
  STEP: 'demo',
  BEFORE: 'b'.repeat(40),
  AFTER: 'a'.repeat(40),
  PULL: '7',
  BASE: 'c'.repeat(40),
  COMMIT: 'd'.repeat(40),
};

/**
 * The last command of a job, in the shell GitHub gives a step that names none, over the launcher and its `target`. What
 * it asks the launcher, at the end, is answered: the folder it is asked in, the commit there, and the words.
 * source: https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idstepsshell
 */
export function playCommand(job: Job, workspace: string, own: NodeJS.ProcessEnv = {}): string[] {
  const programs = {
    aos: '#!/bin/sh\n[ "$1" = -- ] && shift && exec "$@"\n',
    npm: '#!/bin/sh\n{ pwd -P; git rev-parse HEAD; printf "%s\\n" "$@"; } > "$GITHUB_WORKSPACE/asked"\n',
  };
  for (const [name, text] of Object.entries(programs))
    writeFileSync(join(workspace, name), text, { mode: 0o755 });
  const step = job.steps.at(-1)!;
  const given = Object.keys(step.env!).filter((variable) => variable !== 'GH_TOKEN');
  const env = Object.fromEntries(
    given.map((variable) => [variable, VALUES[variable as keyof typeof VALUES]]),
  );
  const { status, stderr } = spawnSync('bash', ['-e', '-c', step.run!], {
    cwd: workspace,
    encoding: 'utf8',
    env: { ...own, PATH: `${workspace}:${process.env['PATH']}`, GITHUB_WORKSPACE: workspace, ...env },
  });
  assert.equal(status, 0, stderr);
  return readFileSync(join(workspace, 'asked'), 'utf8').trimEnd().split('\n');
}

export function newWorkspace(world: ArchitectWorld): string {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'aos-upstream-')));
  world.cleanups.push(() => rmSync(workspace, { recursive: true, force: true }));
  return workspace;
}

When('the shell of the job push plays its command over a checkout of a target', function () {
  const workspace = newWorkspace(this);
  const target = join(workspace, 'target');
  mkdirSync(target);
  const git = (...args: string[]) => {
    const own = ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-C', target];
    const { status, stdout } = spawnSync('git', [...own, ...args], { encoding: 'utf8' });
    assert.equal(status, 0);
    return stdout.trim();
  };
  git('init', '--quiet');
  git('commit', '--quiet', '--allow-empty', '--message', 'merge');
  this.state['asked'] = playCommand(committed().jobs.push, workspace);
  this.state['workspace'] = workspace;
  this.state['merge'] = git('rev-parse', 'HEAD');
});

Then(
  'the launcher was asked, in the checkout of the target, for "create demo <before> <after> 7 <base> <commit>"',
  function () {
    const workspace = stored<string>(this, 'workspace');
    assert.deepEqual(stored<string[]>(this, 'asked'), [
      join(workspace, 'target'),
      stored<string>(this, 'merge'),
      ...['--prefix', workspace, 'run', '--silent', 'deliver', '--', '--upstream', 'create'],
      ...['demo', VALUES.BEFORE, VALUES.AFTER, '7', VALUES.BASE, VALUES.COMMIT],
    ]);
  },
);
