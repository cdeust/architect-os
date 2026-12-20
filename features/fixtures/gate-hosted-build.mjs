import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mock } from 'node:test';
import * as actual from '../../packages/sandbox/dist/src/tree-fingerprint.js';

const temp = process.argv[2];
const producer = join(temp, 'producer');
const git = (cwd, ...args) =>
  execFileSync(
    'git',
    [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  ).trim();
mkdirSync(producer);
git(producer, 'init', '-q', '-b', 'step/change');
const commit = (title) => {
  git(producer, 'add', '.');
  git(producer, 'commit', '-qm', title);
  return git(producer, 'rev-parse', 'HEAD');
};
writeFileSync(join(producer, 'base'), 'main');
const base = commit('Trusted destination');
writeFileSync(join(producer, 'plan.md'), 'approved');
const parent = commit('Reviewed Plan');
writeFileSync(join(producer, 'result'), 'passed');
const child = commit('Pass');

let trial;
let calls;
mock.module('../../packages/sandbox/dist/src/tree-fingerprint.js', {
  exports: {
    ...actual,
    hostGit: (what, cwd, args, env, limit) => {
      if (cwd === process.cwd()) {
        assert.deepEqual(args, ['rev-parse', 'HEAD']);
        return Buffer.from(trial === 'unrelated main' ? child : base);
      }
      if (args[0] === 'fetch') {
        assert.deepEqual(args.slice(-2), ['https://github.com/cdeust/architect-os', parent]);
        assert.equal(env.GITHUB_TOKEN, undefined);
        assert.ok(!Object.values(env).some((v) => v.includes('Authorization:')));
        args = [...args.slice(0, -2), producer, parent];
      }
      return actual.hostGit(what, cwd, args, env, limit);
    },
  },
});
mock.module('../../tools/deliver/src/main.ts', {
  exports: {
    deliverDependencies: (proc) => {
      assert.equal(proc, process);
      return 'trusted launcher';
    },
    runHostedGate: async (deps, { worktree, commit, destination }) => {
      calls++;
      assert.equal(deps, 'trusted launcher');
      assert.equal(destination, base);
      assert.equal(commit, child);
      assert.equal(git(worktree, 'rev-parse', 'HEAD'), child);
      assert.equal(git(worktree, 'rev-parse', 'refs/remotes/origin/main'), base);
      assert.equal(git(worktree, 'rev-parse', '--git-common-dir'), '.git');
      assert.equal(readFileSync(join(worktree, 'result'), 'utf8'), 'passed');
      if (trial === 'gate refuses') throw Error('BUILD_GATE_COMMAND_FAILED');
      if (trial === 'modified checkout') writeFileSync(join(worktree, 'result'), 'edited');
      if (trial === 'destination moved') git(worktree, 'update-ref', 'refs/remotes/origin/main', parent);
    },
  },
});
const { packBuild } = await import('../../scripts/build-bundle.mjs');
const { gateHostedBuild } = await import('../../scripts/gate-hosted-build.mjs');
const { sha256 } = await packBuild(producer, join(temp, 'candidate'), {
  step: 'change',
  commit: child,
  parent,
});
const changes = {
  'previous attempt': { STAGE_ATTEMPT: '1' },
  'failed job': { BUILD_RESULT: 'failure' },
  'invalid step': { STEP: '../bad' },
  'invalid digest': { BUNDLE_SHA256: sha256.slice(1) },
  'invalid parent': { EXECUTION_SHA: parent.slice(1) },
  'invalid child': { BUILD_SHA: '-invalid' },
  'same revision': { EXECUTION_SHA: child },
  'different launcher': { GITHUB_SHA: parent, BASE_SHA: parent },
  'different base': { BASE_SHA: parent },
  'unrelated main': { GITHUB_SHA: child, BASE_SHA: child },
  'different bytes': { BUNDLE_SHA256: '0'.repeat(64) },
};
const rows = [];
for (trial of JSON.parse(readFileSync(0, 'utf8'))) {
  calls = 0;
  Object.assign(process.env, {
    GITHUB_WORKSPACE: process.cwd(),
    RUNNER_TEMP: temp,
    STEP: 'change',
    EXECUTION_SHA: parent,
    GITHUB_SHA: base,
    BASE_SHA: base,
    BUILD_SHA: child,
    BUILD_RESULT: 'success',
    BUNDLE_SHA256: sha256,
    GITHUB_RUN_ATTEMPT: '2',
    STAGE_ATTEMPT: '2',
    ...changes[trial],
  });
  let result = 'passed';
  try {
    await gateHostedBuild();
  } catch (error) {
    result = error.message;
  }
  rows.push({ case: trial, result, 'gate calls': String(calls) });
}
console.log(JSON.stringify(rows));
