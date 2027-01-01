// The contract of the forge (features/forge-contract.feature): the same history read in memory and through the API of
// GitHub on the loopback gives the same answers; what only the API can do (a status, a body, a page, a rename, a cut
// list) is refused by name or read whole by another way.
import assert from 'node:assert/strict';
import type { ForgeReader } from '../../src/domain/ports.js';
import { GitHubForge } from '../../src/infrastructure/github-forge.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { github, reader, scene, type Scene } from './forge-scene.js';
import { startGitHub } from './github-server.js';
import { BRANCH, documentPath, MANY_FILES, REPOSITORY, Story } from './story.js';
import { Given, Then, When, type LoopWorld } from './support.js';

Given(
  'a history that holds merges, a squash, a rebase, a revert, a fork, an open pull request, cut trees and changes of 3001 files',
  function () {
    const told = new Story();
    told.artifact('intent');
    told.artifact('spec', { squash: true });
    told.artifact('plan', { rebase: [[documentPath('plan')], [documentPath('plan'), 'src/rebased.ts']] });
    told.merge(BRANCH, { paths: [documentPath('spec')], remove: true });
    told.open(BRANCH, told.refs[BRANCH]!, {
      paths: [documentPath('spec')],
      headRepository: 'stranger/architect-os',
    });
    told.open(BRANCH, told.refs[BRANCH]!, { paths: [documentPath('spec')], approval: 'earlier' });
    delete told.pullFiles[told.pulls.length - 1];
    told.push('main', ['src/moved.ts']);
    told.push(BRANCH, MANY_FILES);
    told.open(BRANCH, told.refs[BRANCH]!, { paths: ['src/open.ts'] });
    told.open(BRANCH, told.refs[BRANCH]!, {
      paths: MANY_FILES.map((path) => path.replace('many/', 'more/')),
    });
    told.write([], MANY_FILES, MANY_FILES);
    told.treeEntries = 3;
    this.state['forgeContract'] = { story: told } satisfies Scene;
  },
);

Given('a step branch into which {int} pull requests were opened', function (count: number) {
  const told = new Story();
  for (let index = 0; index < count; index++)
    told.open(BRANCH, told.refs[BRANCH]!, { paths: [`notes/${index}.md`] });
  this.state['forgeContract'] = { story: told } satisfies Scene;
});

Given(
  'a step branch into which {int} pull requests were opened, and one more after each page the API lists',
  async function (count: number) {
    const told = new Story();
    const open = () => told.open(BRANCH, told.refs[BRANCH]!, { paths: ['notes/one.md'] });
    for (let index = 0; index < count; index++) open();
    const server = await startGitHub(this, REPOSITORY, {
      history: () => {
        const history = told.history();
        const pulls = [...history.pulls].reverse();
        open();
        return { ...history, pulls };
      },
    });
    this.state['forgeContract'] = { story: told, github: server } satisfies Scene;
  },
);

Given('a step branch on which {int} commits were pushed', function (count: number) {
  const told = new Story();
  for (let index = 0; index < count; index++) told.push(BRANCH, [`notes/${index}.md`]);
  this.state['forgeContract'] = { story: told } satisfies Scene;
});

Given(
  'the API answers the changes of the step branch with a link to {string}',
  async function (link: string) {
    const told = scene(this).story;
    const body = JSON.stringify(
      told.activity[BRANCH]!.map((change) => ({
        timestamp: new Date(change.at).toISOString(),
        activity_type: change.type,
        ref: `refs/heads/${BRANCH}`,
        before: change.before,
        after: change.after,
        actor: { id: change.actor },
      })),
    );
    (await github(this)).faults.set(`/repos/${REPOSITORY}/activity`, {
      status: 200,
      body,
      link: `<${link}>;rel="next"`,
    });
  },
);

