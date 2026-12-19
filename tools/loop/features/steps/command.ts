// The event the job reads and the command it runs (features/event.feature, features/command.feature): `runLoop` with
// the adapters of GitHub on the loopback, the event file GitHub writes, and the description of the target.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { githubForge, runLoop, TARGET_FILE } from '../../src/main.js';
import { ENTRY_WORKFLOW, loopEvent } from '../../src/infrastructure/workflow-event.js';
import { startGitHub, type GitHubServer } from './github-server.js';
import { BRANCH, REPOSITORY, Story } from './story.js';
import { Given, REPOSITORY_ROOT, Then, When, type LoopWorld } from './support.js';

interface Scene {
  event: Record<string, unknown>;
  story?: Story;
  target?: Record<string, unknown>;
  env: Record<string, string | undefined>;
  argv: string[];
  github?: GitHubServer;
  read?: ReturnType<typeof loopEvent>;
  code?: number;
  stdout: string;
  stderr: string;
  summary: string;
  /** The bytes of the event file, when they are not the event written as JSON. */
  eventText?: string;
  /** The message every read of a forge that fails otherwise than by a refusal throws. */
  forgeFailure?: string;
}

const scene = (world: LoopWorld): Scene => world.state['loopCommand'] as Scene;

/** The run of the entry GitHub completed for a push of `step/demo`, as `workflow_run` carries it. */
const runOf = (head: string): Record<string, unknown> => ({
  event: 'push',
  path: ENTRY_WORKFLOW,
  conclusion: 'success',
  head_branch: BRANCH,
  head_sha: head,
  head_repository: { full_name: REPOSITORY },
});

Given('the run of the entry completed for a push of the step branch', function () {
  this.state['loopCommand'] = {
    event: { workflow_run: runOf('b'.repeat(40)) },
    env: {},
    argv: ['decide'],
    stdout: '',
    stderr: '',
    summary: '',
  } satisfies Scene;
});

Given('its field {string} is {string}', function (field: string, value: string) {
  const run = scene(this).event['workflow_run'] as Record<string, unknown>;
  run[field] = JSON.parse(value) as unknown;
});

Given('the event is {string}', function (value: string) {
  scene(this).event = JSON.parse(value) as Record<string, unknown>;
});

When('the job reads the event', function () {
  scene(this).read = loopEvent(scene(this).event, REPOSITORY);
});

Then('the job decides on the branch {string} of the step {string}', function (branch: string, name: string) {
  assert.deepEqual(scene(this).read, { branch, name, head: 'b'.repeat(40) });
});

Then('the job refuses the event with {string}', function (refusal: string) {
  assert.deepEqual(scene(this).read, { refusal });
});

Given(
  'the step branch holds the intent an operator merged, and the push of its merge completed the entry',
  async function () {
    const told = new Story();
    told.artifact('intent');
    const server = await startGitHub(this, REPOSITORY, () => told.history());
    const target = JSON.parse(readFileSync(join(REPOSITORY_ROOT, TARGET_FILE), 'utf8')) as Record<
      string,
      unknown
    >;
    this.state['loopCommand'] = {
      event: { workflow_run: runOf(told.refs[BRANCH]!) },
      story: told,
      target,
      github: server,
      env: {
        GITHUB_EVENT_PATH: '/run/event.json',
        GITHUB_REPOSITORY: REPOSITORY,
        GITHUB_TOKEN: server.token,
        GITHUB_API_URL: server.api,
        GITHUB_STEP_SUMMARY: '/run/summary.md',
      },
      argv: ['decide'],
      stdout: '',
      stderr: '',
      summary: '',
    } satisfies Scene;
  },
);

Given('the environment of the job has no {string}', function (name: string) {
  scene(this).env[name] = undefined;
});

Given('the field {string} of the target is {string}', function (field: string, value: string) {
  scene(this).target![field] = JSON.parse(value) as unknown;
});

Given('the target leaves out its operators', function () {
  delete scene(this).target!['operators'];
});

Given('the command is given {string}', function (argv: string) {
  scene(this).argv = argv === '' ? [] : argv.split(' ');
});

Given('the event file holds {string}', function (text: string) {
  scene(this).eventText = text;
});

Given('the forge fails with the message {string}', function (message: string) {
  scene(this).forgeFailure = message;
});

Given('the API fails every read of a pull request', function () {
  scene(this).github!.faults.set(`/repos/${REPOSITORY}/pulls/`, { status: 502, body: '{}' });
});

When('the job runs the command', async function () {
  const found = scene(this);
  found.code = await runLoop({
    argv: found.argv,
    env: found.env,
    readText: (path) => {
      if (path === '/run/event.json') return found.eventText ?? JSON.stringify(found.event);
      if (path === TARGET_FILE) return JSON.stringify(found.target);
      throw new Error(`no file ${path}`);
    },
    appendText: (path, text) => {
      assert.equal(path, '/run/summary.md');
      found.summary += text;
    },
    stdout: { write: (text: string) => (found.stdout += text) },
    stderr: { write: (text: string) => (found.stderr += text) },
    forge: found.forgeFailure === undefined ? githubForge : () => failing(found.forgeFailure!),
  });
});

/** A forge whose every read throws an error that is no refusal of the forge. */
function failing(message: string): ReturnType<typeof githubForge> {
  const fail = (): never => {
    throw new TypeError(message);
  };
  const reader = new Proxy({}, { get: () => fail });
  return { reader, publisher: { publish: fail } } as unknown as ReturnType<typeof githubForge>;
}

Then('the command exits {int} and writes {string}', function (code: number, line: string) {
  const found = scene(this);
  assert.equal(found.code, code);
  const head = found.story!.refs[BRANCH]!;
  const written = line.replace('<head>', head);
  assert.equal(code === 0 ? found.stdout : found.stderr, `${written}\n`);
  assert.equal(code === 0 ? found.stderr : found.stdout, '');
});

Then('the summary of the run reads {string}', function (line: string) {
  const found = scene(this);
  const written = line.replace('<head>', found.story!.refs[BRANCH]!);
  assert.equal(found.summary, written === '' ? '' : `### The loop\n\n${written}\n`);
});

Then('the head carries the check {string}', function (title: string) {
  const found = scene(this);
  const posted = found.github!.requests.filter((request) => request.method === 'POST');
  assert.equal(posted.length, 1);
  const body = JSON.parse(posted[0]!.body) as { head_sha: string; output: { title: string } };
  assert.equal(body.head_sha, found.story!.refs[BRANCH]!);
  assert.equal(body.output.title, title);
});

Then('the forge was not read', function () {
  assert.deepEqual(scene(this).github!.requests, []);
});
