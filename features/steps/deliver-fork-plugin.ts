import assert from 'node:assert/strict';
import childProcess, { type SpawnSyncOptions } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { Given, Then, When } from '@cucumber/cucumber';
import {
  createWorkspace,
  runDeliverBin,
  stepFields,
  type DeliverWorkspace,
} from './deliver-feature-plugin.js';

// What the plugin does for a target whose pull request comes from a fork (docs/design/journal/506.md).

interface PluginWorld {
  state: Record<string, unknown>;
}

const workspace = (world: PluginWorld): DeliverWorkspace => world.state['deliverWs'] as DeliverWorkspace;

Given('an Architect OS deliver workspace whose fork cannot be reached', function (this: PluginWorld) {
  this.state['deliverWs'] = createWorkspace('fork-unreachable');
});

/** What the target of the workspace holds, by what a scenario says of it. */
const TARGETS: Readonly<Record<string, string>> = {
  'names a fork': '{"publication":{}}',
  'names no fork': '{"publicationX":{}}',
  'cannot be read': '{',
  'is not an object': 'null',
};

Given(
  /^the target of the workspace (names a fork|names no fork|cannot be read|is not an object)$/,
  function (this: PluginWorld, state: string) {
    writeFileSync(workspace(this).target, TARGETS[state]!);
  },
);

When('the operator requests a feature for that target', function (this: PluginWorld) {
  const ws = workspace(this);
  const paths = ['--launcher', ws.launcher, '--target', ws.target, '--worktree', ws.worktree];
  this.state['deliverResult'] = runDeliverBin(
    ['request', ...paths, ...stepFields(ws, 'request', 'add-widget'), '--feature', 'Add a widget'],
    ws.runtimeRoot,
  );
});

/** The calls the launcher received: where, and what. */
function calls(ws: DeliverWorkspace): { cwd: string; asked: string[] }[] {
  return readFileSync(ws.logFile, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { cwd: string; args: string[] })
    .map(({ cwd, args }) => ({ cwd, asked: args.slice(6) }));
}

Then(
  /^the host was asked for the access to the fork from the worktree, (then for the request|and nothing else)$/,
  function (this: PluginWorld, next: string) {
    const ws = workspace(this);
    const [access, ...others] = calls(ws);
    const asked = ['deliver', '--', '--access', 'add-widget', ws.target];
    assert.deepEqual(access, { cwd: ws.worktree, asked });
    assert.deepEqual(
      others.map((call) => call.asked[2]),
      next === 'and nothing else' ? [] : ['feature-request'],
    );
  },
);

Then('the host was asked for the request, and nothing else', function (this: PluginWorld) {
  assert.deepEqual(
    calls(workspace(this)).map((call) => call.asked[2]),
    ['feature-request'],
  );
});

Then(
  'the delivery adapter hands the host {string} with {string} stdio',
  function (this: PluginWorld, options: string, stdio: string) {
    const ws = workspace(this);
    // Observe the descriptors the launcher would be given, without a session of the operator.
    const launch = mock.method(childProcess, 'spawnSync', () => ({ status: 0 }));
    try {
      syncBuiltinESMExports();
      const fields = stepFields(ws, 'deliver', 'add-widget');
      const result = runDeliverBin(
        ['deliver', '--launcher', ws.launcher, ...fields, ...options.split(' ')],
        ws.runtimeRoot,
      );
      assert.equal(result.status, 0, result.stderr);
      const [, args, given] = launch.mock.calls[0]!.arguments as unknown as [
        string,
        string[],
        SpawnSyncOptions,
      ];
      assert.equal(given.cwd, ws.worktree);
      assert.deepEqual(args.slice(6), ['deliver', '--', 'add-widget', ...options.split(' ')]);
      assert.deepEqual(given.stdio, stdio === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe']);
    } finally {
      launch.mock.restore();
      syncBuiltinESMExports();
    }
  },
);
