// The description of the target, as the launcher commits it (docs/design/journal/152-la-cible-d-une-livraison.md): the
// one description the delivery can use until an admission receipt names another. It is read from the commit of the
// launcher, and it describes the repository of the launcher alone, so that no other repository is delivered as this one.
//
// The launcher is the checkout whose code runs. Started from a launcher apart
// (`"$LAUNCHER/aos" -- npm --prefix "$LAUNCHER" run deliver -- <name>`, in the worktree to deliver), the description is
// not the one of the delivered commit, which a session wrote. Started in the worktree itself, the launcher is that
// worktree: its commit gives both this code and the description, and nothing here can refuse it, since code a session
// wrote cannot be asked to refuse itself. The boundary is which checkout starts the command.
//
// This file is the only one of production that may import the reading of a description that can declare a gate command
// (.dependency-cruiser.cjs, `launcher-delivery-target-only-from-the-launcher-reader`).
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseLauncherDeliveryTarget } from '@architect-os/sandbox/launcher-delivery-target';
import type { Target } from '../domain/target.js';
import { closedGit, closedGitRun, treeEntries } from './git-repository.js';
import type { HostEnvironment } from './host-process.js';

/** The checkout the command runs from, and the path, in it, of the target description it commits. */
export interface Launcher {
  readonly root: string;
  readonly target: string;
}

export type LoadedTarget = { ok: true; target: Target; sha256: string } | { ok: false; reason: string };

/**
 * What git answers for a directory: the top of the checkout it is in, the directory of its repository, which its
 * linked worktrees share, and its commit. Undefined when the directory is in no repository, or in one that has no
 * commit yet.
 */
function checkoutOf(
  directory: string,
  git: string,
  host: HostEnvironment,
): { top: string; repository: string; head: string } | undefined {
  const head = closedGit(git, directory, host, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (head.status !== 0) return undefined;
  // One line each, in the order asked. `--path-format=absolute` prints canonical paths (git-rev-parse(1)): two
  // checkouts of one repository print the same directory for it, and the top is the physical path of the checkout.
  const [top, repository] = closedGitRun(git, directory, host, [
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
  ])
    .out.toString()
    .split('\n');
  return { top: top as string, repository: repository as string, head: head.out.toString().trim() };
}

/**
 * The bytes of the file the checkout holds at `path` under its top, or undefined when no file is there by that very
 * path. A link, in place of the file or of a directory above it, is not the file the commit records, whatever it leads
 * to: `top` is a physical path, so the path of the file is its own real path only when nothing on the way is a link.
 */
function onDisk(top: string, path: string): Buffer | null {
  const file = join(top, path);
  try {
    return realpathSync(file) === file ? readFileSync(file) : null;
  } catch {
    return null;
  }
}

/**
 * The target description the commit of the launcher records at `launcher.target`. Refused, with a reason: when the
 * launcher is not the top of the checkout git answers for it (unpacked inside another repository, it would be read as
 * that repository: its path would be looked up from another root in the tree than on the disk); when `worktree` is not
 * a checkout of the repository of the launcher; when that commit records no regular file there; when the file of the
 * checkout is not the recorded one (an edit that no commit holds would be ignored without a word); or when the
 * recorded bytes are not a description.
 */
export function launcherTarget(
  launcher: Launcher,
  worktree: string,
  git: string,
  host: HostEnvironment,
): LoadedTarget {
  const from = checkoutOf(launcher.root, git, host);
  if (from !== undefined && realpathSync(launcher.root) !== from.top) {
    return {
      ok: false,
      reason: 'the launcher is not the top of a checkout of its own: no target description is read from it',
    };
  }
  const delivered = checkoutOf(worktree, git, host);
  if (from === undefined || delivered === undefined || from.repository !== delivered.repository) {
    return {
      ok: false,
      reason:
        'the worktree is not a checkout of the repository of this launcher: no target description names it',
    };
  }
  // The launcher is the top of its checkout: the path is the same from the root of the tree and under `from.top`.
  const listing = closedGitRun(git, from.top, host, ['ls-tree', '-r', '-z', '--full-tree', from.head]);
  const entry = treeEntries(listing.out, (path) => path === launcher.target)[0];
  if (entry?.regular !== true) {
    return { ok: false, reason: 'the commit of the launcher records no target description' };
  }
  const recorded = closedGitRun(git, from.top, host, ['cat-file', 'blob', entry.object]).out;
  const disk = onDisk(from.top, launcher.target);
  if (disk === null || !disk.equals(recorded)) {
    return { ok: false, reason: 'the target description of the launcher is not the one its commit records' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(recorded));
  } catch {
    return { ok: false, reason: 'the target description cannot be read' };
  }
  const parsed = parseLauncherDeliveryTarget(raw);
  return parsed.ok
    ? { ok: true, target: parsed.target, sha256: createHash('sha256').update(recorded).digest('hex') }
    : { ok: false, reason: `the target description is refused: ${parsed.reason}` };
}
