import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import type { Change, Environment, Reason } from '../../src/domain/channel.js';
import type { Forge } from '../../src/domain/ports.js';
import { LostAnswer, ReleaseRefusal } from '../../src/domain/version.js';
import { GithubForge } from '../../src/infrastructure/github-forge.js';
import { InMemoryForge, type HeldForge } from '../../src/infrastructure/in-memory-forge.js';
import { FakeGithub, type Broken } from './fake-github.js';
import { emptyForge, Given, shaOf, tagOf, Then, versionOf, When, type ReleaseWorld } from './support.js';

/** The contract of the port `Forge`, held by each of its two adapters over the same facts. */
export interface Scene {
  held: HeldForge;
  forge: Forge;
  github: FakeGithub;
  /** The waits before the public address serves what GitHub recommends; undefined when it does at once. */
  servedAfter?: number;
  /** The wait in which GitHub ends the job, its time over; undefined when it lets it finish. */
  endedAfter?: number | undefined;
}
export const sceneOf = (world: ReleaseWorld): Scene => world.state['forge'] as Scene;

export function build(world: ReleaseWorld, adapter: string, broken?: Broken): Scene {
  const held = emptyForge();
  const github = new FakeGithub(held, broken);
  const forge =
    adapter === 'memory' ? new InMemoryForge(held) : new GithubForge(github.fetch, 'fixture', 5_000);
  const scene: Scene = { held, forge, github };
  world.state['forge'] = scene;
  return scene;
}

Given('the {word} forge', function (adapter: string) {
  build(this, adapter);
});
Given('it holds the versions 1 to {int}', function (last: number) {
  const { held } = sceneOf(this);
  for (let number = 1; number <= last; number++) held.versions.push(versionOf(String(number)));
});
/** `3 deploy, 2 rollback`, oldest first. */
export const changesOf = (text: string): Change[] =>
  text
    .split(', ')
    .filter(Boolean)
    .map((entry) => {
      const [number, reason] = entry.split(' ') as [string, Reason];
      return { tag: tagOf(number), reason };
    });
Given('{word} was changed by {string}', function (environment: Environment, changes: string) {
  sceneOf(this).held.records[environment].push(...changesOf(changes));
});
Given('{word} was deployed {int} times', function (environment: Environment, times: number) {
  for (let number = 1; number <= times; number++)
    sceneOf(this).held.records[environment].push({ tag: tagOf(String(number)), reason: 'deploy' });
});
Given('users are sent to the version {word}', function (number: string) {
  const { held } = sceneOf(this);
  held.latest = held.served = tagOf(number);
});
Given('the gate let {string} through', function (names: string) {
  sceneOf(this).held.passed.push(...names.split(' ').map(shaOf));
});
Given('main holds the commits {string}', function (names: string) {
  sceneOf(this).held.history.push(...names.split(' ').map(shaOf));
});
Given(
  '{string} must approve production, and {string} approved it in run {word}',
  function (approvers, approvals, run) {
    const { held } = sceneOf(this);
    held.approvers = (approvers as string).split(' ').filter(Boolean);
    held.approvals[run as string] = (approvals as string).split(' ').filter(Boolean);
  },
);

