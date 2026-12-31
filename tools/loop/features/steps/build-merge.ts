// The merge of the pull request of a Build (features/build-merge.feature): the command with the adapter of GitHub on the
// loopback, then with the forge in memory, which must say the same.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DECLARED_TARGET, LAUNCHER_TARGET } from '@architect-os/sandbox/delivery-target';
import type { ForgeReader } from '../../src/domain/ports.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { githubForge, runLoop } from '../../src/main.js';
import { startGitHub, type GitHubServer } from './github-server.js';
import { OPERATOR, REPOSITORY, SECOND_OPERATOR, Story, STRANGER, type PullShape } from './story.js';
import { Given, REPOSITORY_ROOT, Then, When, type LoopWorld } from './support.js';

type Description = Record<string, unknown> | undefined;

interface Run {
  code: number;
  stdout: string;
  stderr: string;
  summary: string;
  outputs: string;
}

interface Scene {
  readonly story: Story;
  readonly before: string;
  /** The description of the target at the commits around the merge. */
  readonly described: { before: Description; after: Description };
  readonly env: Record<string, string | undefined>;
  github?: GitHubServer;
  run?: Run;
}

const scene = (world: LoopWorld): Scene => world.state['buildMerge'] as Scene;

/** The description of this repository, as the one of a fork whose checks are declared. */
function description(): Record<string, unknown> {
  const own = JSON.parse(readFileSync(join(REPOSITORY_ROOT, LAUNCHER_TARGET), 'utf8')) as Record<
    string,
    unknown
  >;
  const step = { outcome: 'passed', checks: [{ name: 'test', command: ['make', 'test'], limitSeconds: 60 }] };
  return {
    ...own,
    operators: [OPERATOR, SECOND_OPERATOR],
    appendOnly: [],
    requires: { step, gate: 'none', ci: 'none' },
    upstream: {
      repository: 'maintainer/project',
      branch: 'master',
      author: { name: 'Ada Lovelace', email: 'ada@example.invalid' },
    },
  };
}

/** How a merge departs from a squash an operator approved on its head and merged. */
const SHAPES: Readonly<Record<string, Partial<PullShape>>> = {
  'as a squash': {},
  'as a merge of two parents': { squash: false },
  'as a rebase of two commits': { squash: false, rebase: [['src/a.ts'], ['src/b.ts']] },
  'approved and commented on after': { approval: 'commented' },
  'from a fork': { headRepository: 'stranger/architect-os' },
  'from a deleted fork': { headRepository: null },
  'by an undeclared account': { by: STRANGER },
  'without approval': { approval: 'none' },
  'approved on an earlier commit': { approval: 'earlier' },
  'with the approval withdrawn': { approval: 'withdrawn' },
  'recorded as a push': { recorded: 'push' },
  'recorded twice': { recorded: 'twice' },
  'not recorded': { recorded: 'nothing' },
};

/** What the forge says otherwise once the merge is made. */
const SAID: Readonly<Record<string, (told: Story) => void>> = {
  'missing from the pull requests': (told) => void told.pulls.pop(),
  'which two pull requests claim': (told) => void told.pulls.push({ ...told.pulls.at(-1)!, number: 99 }),
};

function start(world: LoopWorld, act: (told: Story) => void): void {
  const story = new Story();
  // A Build merged before: neither its record nor its pull request is the one of the push.
  story.merge('main', { paths: ['src/earlier.ts'], headRef: 'deliver/earlier', squash: true });
  const before = story.refs['main']!;
  act(story);
  world.state['buildMerge'] = {
    story,
    before,
    described: { before: description(), after: description() },
    env: {},
  } satisfies Scene;
}

Given('the default branch of a target, and a commit pushed on it', function () {
  start(this, (told) => void told.push('main', ['src/pushed.ts']));
});

Given(
  /^the default branch of a target, and the (?:Build of "demo"|pull request of "([^"]*)") merged into it(?:,? (.+))?$/,
  function (this: LoopWorld, headRef: string | null, how: string | null) {
    const way = how ?? 'as a squash';
    assert.ok(SHAPES[way] ?? SAID[way], `no way "${way}"`);
    start(this, (told) => {
      const regular = { paths: ['src/a.ts'], squash: true, headRef: headRef ?? 'deliver/demo' };
      told.merge('main', { ...regular, ...SHAPES[way] });
      SAID[way]?.(told);
    });
  },
);

Given('before the merge the target had no description', function () {
  scene(this).described.before = undefined;
  scene(this).described.after = undefined;
});

Given('before the merge the target had no description, and after it the regular one', function () {
  scene(this).described.before = undefined;
});

Given('before the merge the target had {string} absent', function (key: string) {
  delete scene(this).described.before![key];
});

Given('before the merge the target had {string} at {string}', function (key: string, value: string) {
  scene(this).described.before![key] = value;
});

Given('the job runs with {string} at {string}', function (name: string, value: string) {
  scene(this).env[name] = value;
});

Given('the job runs without {string}', function (name: string) {
  scene(this).env[name] = undefined;
});

