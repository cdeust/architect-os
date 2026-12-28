// Loaded before the program of the checks (hosted-passes.mjs): the machine kills the compiler that it starts.
import assert from 'node:assert/strict';
import processes from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const { spawnSync } = processes;
processes.spawnSync = (command, args, options) => {
  const { cwd, encoding, env, stdio, timeout, killSignal, ...others } = options;
  // An option this program does not pass on would be lost without a word.
  assert.deepEqual(others, {});
  const [started, given] =
    args[0] === 'node_modules/typescript/bin/tsc' ? ['/bin/sh', ['-c', 'kill -KILL $$']] : [command, args];
  return spawnSync(started, given, { cwd, encoding, env, stdio, timeout, killSignal });
};
syncBuiltinESMExports();
