// Exercise the real qualification driver and its creation-only files. The six records were
// produced in the scenario with the actual native replay code and an offline agent.
import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { mock } from 'node:test';

const root = process.argv[2];
const records = JSON.parse(readFileSync(join(root, 'records.json'), 'utf8'));
const cohort = JSON.parse(records[0][1]).cohort;
const failed = process.argv[3] === 'failed';
const wrongRun = process.argv[3] === 'wrong-run';
const env = {
  GITHUB_JOB: 'qualify',
  GITHUB_RUN_ID: String(cohort.run_id),
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_SHA: cohort.launcher_sha,
  GITHUB_OUTPUT: join(root, 'output'),
  ARCHITECT_OS_RUNTIME_ROOT: root,
  ARCHITECT_OS_RUN_DIR: join(root, 'run'),
  RUNNER_TEMP: root,
  AOS_OPENAI_MODE: 'specimens',
};
mkdirSync(join(root, 'state'), { mode: 0o700 });
const dir = join(root, 'openai-specimens');
const capacity = [];
mock.module('../../scripts/openai-host.mjs', {
  exports: { openaiHost: () => ({ requireCapacity: (n) => capacity.push(n), probe: async () => {} }) },
});
mock.module('../../tools/plan/dist/src/infrastructure/admission.js', {
  exports: { responsesIssuers: { specimen: () => ({ path: 'admitted' }) } },
});
let served = 0;
mock.module('../../packages/sandbox/dist/src/native-specimens.js', {
  exports: {
    async runResponsesSpecimen(proc, _agent, emit, identity, _ports, expected) {
      const [name, raw] = records[served++];
      const evidence = JSON.parse(raw);
      assert.equal(proc.env.ARCHITECT_OS_SPECIMEN_EVIDENCE, 'admitted');
      assert.deepEqual(proc.argv.slice(3), [evidence.specimen, evidence.model, 'responses']);
      assert.deepEqual(identity, evidence.cohort);
      assert.equal(expected, evidence.attempt);
      emit(wrongRun ? name.replace('-' + cohort.run_id + '-', '-' + (cohort.run_id + 1) + '-') : name, raw);
      return failed && served === 6 ? 1 : 0;
    },
  },
});
const { qualifyOpenAI } = await import('../../scripts/qualify-openai.mjs');
const run = (...args) => qualifyOpenAI({ ...env }, args, async () => assert.fail('network'));
assert.equal(await run(), 0);
assert.deepEqual(capacity, [6]);
await assert.rejects(run('build-anchor:2'));
await assert.rejects(run('unknown'));
if (wrongRun) {
  await assert.rejects(run('build-anchor:1'));
  assert.equal(served, 1);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(existsSync(env.GITHUB_OUTPUT), false);
} else {
  for (const [index, [name, raw]] of records.entries()) {
    const { specimen, attempt } = JSON.parse(raw);
    const slot = specimen + ':' + attempt;
    assert.equal(existsSync(env.GITHUB_OUTPUT), false);
    assert.equal(await run(slot), failed && index === 5 ? 1 : 0);
    await assert.rejects(run(slot));
    assert.equal(readFileSync(join(dir, name), 'utf8'), raw);
  }
  assert.equal(served, 6);
  assert.equal(readdirSync(dir).length, failed ? 6 : 7);
  if (failed) assert.equal(existsSync(env.GITHUB_OUTPUT), false);
  else {
    const manifest = readFileSync(join(root, 'expected.json'), 'utf8');
    const client = JSON.parse(records[0][1]).client.sha256;
    assert.equal(
      readFileSync(join(dir, 'native-openai-' + client + '-' + cohort.run_id + '.json'), 'utf8'),
      manifest,
    );
    assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'manifest=' + hash('sha256', manifest) + '\n');
  }
}
