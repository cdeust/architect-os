import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  hostedTarget,
  LAUNCHER_REPOSITORY,
  LAUNCHER_TARGET,
  parseLoopTarget,
  type HostedTarget,
} from '../../src/delivery-target.js';
import { Then, When, type SandboxWorld } from './helpers.js';

const ROOT = join(import.meta.dirname, '../../../..');
const found = (world: SandboxWorld) => world.state['hostedTarget'] as HostedTarget;

When(
  'a job of the repository {string} started in {string} asks for its target in {string}',
  function (repository: string, launcher: string, temp: string) {
    const env = { GITHUB_REPOSITORY: repository, RUNNER_TEMP: temp };
    this.state['hostedTarget'] = hostedTarget(env, launcher);
  },
);

When('a command of a workstation started in {string} asks for its target', function (launcher: string) {
  this.state['hostedTarget'] = hostedTarget({}, launcher);
});

Then(
  'the target is foreign {string}, at {string}, described by {string}',
  function (foreign: string, root: string, file: string) {
    assert.deepEqual(found(this), { foreign: foreign === 'true', root, file });
  },
);

const committed = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, LAUNCHER_TARGET), 'utf8')) as Record<string, unknown>;

Then('the description of the launcher names the repository of the launcher', function () {
  assert.equal(committed()['repository'], LAUNCHER_REPOSITORY);
});

Then(
  'the loop reads the application of a target, and refuses its gate unless it is the launcher',
  function () {
    const own = committed();
    const { repository, destination, workPrefix, operators, requires } = own;
    const { identity } = requires as { identity: unknown };
    const read = { ok: true, repository, destination, workPrefix, operators, identity, prepare: undefined };
    assert.deepEqual(parseLoopTarget(own, false), read);
    const refused = parseLoopTarget(own, true);
    assert.ok(!refused.ok && refused.reason.includes('requires.gate'), JSON.stringify(refused));
    const target = { ...own, appendOnly: [], requires: { ...(requires as object), gate: 'none' } };
    assert.deepEqual(parseLoopTarget(target, true), read);
    const prepare = { environment: '/home/runner/aos-environment', commands: [['true']] };
    const checks = [{ name: 'tests', command: ['true'], limitSeconds: 60 }];
    const declared = {
      ...target,
      requires: { ...target.requires, step: { outcome: 'passed', checks } },
      prepare,
    };
    assert.deepEqual(parseLoopTarget(declared, true), { ...read, prepare });
  },
);
