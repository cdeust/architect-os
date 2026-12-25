// The contract of the forge (features/forge-contract.feature): the same history read in memory and through the API of
// GitHub on the loopback gives the same answers; what only the API can do (a status, a body, a page, a rename, a cut
// list) is refused or read by name.
import assert from 'node:assert/strict';
import { isUnanswered } from '@architect-os/contracts';
import type { ForgeReader, LoopDecision } from '../../src/domain/ports.js';
import { GitHubForge, GitHubPublisher, type GitHubAccess } from '../../src/infrastructure/github-forge.js';
import { InMemoryForge, InMemoryPublisher } from '../../src/infrastructure/in-memory-forge.js';
import { startGitHub, type GitHubServer } from './github-server.js';
import { BRANCH, documentPath, MANY, REPOSITORY, Story } from './story.js';
import { Given, saysNothingHere, Then, When, type LoopWorld } from './support.js';

interface Scene {
  story: Story;
  github?: GitHubServer;
  /** What the last call through the API gave, or the message it was refused with. */
  answer?: unknown;
  refusal?: string;
}

const scene = (world: LoopWorld): Scene => world.state['forgeContract'] as Scene;

async function github(world: LoopWorld): Promise<GitHubServer> {
  const found = scene(world);
  found.github ??= await startGitHub(world, REPOSITORY, () => found.story.history());
  return found.github;
}

/** The message of a refusal, and whether it is marked as no answer. */
const refusalOf = (error: Error): string => error.message + (isUnanswered(error) ? ', unanswered' : '');

const accessOf = ({ api, token }: Pick<GitHubServer, 'api' | 'token'>): GitHubAccess => ({
  api,
  repository: REPOSITORY,
  token,
  saysNothing: saysNothingHere,
});
const reader = (server: GitHubServer): GitHubForge => new GitHubForge(accessOf(server));

Given(
  'a history that holds merges, a squash, a rebase, a revert, a fork, an open pull request and lists the API cuts',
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
    const many = told.push(BRANCH, MANY);
    // The next one removes the first files, changes the others and adds one: past what GitHub lists too.
    const added = 'zz/added.md';
    const tree = [...told.treeOf(many).filter((path) => !MANY.slice(0, 100).includes(path)), added];
    told.refs[BRANCH] = told.write([many], [...MANY, added], tree);
    told.write([], MANY, MANY);
    told.pullFiles[told.pulls.length] = 'truncated';
    this.state['forgeContract'] = { story: told } satisfies Scene;
  },
);

Given('a step branch into which {int} pull requests were opened', function (count: number) {
  const told = new Story();
  for (let index = 0; index < count; index++)
    told.open(BRANCH, told.refs[BRANCH]!, { paths: [`notes/${index}.md`] });
  this.state['forgeContract'] = { story: told } satisfies Scene;
});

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

Given('a step branch whose head changes {int} files', function (count: number) {
  const told = new Story();
  told.push(
    BRANCH,
    Array.from({ length: count }, (_, index) => `many/${index}.md`),
  );
  this.state['forgeContract'] = { story: told } satisfies Scene;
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
  const server = await startGitHub(this, REPOSITORY, () => story.history());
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
  // A second reader: the first keeps the tree of the last commit it read.
  await assert.rejects(reader(server).regularFiles(head), {
    message: 'LOOP_FORGE_UNREADABLE: tree ambiguous',
  });
});

