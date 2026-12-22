import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArchitectureRefused } from './architecture-files.js';

/**
 * What a command that writes views does: it runs `write` on the root its argument names, this repository without one,
 * and prints each path written. A refusal is said by its reasons on stderr, with exit code 2; any other error is thrown.
 */
export function diagramCommand(write: (root: string) => readonly string[]): void {
  const root = resolve(process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  try {
    for (const path of write(root)) process.stdout.write(`${path}\n`);
  } catch (error) {
    if (!(error instanceof ArchitectureRefused)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
