// The description of the target, as the launcher commits it (docs/design/journal/152-la-cible-d-une-livraison.md): the
// one description the delivery can use until an admission receipt names another. It is read from the commit of the
// launcher, never from a file of the tree to deliver, which a session wrote; and it describes the repository of the
// launcher alone, so that no other repository is delivered as this one.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ParseTarget, Target } from '../domain/target.js';
import { closedGit, closedGitRun, treeEntries } from './git-repository.js';
import type { HostEnvironment } from './host-process.js';

/** The checkout the command runs from, and the path, in it, of the target description it commits. */
export interface Launcher {
  readonly root: string;
  readonly target: string;
}

export type LoadedTarget = { ok: true; target: Target } | { ok: false; reason: string };

/**
 * What a checkout is of and where it is: the directory of its repository, which its linked worktrees share, and its
 * commit. Undefined when the directory is in no repository, or in one that has no commit yet.
 */
function checkoutOf(
  directory: string,
  git: string,
  host: HostEnvironment,
): { repository: string; head: string } | undefined {
  const head = closedGit(git, directory, host, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (head.status !== 0) return undefined;
  // `--path-format=absolute` prints a canonical path (git-rev-parse(1)): two checkouts of one repository print the same.
  const common = closedGitRun(git, directory, host, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  return { repository: common.out.toString(), head: head.out.toString().trim() };
}

/** The bytes of the file on the disk, or undefined when there is none to read. */
function onDisk(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

/**
 * The target description the commit of the launcher records at `launcher.target`, checked by `parse`. Refused, with a
 * reason, when `worktree` is not a checkout of the repository of the launcher, when that commit records no regular
 * file there, when the file of the checkout is not the recorded one (an edit that no commit holds would be ignored
 * without a word), or when the recorded bytes are not a description.
 */
export function launcherTarget(
  launcher: Launcher,
  worktree: string,
  git: string,
  host: HostEnvironment,
  parse: ParseTarget,
): LoadedTarget {
  const from = checkoutOf(launcher.root, git, host);
  const delivered = checkoutOf(worktree, git, host);
  if (from === undefined || delivered === undefined || from.repository !== delivered.repository) {
    return {
      ok: false,
      reason:
        'the worktree is not a checkout of the repository of this launcher: no target description names it',
    };
  }
  const listing = closedGitRun(git, launcher.root, host, ['ls-tree', '-r', '-z', '--full-tree', from.head]);
  const entry = treeEntries(listing.out, (path) => path === launcher.target)[0];
  if (entry?.regular !== true) {
    return { ok: false, reason: 'the commit of the launcher records no target description' };
  }
  const recorded = closedGitRun(git, launcher.root, host, ['cat-file', 'blob', entry.object]).out;
  if (onDisk(join(launcher.root, launcher.target))?.equals(recorded) !== true) {
    return { ok: false, reason: 'the target description of the launcher is not the one its commit records' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(recorded));
  } catch {
    return { ok: false, reason: 'the target description cannot be read' };
  }
  const parsed = parse(raw, 'launcher');
  return parsed.ok ? parsed : { ok: false, reason: `the target description is refused: ${parsed.reason}` };
}