/** The history, with the description of the target in the commits around the merge. */
function described({ story, before, described: held }: Scene) {
  const history = story.history();
  const after = history.refs['main']!;
  const at = (sha: string, target: Description) => {
    const commit = history.commits[sha]!;
    if (target === undefined) return { [sha]: commit };
    const files = { [DECLARED_TARGET]: Buffer.from(JSON.stringify(target)) };
    return { [sha]: { ...commit, tree: [...commit.tree, DECLARED_TARGET], files } };
  };
  return {
    ...history,
    commits: { ...history.commits, ...at(before, held.before), ...at(after, held.after) },
  };
}

/** The API answers the tree and the bytes of the description, at each commit that holds one. */
function serveDescriptions(server: GitHubServer, s: Scene): void {
  const root = `/repos/${REPOSITORY}/git/`;
  for (const [commit, { tree, files }] of Object.entries(described(s).commits)) {
    const held = files?.[DECLARED_TARGET];
    if (held === undefined) continue;
    const bytes = Buffer.from(held);
    const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    const entries = tree.map((path) => {
      const own = path === DECLARED_TARGET ? { size: bytes.length, sha } : { sha: commit };
      return { path, type: 'blob', mode: '100644', ...own };
    });
    const blob = { encoding: 'base64', sha, size: bytes.length, content: bytes.toString('base64') };
    const answer = { truncated: false, tree: entries };
    server.faults.set(`${root}trees/${commit}`, { status: 200, body: JSON.stringify(answer) });
    server.faults.set(`${root}blobs/${sha}`, { status: 200, body: JSON.stringify(blob) });
  }
}

async function command(s: Scene, server: GitHubServer, reader?: ForgeReader): Promise<Run> {
  const run: Run = { code: -1, stdout: '', stderr: '', summary: '', outputs: '' };
  run.code = await runLoop({
    argv: ['merged-build'],
    env: {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_SHA: s.story.refs['main'],
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_TOKEN: server.token,
      GITHUB_API_URL: server.api,
      GITHUB_STEP_SUMMARY: '/run/summary',
      GITHUB_OUTPUT: '/run/outputs',
      ...s.env,
    },
    readText: (path) => assert.fail(`${path} is read`),
    appendText: (path, text) => {
      if (path === '/run/summary') run.summary += text;
      else {
        assert.equal(path, '/run/outputs');
        run.outputs += text;
      }
    },
    stdout: { write: (text) => (run.stdout += text) },
    stderr: { write: (text) => (run.stderr += text) },
    forge: (access) => ({ ...githubForge(access), ...(reader === undefined ? {} : { reader }) }),
  });
  return run;
}

When('the job judges the push', async function () {
  const s = scene(this);
  s.github = await startGitHub(this, REPOSITORY, s.story);
  serveDescriptions(s.github, s);
  s.run = await command(s, s.github);
  assert.deepEqual(await command(s, s.github, new InMemoryForge(described(s))), s.run);
});

/** The merge the scenario made, as the command must name it. */
const expected = ({ story, before }: Scene, step: string) => ({
  step,
  before,
  after: story.refs['main']!,
  pull: story.pulls.at(-1)!.number,
});

const summaryOf = (s: Scene, line: string): string =>
  `### The branch for the maintainer\n\n${s.story.refs['main']!}: ${line}\n`;

Then(
  'the outputs name the step {string}, the commits around the merge and its pull request',
  function (step: string) {
    const s = scene(this);
    const { before, after, pull } = expected(s, step);
    assert.deepEqual([s.run!.code, s.run!.stderr], [0, '']);
    assert.equal(s.run!.outputs, `step_name=${step}\nbefore=${before}\nafter=${after}\npull=${pull}\n`);
    assert.deepEqual(JSON.parse(s.run!.stdout), expected(s, step));
  },
);

Then('the summary says {string}', function (line: string) {
  const s = scene(this);
  assert.equal(s.run!.summary, summaryOf(s, line));
});

Then('the job proposes nothing: {string}', function (reason: string) {
  const s = scene(this);
  assert.deepEqual(s.run, {
    code: 0,
    stdout: `${JSON.stringify({ nothing: reason })}\n`,
    stderr: '',
    summary: summaryOf(s, `proposes nothing: ${reason}`),
    outputs: '',
  });
});

Then('the job fails with code {int} and {string}, and no output', function (code: number, refusal: string) {
  const { stderr, ...rest } = scene(this).run!;
  assert.deepEqual(rest, { code, stdout: '', summary: '', outputs: '' });
  assert.ok(stderr.startsWith(`architect-os loop: ${refusal}`), stderr);
  assert.ok(refusal.endsWith(': ') || stderr === `architect-os loop: ${refusal}\n`, stderr);
});

Then('nothing was asked of the forge', function () {
  assert.deepEqual(scene(this).github!.requests, []);
});

Then(
  'the output of the command names the step {string}, and nothing else was written',
  function (step: string) {
    const s = scene(this);
    assert.deepEqual(JSON.parse(s.run!.stdout), expected(s, step));
    assert.deepEqual([s.run!.code, s.run!.summary, s.run!.outputs], [0, '', '']);
  },
);
