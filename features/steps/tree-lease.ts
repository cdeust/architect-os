import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readGateReceipt } from '@architect-os/sandbox/gate-receipt';
import { runEntry } from '../../packages/sandbox/features/fresh-entry.js';
import { repository, type GateWorld } from '../../tools/test-gate/features/steps/repository.js';
import { publishCheckedGate, runLocked } from '../../tools/test-gate/src/infrastructure/locked-command.js';
import { FIRST_RUN } from '../../tools/test-gate/src/infrastructure/first-run.js';
import { GateConfigSchema } from '../../tools/test-gate/src/infrastructure/config.js';
import { Workspace } from '../../tools/test-gate/src/infrastructure/workspace.js';
import {
  changeReplayFile,
  nativeReplacement,
  clearGateReceipt,
  requireCheckedCommit,
  restoreReplayFile,
  runGateWithLease,
} from '../../tools/test-gate/src/infrastructure/tree-lease.js';
import { ROOT, Then } from './helpers.js';

// Preserve Node's native environment object. A spawn with no options inherits the OS environment.
function installNativeEnvironment(env: NodeJS.ProcessEnv): void {
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, env);
}

const sha = 'a'.repeat(40);
const adapters: Record<string, () => unknown> = {
  local: () => runGateWithLease('local', ['check', '--job', 'linux']),
  hosted: () => runGateWithLease('hosted', ['lane', '7']),
  begin: () => changeReplayFile('src/file', 'before', 'after'),
  restore: restoreReplayFile,
  discard: clearGateReceipt,
  verify: () => requireCheckedCommit(sha),
};
type Call = {
  program: string;
  args: string[];
  options: { env: NodeJS.ProcessEnv; stdio: unknown[] };
  /** What the program would have read from the file it was given as its input. */
  input: string | undefined;
};
function withNative(result: unknown, action: (calls: Call[]) => void) {
  const calls: Call[] = [];
  const mocked = mock.method(
    childProcess,
    'spawnSync',
    (program: string, args: string[], options: Call['options']) => {
      const [stdin] = options.stdio;
      calls.push({
        program,
        args,
        options,
        input: typeof stdin === 'number' ? readFileSync(stdin, 'utf8') : undefined,
      });
      return result;
    },
  );
  syncBuiltinESMExports();
  try {
    action(calls);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
}
function withDescriptor(value: string | undefined, action: () => void) {
  const saved = process.env.AOS_GATE_LEASE_FD;
  try {
    if (value === undefined) delete process.env.AOS_GATE_LEASE_FD;
    else process.env.AOS_GATE_LEASE_FD = value;
    action();
  } finally {
    if (saved === undefined) delete process.env.AOS_GATE_LEASE_FD;
    else process.env.AOS_GATE_LEASE_FD = saved;
  }
}
Then('the native Gate adapter performs {string} through the fixed interpreter', function (kind: string) {
  assert.equal(nativeReplacement.begin, changeReplayFile);
  assert.equal(nativeReplacement.restore, restoreReplayFile);
  const fd = openSync(tmpdir(), 'r');
  try {
    for (const inherited of [false, true])
      withDescriptor(inherited ? String(fd) : undefined, () =>
        withNative({ status: 0 }, (calls) => {
          let result: unknown;
          assert.doesNotThrow(() => {
            result = adapters[kind]!();
          }, 'the installed lease helper resolves and accepts the command');
          assert.equal(calls.length, 1);
          const { program, args, options, input } = calls[0]!;
          assert.equal(program, '/usr/bin/python3');
          assert.equal(args[0], '-I');
          assert.ok(args[1]!.endsWith('/tools/test-gate/with-tree-lock.py'));
          assert.ok(options.env, 'the native lease command receives an explicit environment');
          assert.equal(options.env.AOS_GATE_LEASE_FD, inherited ? '3' : undefined);
          assert.equal(options.env.PATH, process.env.PATH);
          const [stdin, ...others] = options.stdio;
          assert.equal(typeof stdin, kind === 'begin' ? 'number' : 'string');
          if (kind !== 'begin') assert.equal(stdin, 'inherit');
          assert.deepEqual(others, ['inherit', 'inherit', ...(inherited ? [fd] : [])]);
          assert.equal(
            input,
            kind === 'begin'
              ? JSON.stringify({ file: 'src/file', source: 'before', mutated: 'after' })
              : undefined,
          );
          if (kind === 'hosted' || kind === 'local') {
            assert.equal(result, 0);
            const entry = new URL(
              '../../tools/test-gate/src/infrastructure/locked-command.ts',
              import.meta.url,
            ).href;
            assert.deepEqual(args.slice(2), [
              'exec',
              process.execPath,
              '--import',
              import.meta.resolve('tsx'),
              '--input-type=module',
              '-e',
              'import {runLocked} from ' +
                JSON.stringify(entry) +
                ';process.exitCode = await runLocked(' +
                JSON.stringify(kind) +
                ', process.argv.slice(1));',
              '--',
              ...(kind === 'hosted' ? ['lane', '7'] : ['check', '--job', 'linux']),
            ]);
          } else assert.deepEqual(args.slice(2), kind === 'verify' ? ['verify', sha] : [kind]);
        }),
      );
  } finally {
    closeSync(fd);
  }
});
Then('the native Gate adapter refuses {string}', function (kind: string) {
  if (kind === 'invalid descriptor') {
    const stat = mock.method(fs, 'fstatSync', () => {
      throw Error('an invalid descriptor must not be inspected');
    });
    syncBuiltinESMExports();
    try {
      for (const invalid of ['bogus', '2', '1.5'])
        withDescriptor(invalid, () =>
          withNative({ status: 0 }, () =>
            assert.throws(() => adapters.local!(), /GATE_ACTIVE_LEASE_REQUIRED/),
          ),
        );
    } finally {
      stat.mock.restore();
      syncBuiltinESMExports();
    }
    return;
  }
  if (kind === 'non-directory') {
    const fd = openSync(fileURLToPath(import.meta.url), 'r');
    try {
      withDescriptor(String(fd), () =>
        withNative({ status: 0 }, (calls) => {
          assert.throws(() => adapters.local!(), /GATE_ACTIVE_LEASE_REQUIRED/);
          assert.equal(calls.length, 0);
        }),
      );
    } finally {
      closeSync(fd);
    }
    return;
  }
  withDescriptor(undefined, () =>
    withNative(
      kind === 'spawn' ? { error: new Error('SPAWN_DENIED') } : { status: kind === 'signal' ? null : 17 },
      () => {
        if (kind === 'signal') {
          assert.equal(adapters.local!(), 1);
          return;
        }
        if (kind === 'spawn') {
          assert.throws(() => adapters.local!(), /SPAWN_DENIED/);
          return;
        }
        const codes: Record<string, string> = {
          begin: 'GATE_MUTATION_REFUSED',
          restore: 'GATE_RESTORATION_REFUSED',
          discard: 'GATE_RECEIPT_INVALIDATION_FAILED',
          verify: 'GATE_RECEIPT_TREE_CHANGED',
        };
        assert.throws(adapters[kind]!, new RegExp(codes[kind]!));
      },
    ),
  );
});
Then('the receipt publisher exercises {string} in a private Git checkout', function (kind: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'publish-'))),
    tree = join(root, 'checkout'),
    run = join(root, 'run', 'r123AbC');
  for (const path of [tree, run, join(root, 'state')]) mkdirSync(path, { recursive: true, mode: 0o700 });
  const config = GateConfigSchema.parse(
    JSON.parse(readFileSync(new URL('../../tools/test-gate/gate.json', import.meta.url), 'utf8')),
  );
  if (kind === 'no linux job') delete config.jobs.linux;
  if (kind === 'mutation off') config.jobs.linux!.mutation = false;
  if (kind === 'no canary') delete config.canary;
  if (kind === 'no mutants') delete config.mutants;
  const work = new Workspace(tree);
  if (kind !== 'no plan')
    work.write(
      config.reports.plan,
      JSON.stringify({
        job: kind === 'macos plan' ? 'macos' : 'linux',
        head: kind === 'wrong type' ? 123 : kind === 'missing head' ? undefined : sha,
      }),
    );
  if (kind !== 'no markdown')
    work.write(config.reports.report, '# Porte de test, job linux : VERTE\n- tête : ' + sha + '\n');
  if (kind !== 'no base')
    work.write(config.reports.baseOut, JSON.stringify({ job: 'linux', sha, count: 1, pickles: ['one'] }));
  const previous = process.cwd(),
    oldRoot = process.env.ARCHITECT_OS_RUNTIME_ROOT,
    oldRun = process.env.ARCHITECT_OS_RUN_DIR;
  try {
    process.chdir(tree);
    process.env.ARCHITECT_OS_RUNTIME_ROOT = root;
    process.env.ARCHITECT_OS_RUN_DIR = run;
    withDescriptor(undefined, () =>
      withNative({ status: kind === 'wrong HEAD' ? 1 : 0 }, (calls) => {
        if (kind === 'linux') {
          publishCheckedGate(config, work);
          assert.equal(readGateReceipt(root, tree), sha);
          assert.equal(calls.length, 1);
          assert.deepEqual(calls[0]!.args.slice(2), ['verify', sha]);
        } else {
          const policy = ['mutation off', 'no linux job', 'no mutants', 'no canary'].includes(kind),
            plan = ['no plan', 'macos plan', 'missing head', 'wrong type'].includes(kind);
          assert.throws(
            () => publishCheckedGate(config, work),
            policy
              ? /GATE_RECEIPT_POLICY_INVALID/
              : plan
                ? /GATE_RECEIPT_PLAN_REQUIRED/
                : kind === 'wrong HEAD'
                  ? /GATE_RECEIPT_TREE_CHANGED/
                  : /GATE_RECEIPT_ARTIFACTS_REQUIRED/,
          );
          assert.equal(calls.length, policy || plan ? 0 : 1);
          assert.equal(readGateReceipt(root, tree), undefined);
        }
      }),
    );
  } finally {
    process.chdir(previous);
    process.env.ARCHITECT_OS_RUNTIME_ROOT = oldRoot;
    process.env.ARCHITECT_OS_RUN_DIR = oldRun;
    rmSync(root, { recursive: true, force: true });
  }
});

