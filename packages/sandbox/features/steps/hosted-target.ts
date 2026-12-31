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
  'a job of the repository {string} asks for its target in {string}',
  function (repository: string, temp: string) {
    const env = { GITHUB_REPOSITORY: repository, RUNNER_TEMP: temp };
    this.state['hostedTarget'] = hostedTarget(env);
  },
);

When('a command of a workstation asks for its target', function () {
  this.state['hostedTarget'] = hostedTarget({});
});

Then(
  'the target is another repository, at {string}, described by {string}',
  function (root: string, file: string) {
    assert.deepEqual(found(this), { foreign: true, root, file });
  },
);

Then('the target is the launcher, described by {string}', function (file: string) {
  assert.deepEqual(found(this), { foreign: false, file });
});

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