Then(
  'its versions are 1 to {int}, each with its number, its commit and its files',
  async function (last: number) {
    const found = [...(await sceneOf(this).forge.versions())].sort((a, b) => a.release - b.release);
    assert.deepEqual(
      found,
      Array.from({ length: last }, (_, index) => versionOf(String(index + 1))),
    );
  },
);
Then('the changes of {word} are {string}', async function (environment: Environment, changes: string) {
  assert.deepEqual(await sceneOf(this).forge.records(environment), changesOf(changes));
});
Then(
  'it gives the {int} changes of {word}, the oldest first',
  async function (times: number, environment: Environment) {
    const found = await sceneOf(this).forge.records(environment);
    assert.deepEqual(
      found.map(({ tag }) => tag),
      Array.from({ length: times }, (_, index) => tagOf(String(index + 1))),
    );
  },
);
Then(/^it sends users to (nobody|the version \d+)$/, async function (words: string) {
  const { forge } = sceneOf(this);
  const tag = words === 'nobody' ? null : tagOf(words.replace('the version ', ''));
  assert.deepEqual([await forge.latest(), await forge.latestForUsers()], [tag, tag]);
});
Then('the gate passed {string} and not {string}', async function (passed: string, refused: string) {
  const { forge } = sceneOf(this);
  assert.deepEqual(
    [await forge.gatePassed(shaOf(passed)), await forge.gatePassed(shaOf(refused))],
    [true, false],
  );
});
Then(
  'the commit {string} holds {string} and not {string}',
  async function (version: string, held: string, others: string) {
    const { forge } = sceneOf(this);
    const ask = (names: string) =>
      Promise.all(names.split(' ').map((name) => forge.holds(shaOf(version), shaOf(name))));
    assert.deepEqual(
      await ask(held),
      held.split(' ').map(() => true),
    );
    assert.deepEqual(
      await ask(others),
      others.split(' ').map(() => false),
    );
  },
);
Then(
  'production is approved by {string}, and was by {string} in run {word}',
  async function (approvers, approvals, run) {
    const { forge } = sceneOf(this);
    assert.deepEqual((await forge.approvers()).join(' '), approvers);
    assert.deepEqual((await forge.approvedBy(run as string)).join(' '), approvals);
  },
);

When('it recommends the version {word}', async function (number: string) {
  await sceneOf(this).forge.recommend(versionOf(number));
});
When('it withdraws the version {word}', async function (number: string) {
  await sceneOf(this).forge.withdraw(versionOf(number));
});
Then('the versions users are not sent to are {string}', function (numbers: string) {
  assert.deepEqual(sceneOf(this).held.withdrawn, numbers.split(' ').filter(Boolean).map(tagOf));
});
When(
  'it records {string} in {word} for run {word}',
  async function (text: string, environment: Environment, run: string) {
    const [change] = changesOf(text);
    const number = text.split(' ')[0]!;
    await sceneOf(this).forge.record(environment, versionOf(number), change!, run);
  },
);

Then('GitHub was sent the deployment {}', function (expected: string) {
  assert.deepEqual(sceneOf(this).github.made.at(-1), JSON.parse(expected));
});
Then('GitHub was sent the status {} of {string}', function (expected: string, path: string) {
  assert.deepEqual(sceneOf(this).github.statuses, [{ path, sent: JSON.parse(expected) as unknown }]);
});
Then('GitHub was sent for the release {string}:', function (path: string, table: DataTable) {
  const { calls } = sceneOf(this).github;
  assert.deepEqual(
    calls.filter(({ method }) => method === 'PATCH').map((call) => [call.path, call.init.body]),
    table.raw().map(([body]) => [path, body]),
  );
});
Then('each call to the API of GitHub names the version of the API and may take 5 s', function () {
  for (const { init } of sceneOf(this).github.calls) {
    const headers = init.headers as Record<string, string>;
    assert.deepEqual(
      [headers['accept'], headers['x-github-api-version']],
      ['application/vnd.github+json', '2022-11-28'],
    );
    assert.ok(init.signal instanceof AbortSignal);
  }
});

const releases = (...held: object[]) =>
  new Response(
    JSON.stringify(
      held.map((over) => ({
        id: 7,
        tag_name: tagOf('1'),
        target_commitish: shaOf('c1'),
        draft: false,
        immutable: true,
        assets: [],
        ...over,
      })),
    ),
  );
