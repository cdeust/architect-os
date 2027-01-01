import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { BuildDispatchRefusal } from '../../tools/loop/dist/src/main.js';

const build = {};
const admission = {};
const result = {};
const events = [];
const app = 'private-app-token';
const read = 'read-token';
/** What the restoration throws, when it does. */
let refusal;
mock.module('../../scripts/restore-hosted-build.mjs', {
  exports: {
    async restoreHostedBuild() {
      events.push('restore');
      assert.equal(process.env.GH_TOKEN, undefined);
      assert.equal(process.env.GITHUB_TOKEN, read);
      if (refusal) throw refusal;
      return { build, admission, result };
    },
  },
});
mock.module('../../tools/deliver/src/main.ts', {
  exports: {
    deliverDependencies(proc) {
      assert.equal(proc, process);
      return { env: proc.env };
    },
    async runHostedDelivery({ env }, restored) {
      assert.equal(process.env.GH_TOKEN, undefined);
      assert.equal(env.GH_TOKEN, app);
      assert.equal(env.GITHUB_TOKEN, read);
      assert.equal(restored.build, build);
      assert.equal(restored.admission, admission);
      assert.equal(restored.result, result);
      events.push('deliver');
      return 2;
    },
  },
});
const { runPublisher } = await import('../../scripts/publish-hosted-build.mjs');
const said = [];
mock.method(console, 'error', (...line) => void said.push(line));
/** Plays the entry of the job, and answers its status and its log. */
async function publish(actor, credential) {
  Object.assign(process.env, { APP_SLUG: actor, GH_TOKEN: credential });
  said.length = 0;
  const status = await runPublisher();
  assert.equal(process.env.GH_TOKEN, undefined);
  return [status, ...said.flat()];
}
const slug = 'aos-livraison-cdeust';
process.env.GITHUB_TOKEN = read;
for (const [actor, credential] of [
  ['other', app],
  [slug, ''],
  [slug, read],
])
  assert.deepEqual(await publish(actor, credential), [1, 'BUILD_PUBLICATION_FAILED']);
assert.deepEqual(events, []);
// The log has a code of the closed list, thrown as such, and nothing else an exception says.
for (const [thrown, line] of [
  [new BuildDispatchRefusal('LOOP_HEAD_SUPERSEDED'), 'LOOP_HEAD_SUPERSEDED'],
  [new BuildDispatchRefusal('BUILD_DESTINATION_MOVED'), 'BUILD_DESTINATION_MOVED'],
  [Error('LOOP_HEAD_SUPERSEDED'), 'BUILD_PUBLICATION_FAILED'],
  [Error('LOOP_PATH_FOLDED: a/path/of/the/candidate'), 'BUILD_PUBLICATION_FAILED'],
  [Error('BUILD_RESULT_INVALID'), 'BUILD_PUBLICATION_FAILED'],
]) {
  refusal = thrown;
  assert.deepEqual(await publish(slug, app), [1, line]);
  assert.deepEqual(events.splice(0), ['restore']);
}
refusal = undefined;
assert.deepEqual(await publish(slug, app), [2]);
assert.deepEqual(events, ['restore', 'deliver']);