/** A step branch whose last `pushes` commits each change the same `count` files. */
function pushed(world: LoopWorld, count: number, pushes: number): void {
  const told = new Story();
  const paths = Array.from({ length: count }, (_, index) => `many/${String(index).padStart(4, '0')}.md`);
  for (let at = 0; at < pushes; at++) told.push(BRANCH, paths);
  world.state['forgeContract'] = { story: told } satisfies Scene;
}
Given('a step branch whose head changes {int} files', function (count: number) {
  pushed(this, count, 1);
});
Given('a step branch whose head changes {int} files it already held', function (count: number) {
  pushed(this, count, 2);
});

Given(
  'the API answers the pull request {int} with the status {int} and the body {string}',
  async function (number: number, status: number, body: string) {
    (await github(this)).faults.set(`/repos/${REPOSITORY}/pulls/${number}`, { status, body });
  },
);

Given(
  'the API answers the head with a file renamed from {string} to {string}',
  async function (from: string, to: string) {
    const told = scene(this).story;
    const head = told.refs[BRANCH]!;
    const parent = told.commits[head]!.parents[0]!;
    const body = JSON.stringify({
      sha: head,
      parents: [{ sha: parent }],
      files: [{ filename: to, previous_filename: from }],
    });
    (await github(this)).faults.set(`/repos/${REPOSITORY}/commits/${head}`, { status: 200, body });
  },
);

const UNKNOWN = 'f'.repeat(40);

Then('the GitHub forge lists only ordinary non-executable blobs of the requested commit', async function () {
  const story = new Story();
  const head = story.write([], [], []);
  const server = await startGitHub(this, REPOSITORY, story);
  const treePath = '/repos/' + REPOSITORY + '/git/trees/';
  const blob = { path: 'report', type: 'blob', mode: '100644', sha: head };
  const tree = [
    blob,
    { ...blob, path: 'linked', mode: '120000' },
    { ...blob, path: 'executable', mode: '100755' },
    { ...blob, path: 'other type', type: 'commit' },
  ];
  server.faults.set(treePath + head, { status: 200, body: JSON.stringify({ truncated: false, tree }) });
  const forge = reader(server);
  assert.deepEqual(
    await forge.tree(head),
    tree.map((entry) => entry.path),
  );
  assert.deepEqual(await forge.regularFiles(head), ['report']);
  assert.deepEqual(
    server.requests.map((item) => item.path),
    [treePath + head + '?recursive=1'],
  );
  server.faults.set(treePath + head, {
    status: 200,
    body: JSON.stringify({ truncated: false, tree: [blob, blob] }),
  });
  await assert.rejects(reader(server).regularFiles(head), {
    message: 'LOOP_FORGE_UNREADABLE: tree ambiguous',
  });
});

Then('both forges read every byte of a file, and only of one the tree lists', async function () {
  const story = new Story();
  const path = documentPath('intent');
  const bytes = Buffer.from('abc');
  const commit = story.write([], [path], [path]);
  // Bytes that the tree does not list are not evidence of a file at this commit.
  story.commits[commit] = { ...story.commits[commit]!, files: { [path]: bytes, missing: bytes } };
  const absent = story.write([], [path], [path]);
  const server = await startGitHub(this, REPOSITORY, story);
  const root = '/repos/' + REPOSITORY + '/git/';
  // printf 'abc' | git hash-object --stdin
  const sha = 'f2ba8f84ab5c1bce84a7b441cb1959cfc7093b7f';
  const entry = { path, type: 'blob', mode: '100644', sha, size: bytes.length };
  server.faults.set(root + 'trees/' + commit, {
    status: 200,
    body: JSON.stringify({ truncated: false, tree: [{ ...entry, path: 'other' }, entry] }),
  });
  server.faults.set(root + 'blobs/' + sha, {
    status: 200,
    body: JSON.stringify({ sha, encoding: 'base64', size: 3, content: 'YWJj' }),
  });
  for (const forge of [new InMemoryForge(story.history()), reader(server)]) {
    assert.equal(await forge.file(commit, 'missing'), undefined);
    const read = await forge.file(commit, path);
    assert.ok(read);
    assert.deepEqual(Array.from(read), Array.from(bytes));
    assert.equal(await forge.file(absent, path), undefined);
  }
  assert.deepEqual(
    server.requests.map(({ path }) => path),
    [
      root + 'trees/' + commit + '?recursive=1',
      root + 'blobs/' + sha,
      root + 'trees/' + absent + '?recursive=1',
    ],
  );
});

