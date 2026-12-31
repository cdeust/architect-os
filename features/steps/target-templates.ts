// The rules of plugins/architect-os/templates/target (docs/design/journal/510.md): the files a repository commits on its
// default branch to be worked by the loop, each rule with the edits a person could make against it.
import { After } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseDeliveryTarget, requiredStepChecks } from '@architect-os/sandbox/delivery-target';
import { ERROR_BASE_PATH, readErrorBase } from '../../packages/sandbox/src/error-base.js';
import { loopPathOf, loopPaths } from '../../tools/deliver/src/domain/loop-paths.js';
import { foreignTarget, launcherCommit, type ForeignTarget } from '../support/foreign-target.js';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, stored, Then, When } from './helpers.js';

type Files = Record<string, string>;
type Permissions = Record<string, string>;
interface Job {
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
  secrets?: Record<string, string>;
  permissions?: Permissions;
}
interface Declared {
  readonly required?: boolean;
}
interface Workflow {
  on: Record<string, unknown> & {
    workflow_call?: { inputs?: Record<string, Declared>; secrets?: Record<string, Declared> } | null;
  };
  permissions?: Permissions;
  concurrency?: unknown;
  jobs: Record<string, Job>;
}

const FOLDER = join(ROOT, 'plugins/architect-os/templates/target');
const TARGET = '.aos/target.json';
const WORKFLOWS = '.github/workflows/';
const ENTRY = WORKFLOWS + 'loop-entry.yml';
const STAGE = WORKFLOWS + 'loop-stage.yml';
const INTENT = WORKFLOWS + 'intent-delivery.yml';
const UPSTREAM = WORKFLOWS + 'upstream-branch.yml';
const PLACE = 'LAUNCHER_COMMIT';

const templates = (): Files =>
  Object.fromEntries(
    readdirSync(FOLDER, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path.slice(FOLDER.length + 1), readFileSync(path, 'utf8')]),
  );
const own = (path: string) => parse(readFileSync(join(ROOT, path), 'utf8')) as Workflow;
const workflowOf = (files: Files, path: string) => parse(files[path]!) as Workflow;
const targetOf = (files: Files) => {
  const parsed = parseDeliveryTarget(JSON.parse(files[TARGET]!));
  assert.ok(parsed.ok, 'the schema');
  return parsed.target;
};

/** Each call to the launcher: the job, the path of the called file and the commit it is called at. */
function callsOf(files: Files) {
  return Object.keys(files)
    .filter((path) => path.startsWith(WORKFLOWS) && path !== ENTRY)
    .flatMap((path) => Object.values(workflowOf(files, path).jobs))
    .map((job) => {
      const [, called = '', at = ''] = /^cdeust\/architect-os\/([^@]+)@(.+)$/.exec(job.uses ?? '') ?? [];
      return { job, called, at };
    });
}