const refused = (
  status: number,
  headers: Record<string, string> = {},
  body: ConstructorParameters<typeof Response>[0] = '{}',
) => new Response(body, { status, headers });
const FAULTS: Record<string, Broken> = {
  'that is down': () => Promise.reject(new TypeError('a text with a host in it')),
  'that answers 500': () => new Response('{}', { status: 500 }),
  'that answers 404': () => new Response('{}', { status: 404 }),
  'that answers 404 and to ask later': () => refused(404, { 'retry-after': '60' }),
  'that answers 408': () => refused(408),
  'that answers 429': () => refused(429),
  'that answers 403 and to ask later': () => refused(403, { 'retry-after': '60' }),
  'that answers 403 with no call left': () => refused(403, { 'x-ratelimit-remaining': '0' }),
  'that answers 403 with calls left': () => refused(403, { 'x-ratelimit-remaining': '10' }),
  'that answers 403 for its limit': () =>
    refused(403, {}, '{"message":"You have exceeded a secondary rate limit."}'),
  'that cuts what it refuses': () =>
    refused(404, {}, new ReadableStream({ start: (body) => body.error(new Error('cut')) })),
  'that answers a text': () => new Response('<html>'),
  'whose releases have no assets': () => releases({ assets: undefined }),
  'whose releases are a draft and another product': () =>
    releases({ draft: true }, { tag_name: 'plugin-v1.0.0' }),
  'whose version has long numbers': () => releases({ tag_name: 'v10.20.30-alpha.40' }),
  'whose records name no version': () => new Response('[{"payload":{"tag":"latest","reason":"deploy"}}]'),
  'whose records have another reason': () =>
    new Response(`[{"payload":{"tag":"${tagOf('1')}","reason":"hotfix"}}]`),
  'whose production has a team, a timer and no reviewer': () =>
    new Response(
      '{"protection_rules":[{"type":"wait_timer"},{"type":"required_reviewers","reviewers":[{"type":"Team","reviewer":{"slug":"all"}}]},{"type":"custom","reviewers":[{"reviewer":{"login":"cdeust"}}]}]}',
    ),
  'whose production has a rule without a type': () => new Response('{"protection_rules":[{"id":1}]}'),
  'where production was refused, and another environment approved': () =>
    new Response(
      JSON.stringify([
        { state: 'rejected', environments: [{ name: 'production' }], user: { login: 'cdeust' } },
        { state: 'approved', environments: [{ name: 'staging' }], user: { login: 'cdeust' } },
      ]),
    ),
  'that gives its page of releases elsewhere': () =>
    new Response(null, { status: 302, headers: { location: 'https://example.org/releases/tag/v9' } }),
  'that gives no address': () => new Response(null, { status: 200 }),
  'that never answers': ({ init }) =>
    new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
};
Given(/^the forge of a GitHub (.+)$/, function (fault: string) {
  const broken = FAULTS[fault];
  assert.ok(broken !== undefined, fault);
  build(this, 'github', broken);
});
Given('the github forge, 20 ms from a GitHub that never answers', function () {
  const scene = build(this, 'github');
  const github = new FakeGithub(scene.held, FAULTS['that never answers']);
  scene.forge = new GithubForge(github.fetch, 'fixture', 20);
});

const QUESTIONS: Record<string, (forge: Forge) => Promise<unknown>> = {
  versions: (forge) => forge.versions(),
  tags: async (forge) => (await forge.versions()).map(({ tag }) => tag),
  records: (forge) => forge.records('staging'),
  latest: (forge) => forge.latest(),
  'latest for users': (forge) => forge.latestForUsers(),
  gate: (forge) => forge.gatePassed(shaOf('c1')),
  holds: (forge) => forge.holds(shaOf('c1'), shaOf('c1')),
  approvers: (forge) => forge.approvers(),
  approvals: (forge) => forge.approvedBy('5'),
  record: (forge) => forge.record('staging', versionOf('1'), { tag: tagOf('1'), reason: 'deploy' }, '5'),
};
Then('it refuses to give its {string}: {string}', async function (question: string, message: string) {
  await assert.rejects(QUESTIONS[question]!(sceneOf(this).forge), { constructor: ReleaseRefusal, message });
});
Then('it gets no answer for its {string}: {string}', async function (question: string, message: string) {
  await assert.rejects(QUESTIONS[question]!(sceneOf(this).forge), { constructor: LostAnswer, message });
});
Then('its {string} are {}', async function (question: string, expected: string) {
  assert.deepEqual(await QUESTIONS[question]!(sceneOf(this).forge), JSON.parse(expected));
});