Then(
  'a real full Gate publishes the checked commit, preserves it on plan and revokes it on red',
  async function () {
    const repo = repository(this),
      root = realpathSync(mkdtempSync(join(tmpdir(), 'gate-authority-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
      join(root, '.architect-os-runtime-root'),
      'architect-os-runtime-root/v2\nenvironment=hosted-runner\n',
    );
    const admission = this.admitFixture(root),
      run = admission.ARCHITECT_OS_RUN_DIR!;
    cpSync(repo.path('reports'), join(run, 'reports'), { recursive: true });
    const cli = (...args: string[]) =>
      childProcess.spawnSync(
        process.execPath,
        ['--import', import.meta.resolve('tsx'), join(ROOT, 'tools/test-gate/src/main.ts'), ...args],
        { cwd: repo.dir, env: admission, encoding: 'utf8' },
      );
    const planned = cli('plan');
    assert.equal(planned.status, 0, planned.stderr);
    assert.equal(readGateReceipt(root, repo.dir), undefined);
    const native = cli('check');
    assert.equal(native.status, 0, native.stderr + native.stdout);
    const checked = childProcess
      .execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo.dir, encoding: 'utf8' })
      .trim();
    assert.equal(readGateReceipt(root, repo.dir), checked);
    const formerArgv = process.argv;
    const former = process.cwd(),
      env = { ...process.env },
      fd = openSync(repo.dir, 'r');
    try {
      const owner = childProcess.spawnSync(
        '/usr/bin/python3',
        ['-I', '-c', 'import fcntl; fcntl.flock(3, fcntl.LOCK_EX | fcntl.LOCK_NB)'],
        { stdio: ['ignore', 'ignore', 'inherit', fd] },
      );
      assert.equal(owner.status, 0);
      process.chdir(repo.dir);
      process.argv = ['node', 'host', 'unrelated-parent-argument'];
      installNativeEnvironment({ ...admission, AOS_GATE_LEASE_FD: String(fd) });
      // A failed lease forwarding still starts in this scenario's allocation.
      assert.equal(
        childProcess
          .execFileSync(process.execPath, ['-p', 'process.env.ARCHITECT_OS_RUN_DIR'], { encoding: 'utf8' })
          .trim(),
        run,
      );
      assert.equal(await runLocked('local', ['plan', '--job', 'linux']), 0);
      assert.equal(readGateReceipt(root, repo.dir), checked);
      assert.equal(await runLocked('local', ['check', '--job', 'linux']), 0);
      assert.equal(readGateReceipt(root, repo.dir), checked);
      const writes: string[] = [];
      const output = mock.method(process.stdout, 'write', (value: string) => {
        writes.push(value);
        return true;
      });
      try {
        assert.equal(await runLocked('hosted', ['invalid']), 1);
      } finally {
        output.mock.restore();
      }
      assert.match(writes.join(''), /usage : hosted-gate/);
      assert.equal(await runLocked('local', ['check', '--job', 'does-not-exist']), 1);
      assert.equal(await runLocked('local', ['check', '--job', 'macos']), 0);
      assert.equal(readGateReceipt(root, repo.dir), checked);
      rmSync(join(run, 'reports', 'cucumber.ndjson'));
      assert.equal(await runLocked('local', ['check']), 1);
      assert.equal(readGateReceipt(root, repo.dir), undefined);
    } finally {
      closeSync(fd);
      installNativeEnvironment(env);
      process.argv = formerArgv;
      process.chdir(former);
    }
  },
);

