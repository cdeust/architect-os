// The event the job reads and the command it runs (features/event.feature, features/command.feature): `runLoop` with
// the adapters of GitHub on the loopback, the event file GitHub writes, and the description of the target.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTENT_MAX_BYTES } from '@architect-os/contracts';
import { githubForge, runLoop, TARGET_FILE } from '../../src/main.js';
import { loopEvent } from '../../src/infrastructure/workflow-event.js';
import { startGitHub, type GitHubServer } from './github-server.js';
import { artifactFiles, BRANCH, documentPath, REPOSITORY, Story } from './story.js';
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
  outputs: string;
  /** The bytes of the event file, when they are not the event written as JSON. */
  eventText?: string;
  /** The message every read of a forge that fails otherwise than by a refusal throws. */
  forgeFailure?: string;
}

const scene = (world: LoopWorld): Scene => world.state['loopCommand'] as Scene;

/** The run of the entry GitHub completed for a push of `step/demo`, as `workflow_run` carries it. */
const runOf = (head: string): Record<string, unknown> => ({
  event: 'push',
  path: '.github/workflows/loop-entry.yml',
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
    outputs: '',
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
    await stepBranch(this, told);
  },
);

Given(
  'the step branch holds the intent an operator merged, and a workflow pushed after it completed the entry',
  async function () {
    const told = new Story();
    told.artifact('intent');
    told.push(BRANCH, ['.github/workflows/loop-stage.yml']);
    await stepBranch(this, told);
  },
);

Given('the operator merged an unapproved {string}', async function (change: string) {
  const told = new Story();
  if (change === 'spec revert') {
    told.artifact('intent');
    told.artifact('spec');
    told.artifact('spec', { remove: true, approval: 'none' });
  } else {
    assert.equal(change, 'intent');
    told.artifact('intent', { approval: 'none' });
  }
  await stepBranch(this, told);
});

function mergedHistory(history: string) {
  const told = new Story();
  for (const action of history.split(', ')) {
    const [verb, document] = action.split(' ');
    assert.ok(verb === 'add' || verb === 'remove');
    assert.ok(document === 'intent' || document === 'spec' || document === 'plan');
    told.artifact(document, { remove: verb === 'remove' });
  }
  return told;
}

Given('the operator just merged {string}', async function (history: string) {
  await stepBranch(this, mergedHistory(history));
});

Given('the job observes a report after the operator merged {string}', async function (history: string) {
  const told = mergedHistory(history);
  told.push(BRANCH, ['reports/demo/pass.json']);
  await stepBranch(this, told);
});

Given('the pull request of the specification is open', function () {
  const told = scene(this).story!;
  told.open(BRANCH, told.refs[BRANCH]!, { paths: artifactFiles('spec') });
});

const feature =
  '# Intent: Read a file\n\nAuthor: Team\nStatus: ready\n\n## Problem\n\nUnclear.\n\n## Proposed outcome\n\nLire été.\n\n## Affected users and systems\n\nReaders.\n\n## Constraints\n\nLow.';
const source = '<!-- private note -->\n' + feature + '  \n';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

function serveIntent(server: GitHubServer, story: Story, problem?: string): void {
  const at = story.lastDocument!;
  const paths = story.commits[at]!.tree;
  assert.ok(Array.isArray(paths) && paths.includes(documentPath('intent')));
  const bytes = Buffer.from(problem === 'draft' ? source.replace('ready', 'draft') : source);
  if (problem === 'invalid UTF-8') bytes[bytes.length - 2] = 255;
  const sha = createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex');
  const entry = {
    path: problem === 'wrong path' ? 'steps/_review/other/intent.md' : documentPath('intent'),
    type: problem === 'submodule' ? 'commit' : 'blob',
    mode: problem === 'symlink' ? '120000' : '100644',
    size: problem === 'over limit' ? INTENT_MAX_BYTES + 1 : bytes.length,
    sha,
  };
  const tree = {
    truncated: problem === 'cut tree',
    tree: paths.map((path) =>
      path === documentPath('intent') ? entry : { path, type: 'blob', mode: '100644', sha: at },
    ),
  };
  if (problem === 'substituted content') bytes[bytes.length - 2] = 33;
  const blob = {
    encoding: 'base64',
    sha: problem === 'wrong blob' ? at : sha,
    size: bytes.length,
    content: bytes.toString('base64').replace(/(.{60})/g, '$1\n'),
  };
  if (problem === 'wrong length') blob.size++;
  if (problem === 'missing size') Reflect.deleteProperty(entry, 'size');
  if (problem === 'wrong byte count') {
    entry.size++;
    blob.size++;
  }
  if (problem === 'damaged base64') blob.content += '!';
  const root = '/repos/' + REPOSITORY + '/git/';
  server.faults.set(root + 'trees/' + at, { status: 200, body: JSON.stringify(tree) });
  server.faults.set(root + 'blobs/' + sha, {
    status: problem === 'unavailable blob' ? 502 : 200,
    body: JSON.stringify(blob),
  });
}

