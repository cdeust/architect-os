import { spawnSync } from 'node:child_process';
import { fstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';

function native(args: string[], input?: string): number {
  const fd = Number(process.env.AOS_GATE_LEASE_FD);
  const inherited = process.env.AOS_GATE_LEASE_FD !== undefined;
  if (inherited && (!Number.isSafeInteger(fd) || fd <= 2)) throw new Error('GATE_ACTIVE_LEASE_REQUIRED');
  const env = { ...process.env };
  delete env.AOS_GATE_LEASE_FD;
  const inheritedStreams: ('inherit' | number)[] = ['inherit', 'inherit'];
  if (inherited) {
    // Never pass an unrelated stream or credential descriptor to the helper.
    if (!fstatSync(fd).isDirectory()) throw new Error('GATE_ACTIVE_LEASE_REQUIRED');
    inheritedStreams.push(fd);
    env.AOS_GATE_LEASE_FD = '3';
  }
  // Resolve inside the operation. Importing the Gate's test support must not start or locate a native process.
  const helper = join(
    dirname(createRequire(import.meta.url).resolve('@architect-os/test-gate/package.json')),
    'with-tree-lock.py',
  );
  const launch = (stdin: 'inherit' | 'ignore' | number) =>
    spawnSync('/usr/bin/python3', ['-I', helper, ...args], { env, stdio: [stdin, ...inheritedStreams] });
  const child = input === undefined ? launch('inherit') : withInput(input, launch);
  if (child.error) throw child.error;
  return child.status ?? 1;
}

export function runGateWithLease(mode: 'local' | 'hosted', args: string[]): number {
  const ext = extname(new URL(import.meta.url).pathname);
  const entry = new URL('./locked-command' + ext, import.meta.url).href;
  const invoke =
    'import {runLocked} from ' +
    JSON.stringify(entry) +
    ';process.exitCode = await runLocked(' +
    JSON.stringify(mode) +
    ', process.argv.slice(1));';
  return native([
    'exec',
    process.execPath,
    '--import',
    import.meta.resolve('tsx'),
    '--input-type=module',
    '-e',
    invoke,
    '--',
    ...args,
  ]);
}

export function changeReplayFile(file: string, source: string, mutated: string): void {
  if (native(['begin'], JSON.stringify({ file, source, mutated })) !== 0)
    throw new Error('GATE_MUTATION_REFUSED');
}

export function restoreReplayFile(): void {
  if (native(['restore']) !== 0) throw new Error('GATE_RESTORATION_REFUSED');
}

export function clearGateReceipt(): void {
  if (native(['discard']) !== 0) throw new Error('GATE_RECEIPT_INVALIDATION_FAILED');
}

export function requireCheckedCommit(sha: string): void {
  if (native(['verify', sha]) !== 0) throw new Error('GATE_RECEIPT_TREE_CHANGED');
}

export const nativeReplacement = { begin: changeReplayFile, restore: restoreReplayFile };
