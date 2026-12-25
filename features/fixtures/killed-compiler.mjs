// Loaded before the program of the checks (hosted-passes.mjs): the machine kills the compiler that it starts.
import processes from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const { spawnSync } = processes;
processes.spawnSync = (command, args, options) =>
  args[0] === 'node_modules/typescript/bin/tsc'
    ? spawnSync('/bin/sh', ['-c', 'kill -KILL $$'], options)
    : spawnSync(command, args, options);
syncBuiltinESMExports();
