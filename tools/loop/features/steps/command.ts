// The event the job reads and the command it runs (features/event.feature, features/command.feature): `runLoop` with
// the adapters of GitHub on the loopback, the event file GitHub writes, and the description of the target.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BuildDispatchRefusal, githubForge, runLoop, verifyBuildDispatch } from '../../src/main.js';
import { LAUNCHER_TARGET } from '@architect-os/sandbox/delivery-target';
import { loopEvent } from '../../src/infrastructure/workflow-event.js';
import { startGitHub, type GitHubServer } from './github-server.js';
import { artifactFiles, BRANCH, documentPath, OPERATOR, REPOSITORY, Story, STRANGER } from './story.js';
import { Given, REPOSITORY_ROOT, Then, When, type LoopWorld } from './support.js';

interface Scene {
  event: Record<string, unknown>;
  story?: Story;
  base?: string;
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
  /** Where the description of the target is, when the job is one of another repository. */
  placed?: string;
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

Given('main moved since the branch was cut', function () {
  scene(this).story!.push('main', ['main-advanced.md']);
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
  const bytes = Buffer.from(
    problem === 'draft'
      ? source.replace('ready', 'draft')
      : problem?.startsWith('provider ')
        ? source.replace('Status: ready', 'Status: ready\nProvider: ' + problem.slice(9))
        : source,
  );
  if (problem === 'invalid UTF-8') bytes[bytes.length - 2] = 255;
  const sha = createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex');
  const entry = {
    path: problem === 'wrong path' ? 'steps/_review/other/intent.md' : documentPath('intent'),
    type: problem === 'submodule' ? 'commit' : 'blob',
    mode: problem === 'symlink' ? '120000' : '100644',
    size: bytes.length,
    sha,
  };
  const tree = {
    truncated: false,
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

/** The job on the branch `told` wrote, served through the API on the loopback, its push completing the entry. */
async function stepBranch(world: LoopWorld, told: Story): Promise<void> {
  const server = await startGitHub(world, REPOSITORY, told);
  if (told.lastDocument) serveIntent(server, told);
  const target = JSON.parse(readFileSync(join(REPOSITORY_ROOT, LAUNCHER_TARGET), 'utf8')) as Record<
    string,
    unknown
  >;
  world.state['loopCommand'] = {
    event: { workflow_run: runOf(told.refs[BRANCH]!) },
    story: told,
    base: told.refs['main']!,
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

function jobInputs(found: Scene) {
  return {
    env: found.env,
    readText: (path: string) => {
      if (path === '/run/event.json') return found.eventText ?? JSON.stringify(found.event);
      if (path === (found.placed ?? LAUNCHER_TARGET)) return JSON.stringify(found.target);
      if (path === 'tools/plan/intent-form.json') return readFileSync(join(REPOSITORY_ROOT, path), 'utf8');
      throw new Error(`no file ${path}`);
    },
  };
}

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

Then(
  /^the (Build|delivery) reread after "(.+)" returns "(.+)" without publishing a check$/,
  async function (reader: string, change: string, result: string) {
    const found = scene(this);
    const github = found.github!;
    const story = found.story!;
    const plan = story.pulls[2]!;
    const spec = story.pulls[1]!;
    const original = {
      step: 'demo',
      base_sha: found.base!,
      execution_sha: story.lastDocument!,
      accepted_intent_v1: { source_sha256: digest(source), feature_sha256: digest(feature) },
      provider: 'anthropic' as 'anthropic' | 'openai' | 'google',
    };
    const expected = structuredClone(original);
    let delivered = 'b'.repeat(40);
    const openBuild = () => {
      story.open('main', story.refs[BRANCH]!, { paths: ['src/built.ts'], headRef: 'deliver/demo' });
      return story.pulls.at(-1)!.headSha;
    };
    const changes: Record<string, () => void> = {
      'its pull request opened': () => (delivered = openBuild()),
      'another pull request opened': openBuild,
      'main advances': () => story.push('main', ['main-advanced.md']),
      'stale Plan approval': () => {
        story.reviews[plan.number] = [{ reviewer: OPERATOR, state: 'APPROVED', commit: plan.mergeCommit! }];
      },
      'revoked Plan approval': () => {
        story.reviews[plan.number] = [{ reviewer: OPERATOR, state: 'DISMISSED', commit: plan.headSha }];
      },
      'undeclared merger': () => {
        story.pulls[2] = { ...plan, mergedBy: STRANGER };
      },
      'withdrawn Spec approval': () =>
        story.reviews[spec.number]!.push({
          reviewer: OPERATOR,
          state: 'CHANGES_REQUESTED',
          commit: spec.headSha,
        }),
      'new branch head': () => story.push(BRANCH, ['new.md']),
      'wrong event': () => {
        found.event = { workflow_run: { ...runOf(story.refs[BRANCH]!), event: 'pull_request' } };
      },
      'missing target accounts': () => {
        delete found.target!['operators'];
      },
      'another step': () => {
        expected.step = 'other';
      },
      'another execution': () => {
        expected.execution_sha = story.refs[BRANCH]!;
      },
      'another base': () => {
        expected.base_sha = plan.headSha;
      },
      'another source digest': () => {
        expected.accepted_intent_v1.source_sha256 = digest(feature);
      },
      'another provider': () => {
        expected.provider = 'openai';
      },
      'another feature digest': () => {
        expected.accepted_intent_v1.feature_sha256 = digest(source);
      },
      'substituted intent': () => serveIntent(github, story, 'substituted content'),
      'API failure': () => github.faults.set(`/repos/${REPOSITORY}/pulls/`, { status: 502, body: 'private' }),
    };
    changes[change]!();
    const start = github.requests.length;
    const inputs = jobInputs(found);
    const reread =
      reader === 'Build'
        ? verifyBuildDispatch(expected, inputs)
        : verifyBuildDispatch(expected, inputs, delivered);
    if (result === 'verified') {
      const actual = await reread;
      assert.deepEqual(actual, original);
      assert.notEqual(actual, expected);
      assert.notEqual(actual.accepted_intent_v1, expected.accepted_intent_v1);
      const requests = github.requests.slice(start);
      for (const pull of story.pulls.slice(0, 3)) {
        const prefix = '/repos/' + REPOSITORY + '/pulls/' + pull.number;
        assert.ok(requests.some((r) => r.path === prefix));
        assert.ok(requests.some((r) => r.path.startsWith(prefix + '/reviews?')));
      }
    } else {
      const refused = await reread.then(
        () => undefined,
        (error: unknown) => error as Error,
      );
      assert.equal(refused?.message, result);
      // The one refusal whose text a job may write in its log: it names a move, and nothing else.
      const code = refused instanceof BuildDispatchRefusal ? refused.code : undefined;
      assert.equal(code, result === 'LOOP_HEAD_SUPERSEDED' ? result : undefined);
    }
    assert.ok(github.requests.slice(start).every((r) => r.method === 'GET'));
  },
);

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
