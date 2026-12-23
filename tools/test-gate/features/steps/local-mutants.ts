import assert from 'node:assert/strict';
import { FIRST_RUN_NATIVE, FIRST_RUN_TIMES } from '../../src/infrastructure/first-run.js';
import { runLocalMutants } from '../../src/infrastructure/local-mutants.js';
import { PLAN } from '../../src/infrastructure/hosted-job.js';
import { HOSTED_WORK } from '../../src/infrastructure/work-policy.js';
import type { Answer, Campaign } from './campaign.js';
import { campaign } from './hosted-gate.js';
import { Then, When, repository, type GateWorld } from './repository.js';

// Steps of features/local-mutants.feature: the two commands of the gate of one machine, on the same model of a suite.

const LONG = { timeout: 600_000 };
const REPORT = 'reports/mutation/mutation.json';

const local = (own: Campaign, command: 'first-run' | 'mutants') =>
  own.timed(command, (job) => runLocalMutants(command, job));

async function judged(world: GateWorld): Promise<void> {
  const own = campaign(world);
  world.state['first'] = await local(own, 'first-run');
  const { native, times } = await own.recorded(own.plan().scenarios);
  own.repo.write(FIRST_RUN_NATIVE, native);
  own.repo.write(FIRST_RUN_TIMES, times);
  const answer = await local(own, 'mutants');
  assert.equal(answer.code, 0, answer.output);
  world.state['answer'] = answer;
}

When('one machine judges the change', LONG, async function () {
  await judged(this);
});

When('one machine judges the same change', LONG, async function () {
  const { repo } = campaign(this);
  this.state['hosted'] = repo.read(REPORT);
  repo.remove('reports');
  await judged(this);
});

Then(
  'it played the first run in one part of {int} scenarios, then answered {string}',
  function (scenarios: number, said: string) {
    const own = campaign(this);
    assert.deepEqual(own.plan().jobs, { suite: 1, first: 1, lanes: 1 });
    const { code, output } = this.state['first'] as Answer;
    assert.deepEqual({ code, output }, { code: 0, output: `premier run : ${scenarios} scénario(s)\n` });
    assert.equal((this.state['answer'] as Answer).output, said + '\n');
  },
);

Then('its mutation report is the one of the hosted jobs, byte for byte', function () {
  assert.equal(campaign(this).repo.read(REPORT), this.state['hosted']);
});

const GIVEN: Record<string, (own: Campaign) => void> = {
  'no plan': ({ repo }) => repo.remove(PLAN),
  'no report of Stryker': ({ repo }) => repo.remove(FIRST_RUN_NATIVE),
  'no times of the first run': ({ repo }) => repo.remove(FIRST_RUN_TIMES),
  'the plan of another commit': ({ repo }) => repo.commit('head'),
  'a policy that is no JSON': ({ repo }) => repo.write(HOSTED_WORK, '{'),
};

When('{string} is run again with {}', LONG, async function (command: string, given: string) {
  const own = campaign(this);
  (GIVEN[given] as (one: Campaign) => void)(own);
  this.state['refused'] = await local(own, command as 'mutants').then(
    ({ code, output }) => assert.fail(`${code}: ${output}`),
    (error: Error) => error.message,
  );
});

Then('the gate of one machine refuses it: {string}', function (refusal: string) {
  assert.equal((this.state['refused'] as string).slice(0, refusal.length), refusal);
});

Then('none of these files is left: {string}', function (files: string) {
  const { repo } = campaign(this);
  assert.deepEqual(
    files.split(', ').filter((path) => repo.exists(path)),
    [],
  );
});

When('the gate command {string} runs', async function (command: string) {
  await repository(this).run([command]);
});