Then('both forges read only the bytes of a regular file within the requested limit', async function () {
  const story = new Story();
  const path = documentPath('intent');
  const bytes = Buffer.from('abc');
  const commit = story.write([], [path], [path]);
  // Bytes that the tree does not list are not evidence of a file at this commit.
  story.commits[commit] = { ...story.commits[commit]!, files: { [path]: bytes, missing: bytes } };
  const absent = story.write([], [path], [path]);
  const server = await startGitHub(this, REPOSITORY, () => story.history());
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
    assert.equal(await forge.file(commit, path, bytes.length - 1), undefined);
    assert.equal(await forge.file(commit, 'missing', bytes.length), undefined);
    const read = await forge.file(commit, path, bytes.length);
    assert.ok(read);
    assert.deepEqual(Array.from(read), Array.from(bytes));
    assert.equal(await forge.file(absent, path, bytes.length), undefined);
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

Then('both forges read a file of a tree the API cuts, and every path of it', async function () {
  const story = new Story();
  const path = MANY.at(-1)!;
  const bytes = Buffer.from('abc');
  const cut = story.write([], [...MANY, 'last.md'], [...MANY, 'last.md']);
  story.commits[cut] = { ...story.commits[cut]!, files: { [path]: bytes } };
  const server = await startGitHub(this, REPOSITORY, () => story.history());
  const api = reader(server);
  for (const forge of [new InMemoryForge(story.history()), api]) {
    assert.deepEqual([...(await forge.file(cut, path, bytes.length))!], [...bytes]);
    assert.deepEqual([...(await forge.tree(cut))].sort(), [...MANY, 'last.md'].sort());
  }
  assert.deepEqual([...(await api.regularFiles(cut))].sort(), [...MANY, 'last.md'].sort());
  // The commit and its folder `many` are cut; each folder below is listed at once. The tree is read once for all.
  const trees = server.requests.filter((item) => item.path.includes('/git/trees/'));
  assert.equal(trees.length, 2 + 2 + 4);
});

Then('a folder the API cannot list alone is refused by name', async function () {
  const story = new Story();
  const cut = story.write([], ['one.md'], ['one.md']);
  const server = await startGitHub(this, REPOSITORY, () => story.history());
  server.faults.set(`/repos/${REPOSITORY}/git/trees/${cut}`, {
    status: 200,
    body: JSON.stringify({ truncated: true, tree: [] }),
  });
  await assert.rejects(reader(server).tree(cut), { message: `LOOP_FORGE_UNREADABLE: tree ${cut} cut` });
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
    file: await refused(forge.file(UNKNOWN, documentPath('intent'), 1)),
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
    // No reader depends on the order of a list of paths.
    const commit = await forge.commit(sha);
    record[`commit ${sha}`] = { ...commit, paths: [...commit.paths].sort() };
    record[`tree ${sha}`] = [...(await forge.tree(sha))].sort();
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
    assert.ok(Object.values(memory).includes('truncated'), 'the history holds a pull request past the bound');
  },
);

When('the forge reads the pull requests into the step branch through the API of GitHub', async function () {
  await reader(await github(this))
    .pullsInto(BRANCH)
    .then((pulls) => (scene(this).answer = pulls))
    .catch((error: Error) => (scene(this).refusal = refusalOf(error)));
});

When('the forge reads the changes of the step branch through the API of GitHub', async function () {
  await reader(await github(this))
    .activity(BRANCH)
    .then((changes) => (scene(this).answer = changes))
    .catch((error: Error) => (scene(this).refusal = refusalOf(error)));
});

Then('it reads {int} changes of the step branch, as in memory', async function (count: number) {
  const told = scene(this).story;
  assert.equal((scene(this).answer as unknown[]).length, count);
  assert.deepEqual(scene(this).answer, await new InMemoryForge(told.history()).activity(BRANCH));
  const pages = (await github(this)).requests.filter((request) => request.path.includes('/activity'));
  assert.equal(pages.length, 3, 'the changes were not read by their links, a page after another');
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
    .catch((error: Error) => (scene(this).refusal = refusalOf(error)));
});

When(
  'the forge reads who merged the pull request {int} through the API of GitHub',
  async function (number: number) {
    await reader(await github(this))
      .mergedBy(number)
      .then((account) => (scene(this).answer = account))
      .catch((error: Error) => (scene(this).refusal = refusalOf(error)));
  },
);

When('the forge reads a branch through an API that does not answer', async function () {
  const closed = await github(this);
  const forge = new GitHubForge(accessOf({ api: 'http://127.0.0.1:1', token: closed.token }));
  await forge.branchHead(BRANCH).catch((error: Error) => (scene(this).refusal = refusalOf(error)));
});

Then('it reads {int} pull requests, as in memory', async function (count: number) {
  const told = scene(this).story;
  assert.equal((scene(this).answer as unknown[]).length, count);
  assert.deepEqual(scene(this).answer, await new InMemoryForge(told.history()).pullsInto(BRANCH));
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

When(
  'the decision {string} is published on the head through the API of GitHub',
  async function (written: string) {
    const server = await github(this);
    const decision = JSON.parse(written) as LoopDecision;
    await new GitHubPublisher(accessOf(server)).publish('a'.repeat(40), decision);
    const memory = new InMemoryPublisher();
    await memory.publish('a'.repeat(40), decision);
    assert.deepEqual(memory.published, [{ head: 'a'.repeat(40), decision }]);
  },
);

Then(
  'the API received the check {string} concluded {string}',
  async function (title: string, conclusion: string) {
    const posted = (await github(this)).requests.filter((request) => request.method === 'POST');
    assert.equal(posted.length, 1);
    assert.equal(posted[0]!.path, `/repos/${REPOSITORY}/check-runs`);
    assert.deepEqual(JSON.parse(posted[0]!.body), {
      name: 'loop / decide',
      head_sha: 'a'.repeat(40),
      status: 'completed',
      conclusion,
      output: { title, summary: title },
    });
  },
);

When('the API refuses the check with the status {int}', async function (status: number) {
  const server = await github(this);
  server.faults.set(`/repos/${REPOSITORY}/check-runs`, { status, body: '{}' });
  await new GitHubPublisher(accessOf(server))
    .publish('a'.repeat(40), { stage: 'spec', since: 'a'.repeat(40) })
    .catch((error: Error) => (scene(this).refusal = refusalOf(error)));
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

When('the API acknowledges a check without its identifier', async function () {
  const server = await github(this);
  server.faults.set(`/repos/${REPOSITORY}/check-runs`, { status: 201, body: '{}' });
  await new GitHubPublisher(accessOf(server))
    .publish('a'.repeat(40), { refusal: 'LOOP_HEAD_SUPERSEDED' })
    .catch((error: Error) => (scene(this).refusal = refusalOf(error)));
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
    `LOOP_FORGE_UNREADABLE: GET /commits/${sha}?per_page=100&page=1 malformed`,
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
