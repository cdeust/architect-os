import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Artifacts, workflowIn, WorkflowPlayer, type Machine } from '../support/workflow-player.js';
import { textsOf, wiresOf, type Workflows } from '../support/workflow-wires.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When } from './helpers.js';

// Steps of features/repository/gate-chain.feature: the commands of the jobs of the gate, on a small tree.

/** What the gate runs from: its commands, what they import, and the configuration of its tools. */
const TREE = [
  /^(?:\.gitignore|\.nvmrc|aos|cucumber(?:-paths)?\.mjs|package(?:-lock)?\.json|[\w.-]*stryker[\w.-]*\.mjs)$/,
  /^tsconfig\.base\.json$/,
  /^features\/tsconfig\.json$/,
  /^\.github\//,
  /^rattle\/tables\//,
  /^scripts\//,
  /^(?:packages\/(?:contracts|sandbox)|tools\/(?:runtime|test-gate))\/(?!features\/|specimens\/|fixtures\/)/,
  // The scenarios of the canary, which every run with mutation judges first.
  /^tools\/test-gate\/features\/(?:canary\.feature|steps\/canary\.ts)$/,
];

const CHANGE = `export const shown = true;
export const no = (yes: boolean): boolean => !yes;
`;

const STEPS = `import { Given } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { no, shown } from '../../src/chain.js';
Given('nothing', () => {});
Given('the value is shown', () => assert.equal(shown, true));
Given('no answers', () => assert.equal(typeof no(true), 'boolean'));
Given('no is not yes', () => assert.equal(no(true), false));
`;

/** What the steps of the canary import: the world of the suite, without the repositories its other steps make. */
const WORLD = `import { setWorldConstructor, Then as then, When as when, World } from '@cucumber/cucumber';
class Small extends World {
  readonly state: Record<string, unknown> = {};
}
setWorldConstructor(Small);
export const Then = then<Small>;
export const When = when<Small>;
`;

const feature = (name: string, ...steps: string[]) =>
  `Feature: ${name}\n` + steps.map((step) => `  Scenario: ${step}\n    Given ${step}\n`).join('');

const git = (directory: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();

interface Commit {
  /** Outside any run of the suite. */
  readonly place: string;
  /** The repository whose head is the commit that is judged. */
  readonly source: string;
}

/** A commit of the tree above: a suite of a few scenarios, then a change that they judge. */
function commitIn(place: string): Commit {
  const source = join(place, 'source');
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), text);
  };
  const files = git(ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0');
  for (const path of files)
    if (TREE.some((part) => part.test(path)) && existsSync(join(ROOT, path)))
      cpSync(join(ROOT, path), join(source, path), { verbatimSymlinks: true });
  const built = ['packages/contracts', 'packages/sandbox', 'tools/test-gate'];
  write('tsconfig.json', JSON.stringify({ files: [], references: built.map((path) => ({ path })) }));
  // The numbers of the gate, but a scenario that fills half a job and a first look of one scenario: the suite and its
  // first run are divided, and the looks leave something to the units.
  const policy = JSON.parse(readFileSync(join(ROOT, 'tools/test-gate/hosted-work.json'), 'utf8')) as {
    jobMs: number;
  };
  write(
    'tools/test-gate/hosted-work.json',
    JSON.stringify({ ...policy, scenarioMs: policy.jobMs / 2, mutantMs: 1, jobStartMs: 1 }),
  );
  const debt = { survivors: [] };
  write('tools/test-gate/mutation-debt.json', JSON.stringify(debt));
  write('tools/test-gate/features/steps/repository.ts', WORLD);
  write('packages/contracts/src/chain.ts', 'export {};\n');
  git(source, 'init', '--quiet', '--initial-branch=main');
  git(source, 'config', 'user.name', 'fixture');
  git(source, 'config', 'user.email', 'fixture@example.invalid');
  git(source, 'add', '--all');
  git(source, 'commit', '--quiet', '--message', 'first parent');
  write('packages/contracts/src/chain.ts', CHANGE);
  write('packages/contracts/features/steps/chain.ts', STEPS);
  write(
    'packages/contracts/features/chain.feature',
    feature('Chain', 'nothing', 'the value is shown', 'no answers', 'no is not yes'),
  );
  write('features/repository/outside.feature', feature('Outside the mutation profile', 'nothing'));
  git(source, 'add', '--all');
  git(source, 'commit', '--quiet', '--message', 'head');
  return { place, source };
}

