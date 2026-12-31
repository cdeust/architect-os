// The event the job reads and the command it runs (features/event.feature, features/command.feature): `runLoop` with
// the adapters of GitHub on the loopback, the event file GitHub writes, and the description of the target.
import assert from 'node:assert/strict';
import { githubForge, runLoop } from '../../src/main.js';
import { loopEvent } from '../../src/infrastructure/workflow-event.js';
import {
  digest,
  feature,
  jobInputs,
  runOf,
  scene,
  serveIntent,
  source,
  stepBranch,
  type Scene,
} from './command-scene.js';
import { artifactFiles, BRANCH, REPOSITORY, Story } from './story.js';
import { Given, Then, When } from './support.js';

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

Given('main moved since the branch was cut', function () {
  scene(this).story!.push('main', ['main-advanced.md']);
});

Given('the pull request of the specification is open', function () {
  const told = scene(this).story!;
  told.open(BRANCH, told.refs[BRANCH]!, { paths: artifactFiles('spec') });
});

Then(
  'an unsuitable tree entry for {string} is refused before downloading a blob',
  function (problem: string) {
    const noBlob = ['symlink', 'submodule', 'wrong path', 'missing size'].includes(problem);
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

Given('the environment of the job has no {string}', function (name: string) {
  scene(this).env[name] = undefined;
});

Given('the field {string} of the target is {string}', function (field: string, value: string) {
  scene(this).target![field] = JSON.parse(value) as unknown;
});

/** The job of a repository the launcher does not own: its event is of that repository, and its description beside it. */
function runsIn(found: Scene, repository: string): Record<string, unknown> {
  const run = found.event['workflow_run'] as Record<string, unknown>;
  run['head_repository'] = { full_name: repository };
  Object.assign(found.env, { GITHUB_REPOSITORY: repository, RUNNER_TEMP: '/run/temp' });
  found.placed = '/run/temp/target.json';
  const target = found.target!;
  const requires = {
    ...(target['requires'] as object),
    gate: 'none',
    ci: { workflow: 'Tests', jobs: ['test'] },
  };
  return (found.target = { ...target, repository, destination: 'aos', appendOnly: [], requires });
}

Given(
  'the job runs in the repository {string}, whose description has {string} set to {string}',
  function (repository: string, field: string, value: string) {
    runsIn(scene(this), repository)[field] = JSON.parse(value) as unknown;
  },
);

Given('the job runs in the repository {string}, whose description declares a gate', function (name: string) {
  const target = runsIn(scene(this), name);
  target['requires'] = { ...(target['requires'] as object), gate: { command: ['true'] } };
});

Then('the command exits 2 and refuses the gate of the description', function () {
  const { code, stdout, stderr } = scene(this);
  assert.deepEqual([code, stdout], [2, '']);
  assert.match(stderr, /^architect-os loop: LOOP_TARGET_INVALID: \$\.requires\.gate /);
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
    ...jobInputs(found),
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
  line
    .replace('<head>', found.story!.refs[BRANCH]!)
    .replace('<since>', found.story!.lastDocument!)
    .replace('<base>', found.base!);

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
      `intent_source_sha256=${digest(source)}\nintent_feature_sha256=${digest(feature)}\nprovider=anthropic\n` +
      (stage === 'build' ? `base_sha=${found.base}\n` : ''),
  );
});

Then('the job exports no stage or commit', function () {
  assert.equal(scene(this).outputs, '');
});

Then('the job exports the accepted provider {string} and its bound intent', function (provider: string) {
  const found = scene(this),
    approved = source.replace('Status: ready', 'Status: ready\nProvider: ' + provider),
    canonical = feature.replace('Status: ready', 'Status: ready\nProvider: ' + provider);
  assert.equal(
    found.outputs,
    `stage=spec\nstep_name=demo\nexecution_sha=${found.story!.lastDocument}\nintent_source_sha256=${digest(approved)}\nintent_feature_sha256=${digest(canonical)}\nprovider=${provider}\n`,
  );
});