/** Each read of what the forge does not hold: a refusal by name, or the answer the port gives for it. */
async function readUnknown(forge: ForgeReader, head: string): Promise<Record<string, unknown>> {
  const refused = (read: Promise<unknown>) =>
    read.then(
      (answer) => ({ answer }),
      (error: Error) => ({ refused: error.message.startsWith('LOOP_FORGE_UNREADABLE') }),
    );
  return {
    branch: await forge.branchHead('step/absent'),
    commit: await refused(forge.commit(UNKNOWN)),
    tree: await refused(forge.tree(UNKNOWN)),
    file: await refused(forge.file(UNKNOWN, documentPath('intent'))),
    into: await forge.pullsInto('step/absent'),
    mergedBy: await refused(forge.mergedBy(999)),
    reviews: await refused(forge.reviews(999)),
    files: await refused(forge.pullFiles(999)),
    activity: await forge.activity('step/absent'),
    descendsFromUnknown: await refused(forge.descends(UNKNOWN, head)),
    unknownDescends: await refused(forge.descends(head, UNKNOWN)),
  };
}

Then(
  'every read of what the forge does not hold is refused alike in memory and through the API of GitHub',
  async function () {
    const told = scene(this).story;
    const head = told.refs[BRANCH]!;
    const memory = await readUnknown(new InMemoryForge(told.history()), head);
    const remote = await readUnknown(reader(await github(this)), head);
    assert.deepEqual(remote, memory);
    assert.deepEqual(memory, {
      branch: undefined,
      commit: { refused: true },
      tree: { refused: true },
      file: { refused: true },
      into: [],
      mergedBy: { refused: true },
      reviews: { refused: true },
      files: { refused: true },
      activity: [],
      descendsFromUnknown: { refused: true },
      unknownDescends: { refused: true },
    });
  },
);

Given(
  'the API lists into the step branch one pull request whose head commit is {string}',
  async function (sha: string) {
    const pull = scene(this).story.pulls[0]!;
    const body = JSON.stringify([
      {
        number: 1,
        state: 'open',
        merged_at: null,
        merge_commit_sha: null,
        head: { ref: pull.headRef, sha, repo: { full_name: REPOSITORY } },
      },
    ]);
    (await github(this)).faults.set(`/repos/${REPOSITORY}/pulls`, { status: 200, body });
  },
);

/** Every read of the port, on every commit, pull request and branch the history holds, in one record. */
async function readAll(forge: ForgeReader, told: Story): Promise<Record<string, unknown>> {
  const record: Record<string, unknown> = {};
  const shas = Object.keys(told.commits);
  for (const branch of [BRANCH, 'main', 'step/absent']) {
    record[`head ${branch}`] = (await forge.branchHead(branch)) ?? 'absent';
    record[`into ${branch}`] = await forge.pullsInto(branch);
  }
  for (const sha of shas) {
    record[`commit ${sha}`] = await forge.commit(sha);
    record[`tree ${sha}`] = await forge.tree(sha);
    record[`below main ${sha}`] = await forge.descends(sha, told.refs['main']!);
    record[`descends ${sha}`] = await forge.descends(sha, told.refs[BRANCH]!);
  }
  for (const branch of [BRANCH, 'main', ...told.pulls.map((pull) => pull.headRef)])
    record[`activity ${branch}`] = await forge.activity(branch);
  for (const { number } of told.pulls) {
    record[`merged by ${number}`] = await forge.mergedBy(number);
    record[`reviews ${number}`] = await forge.reviews(number);
    record[`files ${number}`] = await forge.pullFiles(number);
  }
  return record;
}

