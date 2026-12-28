import assert from 'node:assert/strict';
import { mock } from 'node:test';

const build = {};
const admission = {};
const result = {};
const events = [];
const app = 'private-app-token';
const read = 'read-token';
let refuse = false;
mock.module('../../scripts/restore-hosted-build.mjs', {
  exports: {
    async restoreHostedBuild() {
      events.push('restore');
      assert.equal(process.env.GH_TOKEN, undefined);
      assert.equal(process.env.GITHUB_TOKEN, read);
      if (refuse) throw Error('BUILD_RESULT_INVALID');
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
const { publishHostedBuild } = await import('../../scripts/publish-hosted-build.mjs');
const slug = 'aos-livraison-cdeust';
process.env.GITHUB_TOKEN = read;
for (const [actor, credential] of [
  ['other', app],
  [slug, ''],
  [slug, read],
]) {
  process.env.APP_SLUG = actor;
  process.env.GH_TOKEN = credential;
  await assert.rejects(publishHostedBuild(), { message: 'BUILD_APP_INVALID' });
  assert.equal(process.env.GH_TOKEN, undefined);
}
assert.deepEqual(events, []);
refuse = true;
process.env.GH_TOKEN = app;
await assert.rejects(publishHostedBuild(), { message: 'BUILD_RESULT_INVALID' });
assert.deepEqual(events, ['restore']);
refuse = false;
process.env.GH_TOKEN = app;
assert.equal(await publishHostedBuild(), 2);
assert.deepEqual(events, ['restore', 'restore', 'deliver']);