Then('both public Gate entries propagate the native lease status and arguments', async function () {
  const calls: { args: string[] }[] = [];
  const capture = mock.method(childProcess, 'spawnSync', (_program: string, args: string[]) => {
    calls.push({ args });
    return { status: 17 };
  });
  syncBuiltinESMExports();
  try {
    for (const [entry, mode] of [
      ['main', 'local'],
      ['hosted', 'hosted'],
    ] as const) {
      const url = new URL('../../tools/test-gate/src/' + entry + '.ts', import.meta.url);
      assert.equal((await runEntry(url, ['lane', '11'])).code, 17);
      const args = calls.at(-1)!.args;
      assert.ok(args.includes('exec'));
      assert.ok(args.some((arg) => arg.includes('await runLocked("' + mode + '"')));
      assert.deepEqual(args.slice(-3), ['--', 'lane', '11']);
    }
  } finally {
    capture.mock.restore();
    syncBuiltinESMExports();
  }
});

Then('the actual hosted entrypoint passes its arguments into Gate', function () {
  const repo = repository(this);
  const env = repo.admittedEnvironment();
  // What an earlier run left goes before anything can refuse, and only for the command that writes it.
  const earlier = join(env.ARCHITECT_OS_RUN_DIR!, FIRST_RUN);
  mkdirSync(dirname(earlier), { recursive: true });
  writeFileSync(earlier, '{}');
  const command = childProcess.spawnSync(
    process.execPath,
    ['--import', import.meta.resolve('tsx'), join(ROOT, 'tools/test-gate/src/hosted.ts'), 'first', '1'],
    { cwd: repo.dir, env, encoding: 'utf8' },
  );
  assert.equal(command.status, 1, command.stderr + command.stdout);
  assert.equal(command.stdout, 'porte de test hébergée : configuration Linux sans canari ou sans mutation\n');
  assert.equal(existsSync(earlier), false);
});