Then(
  'every read of the forge in memory and through the API of GitHub gives the same answer',
  async function () {
    const told = scene(this).story;
    const memory = await readAll(new InMemoryForge(told.history()), told);
    const remote = await readAll(reader(await github(this)), told);
    assert.deepEqual(remote, memory);
  },
);

When('the forge reads the pull requests into the step branch through the API of GitHub', async function () {
  await reader(await github(this))
    .pullsInto(BRANCH)
    .then((pulls) => (scene(this).answer = pulls))
    .catch((error: Error) => (scene(this).refusal = error.message));
});

When('the forge reads the changes of the step branch through the API of GitHub', async function () {
  await reader(await github(this))
    .activity(BRANCH)
    .then((changes) => (scene(this).answer = changes))
    .catch((error: Error) => (scene(this).refusal = error.message));
});

Then('it reads {int} changes of the step branch, as in memory', async function (count: number) {
  const told = scene(this).story;
  assert.equal((scene(this).answer as unknown[]).length, count);
  assert.deepEqual(scene(this).answer, await new InMemoryForge(told.history()).activity(BRANCH));
  const pages = (await github(this)).requests.filter((request) => request.path.includes('/activity'));
  assert.equal(pages.length, 7, 'the changes were not read by their links, a page after another');
});

Then('the API was asked for the changes of the step branch once', async function () {
  const pages = (await github(this)).requests.filter((request) => request.path.includes('/activity'));
  assert.equal(pages.length, 1);
});

When('the forge reads the head of the step branch through the API of GitHub', async function () {
  const told = scene(this).story;
  await reader(await github(this))
    .commit(told.refs[BRANCH]!)
    .then((commit) => (scene(this).answer = commit))
    .catch((error: Error) => (scene(this).refusal = error.message));
});

When(
  'the forge reads who merged the pull request {int} through the API of GitHub',
  async function (number: number) {
    await reader(await github(this))
      .mergedBy(number)
      .then((account) => (scene(this).answer = account))
      .catch((error: Error) => (scene(this).refusal = error.message));
  },
);

/** The API answers one tree as it answers one it cut, whether it is asked for alone or with all it holds. */
Given('the API cuts a folder of the head even when it is read alone', async function () {
  (await github(this)).faults.set(`/repos/${REPOSITORY}/git/trees/`, {
    status: 200,
    body: JSON.stringify({ truncated: true, tree: [] }),
  });
});

When('the forge reads the tree of the head through the API of GitHub', async function () {
  await reader(await github(this))
    .tree(scene(this).story.refs[BRANCH]!)
    .catch((error: Error) => (scene(this).refusal = error.message));
});

Then('the tree of the head is refused as cut', function () {
  const sha = scene(this).story.refs[BRANCH]!;
  assert.equal(scene(this).refusal, `LOOP_FORGE_UNREADABLE: GET /git/trees/${sha} truncated`);
});

Given(
  'a pull request of 3001 files, of which {int} are already where the API compares it from',
  async function (held: number) {
    const told = new Story();
    const from = told.change(told.refs[BRANCH]!, MANY_FILES.slice(0, held));
    const number = told.open(BRANCH, told.refs[BRANCH]!, { paths: MANY_FILES });
    const pull = told.pulls[number - 1]!;
    const headSha = told.change(from, MANY_FILES.slice(held));
    told.pulls[number - 1] = { ...pull, headSha };
    this.state['forgeContract'] = { story: told } satisfies Scene;
    (await github(this)).faults.set(`/repos/${REPOSITORY}/compare/`, {
      status: 200,
      body: JSON.stringify({ merge_base_commit: { sha: from } }),
    });
  },
);

