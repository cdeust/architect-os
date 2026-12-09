import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { insideCheckout } from '@architect-os/sandbox';
import { checkPrivateDirectory } from '@architect-os/sandbox/state-journal';

/** A named refusal of where a host file would be written. Any other error of the check carries no name. */
export class OutputRefusal extends Error {}

/**
 * Where Plan writes a file the operator names (a feature request and its policy, an approval decision): new
 * files in one existing private host directory, never in a checkout a session can write. Each path is absolute
 * and written as it resolves; their one parent is a directory owned by the process user, mode 0700, reached
 * through no link (`checkPrivateDirectory` throws without a name otherwise), with no `.git` in it nor above it.
 * The caller then creates each file exclusively (`wx`), which refuses an occupied leaf, a link included.
 */
export function requirePrivateOutputs(
  prefix: string,
  paths: readonly [string, ...string[]],
  allowedParent?: string,
): void {
  if (!paths.every((path) => isAbsolute(path))) throw new OutputRefusal(`${prefix}_ABSOLUTE_REQUIRED`);
  if (!paths.every((path) => resolve(path) === path)) throw new OutputRefusal(`${prefix}_CANONICAL_REQUIRED`);
  const parent = dirname(paths[0]);
  if (!paths.every((path) => dirname(path) === parent)) throw new OutputRefusal(`${prefix}_PARENT_MISMATCH`);
  if (allowedParent !== undefined && parent !== allowedParent)
    throw new OutputRefusal(`${prefix}_OUTSIDE_EVIDENCE_ROOT`);
  checkPrivateDirectory(parent, lstatSync(parent, { bigint: true }).dev);
  if (insideCheckout(parent)) throw new OutputRefusal(`${prefix}_INSIDE_CHECKOUT`);
}
