import { lstatSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { insideCheckout } from '@architect-os/sandbox';
import { checkPrivateDirectory, requireNoAccessList } from '@architect-os/sandbox/state-journal';

/** A named refusal of where a host file would be written. Any other error of the check carries no name. */
export class OutputRefusal extends Error {}

/**
 * A directory above the private one (so a directory: it is reached by its canonical path) that only the account running the host or the superuser can change: it is
 * theirs, and no other account may write to it, unless the sticky bit keeps every entry to its owner (`/tmp`). An
 * account that could write to such a directory could swap the private directory for its own between the check
 * and the write, whatever the mode of the private directory.
 */
export function requireSealedAncestors(directory: string, account: number): string[] {
  const chain: string[] = [];
  for (let ancestor = dirname(directory); ; ancestor = dirname(ancestor)) {
    const stat = lstatSync(ancestor);
    const sticky = (stat.mode & 0o1000) !== 0;
    if ((stat.uid !== 0 && stat.uid !== account) || ((stat.mode & 0o022) !== 0 && !sticky))
      throw new Error(
        `unsafe ancestor of a private output: ${ancestor} (owner ${stat.uid}, mode ${(stat.mode & 0o7777).toString(8)})`,
      );
    chain.push(ancestor);
    if (dirname(ancestor) === ancestor) return chain;
  }
}

/**
 * Where Plan writes a file the operator names (a feature request and its policy, the specimen proof; the approval
 * is no file of the operator's, the issuer records it in the host authority, journal §172): new files in one
 * existing private host directory, never in a checkout a session can write.
 * Each path is absolute and written as it resolves; their one parent is a directory of the account running the
 * host (its real user, as everywhere in the host), mode 0700, reached through no link (`checkPrivateDirectory`
 * throws without a name otherwise), with no `.git` in it nor above it, and with no access list. Every directory
 * above it belongs to that account or to the superuser and is closed to every other account (the sticky
 * directory excepted), so nobody else can put another directory in its place. The caller then creates each file
 * exclusively (`wx`), which refuses an occupied leaf, a link included.
 */
export function requirePrivateOutputs(
  prefix: string,
  paths: readonly [string, ...string[]],
  account: number = process.getuid!(),
): void {
  if (!paths.every((path) => isAbsolute(path))) throw new OutputRefusal(`${prefix}_ABSOLUTE_REQUIRED`);
  if (!paths.every((path) => resolve(path) === path)) throw new OutputRefusal(`${prefix}_CANONICAL_REQUIRED`);
  const parent = dirname(paths[0]);
  if (!paths.every((path) => dirname(path) === parent)) throw new OutputRefusal(`${prefix}_PARENT_MISMATCH`);
  checkPrivateDirectory(parent, lstatSync(parent, { bigint: true }).dev);
  if (insideCheckout(parent)) throw new OutputRefusal(`${prefix}_INSIDE_CHECKOUT`);
  requireNoAccessList([parent, ...requireSealedAncestors(parent, account)]);
}

/** One new private file, 0600, written where `requirePrivateOutputs` allows it and nowhere else. */
export function writePrivateOutput(prefix: string, path: string, text: string): void {
  requirePrivateOutputs(prefix, [path]);
  writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
}