/** What the jobs of a workflow ask for, together: `write` holds `read`. */
function asked({ jobs, permissions = {} }: Workflow): Permissions {
  const all = Object.values(jobs).flatMap((job) => Object.entries(job.permissions ?? permissions));
  return Object.fromEntries(all.toSorted(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The names a call gives are the ones the called file declares, and none it requires is left out. */
function assertGiven(given: object = {}, declared: Readonly<Record<string, Declared>> = {}): void {
  const names = Object.keys(given);
  for (const name of names) assert.ok(declared[name], name);
  for (const [name, { required }] of Object.entries(declared))
    assert.ok(!required || names.includes(name), name);
}

const RULES: Readonly<Record<string, (files: Files) => void>> = {
  'the files are those the loop owns': (files) => {
    for (const path of Object.keys(files)) assert.ok(loopPathOf(path), path);
    for (const path of loopPaths().filter((one) => !one.endsWith('/'))) assert.ok(path in files, path);
  },
  'the entry is the one of the loop': (files) => assert.deepEqual(workflowOf(files, ENTRY), own(ENTRY)),
  'the events are those of the loop': (files) => {
    const { workflow_run } = own(STAGE).on;
    assert.deepEqual(workflowOf(files, STAGE).on, { workflow_run });
    assert.deepEqual(workflowOf(files, INTENT).on, own(INTENT).on);
    const { destination } = JSON.parse(files[TARGET]!) as { destination: string };
    assert.deepEqual(workflowOf(files, UPSTREAM).on, { push: { branches: [destination] } });
  },
  'the owner alone sends the form': (files) => {
    const [job] = Object.values(workflowOf(files, INTENT).jobs);
    assert.equal(
      job!.if,
      'github.actor == github.repository_owner && github.triggering_actor == github.repository_owner ' +
        "&& github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    );
  },
  'each call is frozen, and names its commit': (files) => {
    for (const { job, at } of callsOf(files)) assert.deepEqual([at, job.with?.['launcher']], [PLACE, PLACE]);
  },
  'each call gives what the called file declares': (files) => {
    for (const { job, called } of callsOf(files)) {
      assert.ok(existsSync(join(ROOT, called)), called);
      const { on } = own(called);
      assert.ok('workflow_call' in on, called);
      assertGiven(job.with, on.workflow_call?.inputs);
      assertGiven(job.secrets, on.workflow_call?.secrets);
      for (const [name, value] of Object.entries(job.secrets ?? {}))
        assert.equal(value, '${{ secrets.' + name + ' }}');
    }
  },
  'each call has the permissions of its jobs, no more': (files) => {
    const [[stage], [intent], [upstream], [form]] = [
      workflowOf(files, STAGE),
      workflowOf(files, INTENT),
      workflowOf(files, UPSTREAM),
      own(INTENT),
    ].map(({ jobs }) => Object.values(jobs)) as [Job[], Job[], Job[], Job[]];
    assert.deepEqual(stage!.permissions, asked(own(STAGE)));
    assert.deepEqual(upstream!.permissions, asked(own(UPSTREAM)));
    // The jobs of stage-delivery.yml take what their caller has: the form of this repository says how much.
    assert.deepEqual(intent!.permissions, form!.permissions);
    for (const path of [STAGE, INTENT, UPSTREAM])
      assert.deepEqual(workflowOf(files, path).permissions, {}, path);
  },
  // tools/deliver/src/infrastructure/gh-forge.ts reads `loop / loop / build` in the run of a target.
  'the job that calls the stage has the name a delivery reads': (files) =>
    assert.deepEqual(Object.keys(workflowOf(files, STAGE).jobs), ['loop']),
  // The called file has its group: a caller in the same one would wait for itself.
  'no caller has a concurrency group': (files) => {
    for (const path of [STAGE, INTENT, UPSTREAM])
      assert.equal(workflowOf(files, path).concurrency, undefined, path);
  },
  'the description is one the loop reads': (files) => {
    const { trialPrefix, workPrefix, upstream } = targetOf(files);
    // The workflow of the project runs for the branches of one name alone (`branches: ['*']`).
    for (const prefix of [trialPrefix, workPrefix]) assert.ok(!prefix.includes('/'), prefix);
    assert.ok(upstream, 'the repository of the maintainer');
  },
  'the checks are played by the installed environment': (files) => {
    const { environment } = targetOf(files).prepare!;
    for (const check of requiredStepChecks(JSON.parse(files[TARGET]!))) {
      assert.ok(typeof check !== 'string');
      assert.ok(check.command.join(' ').includes(environment + '/bin/python '), check.name);
    }
  },
  'the preparation installs exact versions, never built': (files) => {
    const { environment, commands } = targetOf(files).prepare!;
    const [create, install, ...others] = commands;
    assert.deepEqual([create, others], [['python3', '-m', 'venv', environment], []]);
    const pip = [environment + '/bin/python', '-m', 'pip', 'install', '--no-deps', '--only-binary', ':all:'];
    assert.deepEqual(install!.slice(0, pip.length), pip);
    for (const name of install!.slice(pip.length)) assert.match(name, /^[a-z]+==\d+(?:\.\d+)+$/);
  },
  'the ledger of errors is one the Step reads': (files) =>
    assert.notEqual(typeof readErrorBase(files[ERROR_BASE_PATH]!), 'string'),
};

const edited = (files: Files, path: string, from: string, to: string): void => {
  assert.ok(files[path]!.includes(from), from);
  files[path] = files[path]!.replace(from, to);
};
const at = (path: string, from: string, to: string) => (files: Files) => edited(files, path, from, to);

/** One edit a person could make, by the words of the feature. */
const BREAKS: Readonly<Record<string, (files: Files) => void>> = {
  "without the workflow of the maintainer's branch": (files) => delete files[UPSTREAM],
  'with a file the loop would publish to a maintainer': (files) => (files['LOOP.md'] = 'The loop.\n'),
  'whose entry takes a secret': at(
    ENTRY,
    "run: 'true'",
    "run: 'true'\n        env: { KEY: '${{ secrets.KEY }}' }",
  ),
  'whose stage waits for another workflow': at(STAGE, '[Loop entry]', '[Pygments]'),
  'whose stage starts on a pull request': at(STAGE, 'on:\n', 'on:\n  pull_request_target:\n'),
  "whose maintainer's branch follows another branch": at(UPSTREAM, '[aos]', '[master]'),
  'whose form has no intent': at(INTENT, 'intent:\n', 'text:\n'),
  'whose form can be sent by anyone': at(INTENT, 'github.actor == github.repository_owner\n', 'true\n'),
  'that calls the last commit of a branch': at(STAGE, '@' + PLACE, '@main'),
  'whose form calls the last commit of a branch': at(INTENT, '@' + PLACE, '@main'),
  "whose maintainer's branch calls the last commit of a branch": at(UPSTREAM, '@' + PLACE, '@main'),
  'whose stage names another commit than the one it calls': at(STAGE, 'launcher: ' + PLACE, 'launcher: main'),
  'that calls one commit and names another': at(INTENT, 'launcher: ' + PLACE, 'launcher: main'),
  "whose maintainer's branch names no commit": at(UPSTREAM, 'launcher: ' + PLACE, 'other: ' + PLACE),
  'that calls a file the loop does not have': at(UPSTREAM, 'upstream-branch.yml@', 'upstream.yml@'),
  'that does not pass the subscription': at(
    STAGE,
    '      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n',
    '',
  ),
  'that passes a secret nobody asked for': at(
    STAGE,
    'secrets:\n',
    'secrets:\n      KEY: ${{ secrets.KEY }}\n',
  ),
  'that passes one secret under the name of another': at(
    STAGE,
    '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}',
    '${{ secrets.AOS_DELIVERY_APP_PRIVATE_KEY }}',
  ),
  'that gives a call fewer permissions than its jobs ask for': at(STAGE, 'checks: write', 'checks: read'),
  'that gives a call more permissions than its jobs ask for': at(
    INTENT,
    'contents: write',
    'contents: write\n      packages: write',
  ),
  'whose workflow has permissions of its own': at(
    STAGE,
    'permissions: {}',
    'permissions: { contents: read }',
  ),
  'whose job has another name': at(STAGE, '  loop:\n', '  stage:\n'),
  'whose stage waits in the group of the called file': at(STAGE, 'jobs:\n', 'concurrency: loop\njobs:\n'),
  'whose description the schema refuses': at(TARGET, '"gate": "none"', '"gate": { "command": ["true"] }'),
  'whose trial branch has a slash': at(TARGET, '"aos-trial-"', '"aos/trial-"'),
  'whose check is played by the Python of the machine': at(
    TARGET,
    '"/home/runner/aos-environment/bin/python",\n            "-m",\n            "pytest"',
    '"python3",\n            "-m",\n            "pytest"',
  ),
  'whose preparation installs any version': at(TARGET, '"pytest==9.2.0"', '"pytest"'),
  'whose preparation builds a package': at(TARGET, '":all:"', '":none:"'),
  'whose ledger is broken': at(ERROR_BASE_PATH, '"version": 1', '"version": 0'),
};

/** The rules a set of files breaks, in their order. */
const broken = (files: Files): string[] =>
  Object.entries(RULES).flatMap(([name, rule]) => {
    try {
      rule(files);
      return [];
    } catch (error) {
      return [`${name}: ${(error as Error).message}`];
    }
  });

Then('the files of a target hold every rule', function () {
  assert.deepEqual(broken(templates()), []);
});

Then(/^a copy of the files of a target (.+) is refused with "(.+)"$/, function (kind: string, rule: string) {
  const change = BREAKS[kind];
  assert.ok(change, kind);
  const files = templates();
  change(files);
  const [first = 'no rule'] = broken(files);
  assert.ok(first.startsWith(rule + ':'), first);
});

const targets = (world: ArchitectWorld) => stored<ForeignTarget>(world, 'settled target');
After(function (this: ArchitectWorld) {
  if (this.state['settled target']) rmSync(targets(this).temp, { recursive: true, force: true });
});

function commit(world: ArchitectWorld, files: Files): void {
  const { repository, destination } = targetOf(files);
  world.state['settled target'] = foreignTarget(files, launcherCommit(), repository);
  assert.equal(destination, 'aos', 'the default branch the scenario commits on');
}

When('the files of a target are settled at the commit of the launcher', function () {
  const settled = Object.entries(templates()).map(([path, text]) => [
    path,
    text.replaceAll(PLACE, launcherCommit()),
  ]);
  commit(this, Object.fromEntries(settled) as Files);
});
When('the files of a target are committed as they are', function () {
  commit(this, templates());
});

function place({ env, temp }: ForeignTarget) {
  const output = join(temp, 'output');
  const args = ['--import', 'tsx', join(ROOT, 'scripts/place-target.mjs')];
  const { status, stderr } = spawnSync(process.execPath, args, {
    cwd: ROOT,
    env: { ...env, GITHUB_OUTPUT: output },
    encoding: 'utf8',
  });
  return { status, stderr, output: existsSync(output) ? readFileSync(output, 'utf8') : '' };
}

Then(
  'a job of the loop places that target, whose pull requests are opened by {string}',
  function (application: string) {
    const placed = place(targets(this));
    assert.deepEqual(placed, { status: 0, stderr: '', output: `application=${application}\n` });
  },
);
Then('a job of the loop refuses that target with {string}', function (refusal: string) {
  assert.deepEqual(place(targets(this)), { status: 1, stderr: refusal + '\n', output: '' });
});