When(
  'the forge reads the files of the pull request {int} through the API of GitHub',
  async function (number: number) {
    await reader(await github(this))
      .pullFiles(number)
      .catch((error: Error) => (scene(this).refusal = error.message));
  },
);

When('the forge reads a branch through an API that does not answer', async function () {
  const closed = await github(this);
  const forge = new GitHubForge({ api: 'http://127.0.0.1:1', repository: REPOSITORY, token: closed.token });
  await forge.branchHead(BRANCH).catch((error: Error) => (scene(this).refusal = error.message));
});

Then('it reads {int} pull requests, as in memory', async function (count: number) {
  const told = scene(this).story;
  assert.equal((scene(this).answer as unknown[]).length, count);
  assert.deepEqual(scene(this).answer, await new InMemoryForge(told.history()).pullsInto(BRANCH));
});

Then('it reads each of the {int} first pull requests once', function (count: number) {
  const numbers = (scene(this).answer as { number: number }[]).map((pull) => pull.number);
  assert.deepEqual(
    numbers,
    Array.from({ length: count }, (_, index) => count - index),
  );
});

Then('it reads the {int} files of the head, as in memory', async function (count: number) {
  const told = scene(this).story;
  const paths = (scene(this).answer as { paths: string[] }).paths;
  assert.equal(paths.length, count);
  assert.deepEqual(scene(this).answer, await new InMemoryForge(told.history()).commit(told.refs[BRANCH]!));
});

Then('it reads the head as changing {string}', function (paths: string) {
  assert.deepEqual((scene(this).answer as { paths: string[] }).paths, paths.split(', '));
});

Then('the read gives the head commit {string}', function (sha: string) {
  assert.equal((scene(this).answer as { headSha: string }[])[0]!.headSha, sha);
});

Then('the read is refused with {string}', function (reason: string) {
  assert.equal(scene(this).refusal, reason);
});

Then('every request carried the token of the run', async function () {
  const { requests, token } = await github(this);
  assert.ok(requests.length > 0);
  for (const request of requests) assert.equal(request.authorization, `Bearer ${token}`);
});

Given('the API reports a change of another branch alongside the requested one', async function () {
  const change = scene(this).story.activity[BRANCH]![0]!;
  const body = JSON.stringify(
    [BRANCH, 'step/other'].map((branch) => ({
      activity_type: change.type,
      ref: `refs/heads/${branch}`,
      before: change.before,
      after: change.after,
      actor: { id: change.actor },
      timestamp: new Date(change.at).toISOString(),
    })),
  );
  (await github(this)).faults.set(`/repos/${REPOSITORY}/activity`, { status: 200, body });
});

Then('only the requested activity is returned', function () {
  assert.deepEqual(scene(this).answer, scene(this).story.activity[BRANCH]);
});

Given('the API omits the changed files of the head', async function () {
  const sha = scene(this).story.refs[BRANCH]!;
  (await github(this)).faults.set(`/repos/${REPOSITORY}/commits/${sha}`, {
    status: 200,
    body: JSON.stringify({ sha, parents: [] }),
  });
});

Then('the head is refused as an incomplete commit', function () {
  const sha = scene(this).story.refs[BRANCH]!;
  assert.equal(
    scene(this).refusal,
    `LOOP_FORGE_UNREADABLE: GET /commits/${sha}?per_page=30&page=1 malformed`,
  );
});

Given('the API dates the update {string}', async function (timestamp: string) {
  const change = scene(this).story.activity[BRANCH]![0]!;
  const body = JSON.stringify([
    {
      activity_type: change.type,
      ref: `refs/heads/${BRANCH}`,
      before: change.before,
      after: change.after,
      actor: { id: change.actor },
      timestamp,
    },
  ]);
  (await github(this)).faults.set(`/repos/${REPOSITORY}/activity`, { status: 200, body });
});