/** What \`npm ci\` leaves: the packages of this tree, and the workspaces of the checkout. */
function install(checkout: string): void {
  const from = join(ROOT, 'node_modules');
  const into = join(checkout, 'node_modules');
  mkdirSync(join(into, '@architect-os'), { recursive: true });
  for (const name of readdirSync(from))
    if (name !== '@architect-os') symlinkSync(join(from, name), join(into, name));
  for (const name of readdirSync(join(from, '@architect-os')))
    symlinkSync(readlinkSync(join(from, '@architect-os', name)), join(into, '@architect-os', name));
}

Given('a commit of this tree with a small suite and a change', function () {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'aos-chain-')));
  this.cleanups.push(() => rmSync(place, { recursive: true, force: true }));
  this.state['commit'] = commitIn(place);
});

const commitOf = (world: ArchitectWorld) => world.state['commit'] as Commit;

/** What actions/checkout leaves of the commit and of its parent. */
function checkoutOf({ source }: Commit, checkout: string): void {
  git(source, 'clone', '--quiet', '--depth', '2', 'file://' + source, checkout);
}

Then('the commands of the gate load in a checkout that was never built', function () {
  const { place } = commitOf(this);
  const checkout = join(place, 'never-built');
  checkoutOf(commitOf(this), checkout);
  install(checkout);
  for (const entry of ['hosted-gate', 'gate', 'local-mutants', 'locked-command']) {
    const load = `await import('./tools/test-gate/src/infrastructure/${entry}.ts')`;
    const loaded = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', load], {
      cwd: checkout,
      env: { PATH: process.env['PATH'] },
      encoding: 'utf8',
    });
    assert.equal(loaded.status, 0, `${entry}: ${loaded.stderr}`);
  }
});

/** The file of the program that stands for \`gh\`: it answers for one run from what the player wrote of it. */
const GH = `const { readFileSync } = await import('node:fs');
const { repository, run, head, jobs, artifacts } = JSON.parse(readFileSync(process.env.CHAIN_RUN, 'utf8'));
const endpoint = process.argv.slice(2).find((word) => word.startsWith('repos/'));
const one = \`repos/\${repository}/actions/runs\`;
const page = (name, rows) => JSON.stringify([{ total_count: rows.length, [name]: rows }]);
if (endpoint === \`\${one}/\${run}\`) console.log(head);
else if (endpoint === \`\${one}/\${run}/attempts/1/jobs?per_page=100\`) console.log(page('jobs', jobs));
else if (endpoint === \`\${one}/\${run}/artifacts?per_page=100\`) console.log(page('artifacts', artifacts));
else if (endpoint.startsWith(\`\${one}?branch=main&event=\`)) console.log(page('workflow_runs', []));
else throw new Error(\`not a question of the gate: \${process.argv.slice(2).join(' ')}\`);
`;

/** What only a hosted machine has, or changes: none of it is played on this one. */
const HOSTED = /\bsudo\b|install-host-packages|\/usr\/lib\/postgresql|npm ci/;

