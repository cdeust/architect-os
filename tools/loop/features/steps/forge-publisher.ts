// The check the loop writes on a head (features/forge-contract.feature): what the API of GitHub receives, and its refusals.
import assert from 'node:assert/strict';
import type { LoopDecision } from '../../src/domain/ports.js';
import { GitHubPublisher } from '../../src/infrastructure/github-forge.js';
import { InMemoryPublisher } from '../../src/infrastructure/in-memory-forge.js';
import { github, scene } from './forge-scene.js';
import { REPOSITORY } from './story.js';
import { Then, When } from './support.js';

When(
  'the decision {string} is published on the head through the API of GitHub',
  async function (written: string) {
    const server = await github(this);
    const decision = JSON.parse(written) as LoopDecision;
    await new GitHubPublisher({ api: server.api, repository: REPOSITORY, token: server.token }).publish(
      'a'.repeat(40),
      decision,
    );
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
  await new GitHubPublisher({ api: server.api, repository: REPOSITORY, token: server.token })
    .publish('a'.repeat(40), { stage: 'spec', since: 'a'.repeat(40) })
    .catch((error: Error) => (scene(this).refusal = error.message));
});

When('the API acknowledges a check without its identifier', async function () {
  const server = await github(this);
  server.faults.set(`/repos/${REPOSITORY}/check-runs`, { status: 201, body: '{}' });
  await new GitHubPublisher({ api: server.api, repository: REPOSITORY, token: server.token })
    .publish('a'.repeat(40), { refusal: 'LOOP_HEAD_SUPERSEDED' })
    .catch((error: Error) => (scene(this).refusal = error.message));
});