Then(
  'an unsuitable tree entry for {string} is refused before downloading a blob',
  function (problem: string) {
    const noBlob = ['cut tree', 'symlink', 'submodule', 'wrong path', 'over limit', 'missing size'].includes(
      problem,
    );
    assert.equal(
      scene(this).github!.requests.filter((r) => r.path.includes('/git/blobs/')).length,
      noBlob ? 0 : 1,
    );
  },
);

Then('the job fails to read the blob without publishing a decision', function () {
  const found = scene(this);
  assert.equal(found.code, 3);
  assert.match(
    found.stderr,
    /^architect-os loop: LOOP_FORGE_UNREADABLE: GET \/git\/blobs\/[0-9a-f]{40} 502\n$/,
  );
  assert.equal(found.stdout + found.summary, '');
  assert.equal(
    found.github!.requests.some((request) => request.method === 'POST'),
    false,
  );
});

Given('the intent of the execution commit has {string}', function (problem: string) {
  const found = scene(this);
  serveIntent(found.github!, found.story!, problem);
});

/** The job on the branch `told` wrote, served through the API on the loopback, its push completing the entry. */
async function stepBranch(world: LoopWorld, told: Story): Promise<void> {
  const server = await startGitHub(world, REPOSITORY, () => told.history());
  if (told.lastDocument) serveIntent(server, told);
  const target = JSON.parse(readFileSync(join(REPOSITORY_ROOT, TARGET_FILE), 'utf8')) as Record<
    string,
    unknown
  >;
  world.state['loopCommand'] = {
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
      GITHUB_OUTPUT: '/run/outputs',
    },
    argv: ['decide'],
    stdout: '',
    stderr: '',
    summary: '',
    outputs: '',
  } satisfies Scene;
}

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
      if (path === 'tools/plan/intent-form.json') return readFileSync(join(REPOSITORY_ROOT, path), 'utf8');
      throw new Error(`no file ${path}`);
    },
    appendText: (path, text) => {
      if (path === '/run/outputs') {
        found.outputs += text;
        return;
      }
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

/** The line a scenario writes, its head and the commit the stage starts from put in. */
const filled = (found: Scene, line: string): string =>
  line.replace('<head>', found.story!.refs[BRANCH]!).replace('<since>', found.story!.lastDocument!);

Then('the command exits {int} and writes {string}', function (code: number, line: string) {
  const found = scene(this);
  assert.equal(found.code, code);
  const written = filled(found, line);
  assert.equal(code === 0 ? found.stdout : found.stderr, `${written}\n`);
  assert.equal(code === 0 ? found.stderr : found.stdout, '');
});

Then('the summary of the run reads {string}', function (line: string) {
  const found = scene(this);
  const written = filled(found, line);
  assert.equal(found.summary, written === '' ? '' : `### The loop\n\n${written}\n`);
});

Then('the head carries the check {string}', function (title: string) {
  const found = scene(this);
  const posted = found.github!.requests.filter((request) => request.method === 'POST');
  assert.equal(posted.length, 1);
  const body = JSON.parse(posted[0]!.body) as { head_sha: string; output: { title: string } };
  assert.equal(body.head_sha, found.story!.refs[BRANCH]!);
  assert.equal(body.output.title, filled(found, title));
});

Then('the head is not the commit the stage starts from', function () {
  const told = scene(this).story!;
  assert.notEqual(told.refs[BRANCH], told.lastDocument);
});

Then('the forge was not read', function () {
  assert.deepEqual(scene(this).github!.requests, []);
});

Then('the job exports the stage {string} at the validated merge', function (stage: string) {
  const found = scene(this);
  assert.equal(
    found.outputs,
    `stage=${stage}\nstep_name=demo\nexecution_sha=${found.story!.lastDocument}\n` +
      `intent_source_sha256=${digest(source)}\nintent_feature_sha256=${digest(feature)}\n`,
  );
});

Then('the job exports no stage or commit', function () {
  assert.equal(scene(this).outputs, '');
});