/** This machine as a runner of GitHub, for one run on the commit. */
function machineOf(commit: Commit): Machine {
  const { place, source } = commit;
  const bin = join(place, 'bin');
  const state = join(place, 'run.json');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh.mjs'), GH);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec node ${join(bin, 'gh.mjs')} "$@"\n`, { mode: 0o700 });
  const sha = git(source, 'rev-parse', 'HEAD');
  // The head of the branch of a pull request, which is not the commit GitHub merges and judges.
  const run = { repository: 'fixture/chain', run: 7, head: 'b'.repeat(40) };
  const artifacts = new Artifacts(join(place, 'artifacts'));
  const jobs: object[] = [];
  let built: string | undefined;
  let rooms = 0;
  const github = {
    token: 'fixture',
    run_attempt: 1,
    event_name: 'pull_request',
    ref: 'refs/pull/1/merge',
    event: { inputs: { sha: '' } },
  };
  return {
    contexts: { github, job: { workflow_sha: sha } },
    artifacts,
    environment: {
      PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
      HOME: place,
      LANG: 'C.UTF-8',
      CHAIN_RUN: state,
      GITHUB_REPOSITORY: run.repository,
      GITHUB_RUN_ID: String(run.run),
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_SHA: sha,
      GITHUB_REF: github.ref,
      GITHUB_EVENT_NAME: github.event_name,
    },
    room() {
      const room = join(place, 'rooms', String(++rooms));
      const [checkout, temporary] = ['checkout', 'temporary'].map((name) => join(room, name)) as [
        string,
        string,
      ];
      for (const directory of [checkout, temporary]) mkdirSync(directory, { recursive: true });
      return { checkout, temporary };
    },
    checkout: (checkout) => checkoutOf(commit, checkout),
    instead(command, checkout) {
      if (/npm ci/.test(command)) install(checkout);
      // A build costs a minute and gives the same files in every job: the first job that builds gives it to the others.
      if (/tsc -b/.test(command) && built !== undefined)
        for (const path of buildsIn(built))
          cpSync(join(built, path), join(checkout, path), { recursive: true });
      if (/tsc -b/.test(command)) built ??= checkout;
      return HOSTED.test(command);
    },
    ended(name) {
      jobs.push({
        id: 100 + jobs.length,
        name,
        run_id: run.run,
        run_attempt: 1,
        head_sha: run.head,
        status: 'completed',
        conclusion: 'success',
      });
      const kept = artifacts.all.map(({ id, name: called }) => ({ id, name: called, expired: false }));
      writeFileSync(state, JSON.stringify({ ...run, jobs, artifacts: kept }));
    },
  };
}

const CALLER = 'gate / ';
const LEFT_OUT = ['gate-linux-record', 'gate-macos', 'sign'];
/** The one step of the jobs above that a pull request does not play: it keeps the count of a green main. */
const OF_MAIN = 'gate-linux: Upload base for the next run';

/** The directories a build writes in a checkout. */
const buildsIn = (checkout: string) =>
  globSync('*/*/dist', { cwd: checkout, exclude: (name) => name === 'node_modules' });

When(
  'a player runs the jobs of the gate, each in a checkout of its own',
  { timeout: 1_200_000 },
  function () {
    const commit = commitOf(this);
    const player = new WorkflowPlayer(commit.source, machineOf(commit));
    const proof = {
      result: 'success',
      outputs: { proved: 'true', commit: git(commit.source, 'rev-parse', 'HEAD') },
    };
    this.state['player'] = player;
    this.state['ended'] = player.play(
      '.github/workflows/gate-run.yml',
      CALLER,
      { 'gate-linux-proof': proof },
      LEFT_OUT,
    );
  },
);

Then('every job of the change ended, and the last one says {string}', function (said: string) {
  const { output } = this.state['player'] as WorkflowPlayer;
  assert.match(output, new RegExp(said));
});

Then('each value they gave each other is of the kind that its reader takes', function () {
  const { crossings } = this.state['player'] as WorkflowPlayer;
  const read = (path: string) => workflowIn(ROOT, path) as ReturnType<Workflows>;
  const { wires } = wiresOf(read, '.github/workflows/gate-run.yml');
  const notPlayed = [...LEFT_OUT, 'gate-linux-proof', OF_MAIN];
  const wrong = wires
    .filter(({ place }) => !notPlayed.some((name) => new RegExp(`^${name}(?::| /|$)`).test(place)))
    .flatMap(({ place, reader, shape }) => {
      const given = crossings.filter(
        (one) => one.reader === reader && textsOf(CALLER + place).test(one.place),
      );
      if (given.length === 0) return [`${place}: ${reader} was given nothing`];
      const other = given.filter(({ value }) => !textsOf(shape).test(value));
      return other.map((one) => `${one.place}: ${reader} is ${one.value}, and no ${shape}`);
    });
  assert.deepEqual(wrong, []);
});
