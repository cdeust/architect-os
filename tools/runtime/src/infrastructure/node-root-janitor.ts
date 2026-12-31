// The RootJanitor of the host: Node built-ins only (the admission runs before any install). Declarations read:
// node_modules/@types/node/fs.d.ts (lstatSync with `bigint` and `throwIfNoEntry`, readdirSync, realpathSync.native,
// openSync with constants.O_WRONLY, O_NONBLOCK, O_NOFOLLOW, O_DIRECTORY, O_CREAT, O_EXCL, fstatSync, fchmodSync,
// readFileSync and writeFileSync on a descriptor, closeSync, unlinkSync, rmdirSync, renameSync; an error's `code`, such as
// ENXIO, EEXIST) and process.d.ts (getuid).
//
// A link is never followed: every entry is judged by `lstat`, a link is removed as itself, and the directory holding
// an entry is checked to be reached by its own path (`realpath`) just before the entry is removed or created. Node
// offers no `unlinkat`: nothing but the modes below keeps another process from moving a directory after that check.
//
// The owner of a run may be gone while the guest it started lives on, under another account, with directories of the
// run it can still write (`packages/sandbox`). So a walk, whether it counts or removes, lists no directory before that
// guest is shut out of it: the directory belongs to this account, it is the very one that was judged, by its descriptor,
// and that descriptor gives it the mode 0700. The system checks the mode at each change of an entry, even for a process
// already inside. From the top down, every directory on the way is then shut, and what was judged in one is still what
// is there. A directory of another account cannot be shut: it is never listed; an empty one is removed, any other stops
// the walk. The same mode opens to this account the directories a session sealed (0555).
//
// Every operation runs whole inside one `try`: a path that is not made of plain components, an entry that is absent,
// of another kind, on another device or reached through a link, and an error of the system all end it with the same
// answer, none, `unknown`, `failed` or false. An entry that vanishes while the operation runs (another admission retired
// it at the same instant) ends it the same way; the next admission finds what is left.
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  type BigIntStats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Creation, OwnerState, RootJanitor, TreeSize } from '#runtime/domain/janitor.js';
import type { DirectoryIdentity } from '#runtime/domain/ports.js';
import { isComponent, type Below } from '#runtime/domain/root.js';

const codeOf = (error: unknown): unknown => (error as { code?: unknown }).code;

/** What ends an operation that refuses: its `catch` gives the refusing answer. */
class Refusal extends Error {}

function refuse(): never {
  throw new Refusal();
}

/** The path of components below the root; refused when one of them is not a plain component. */
function pathOf(root: string, below: Below): string {
  return below.length > 0 && below.every(isComponent) ? join(root, ...below) : refuse();
}

/** What is at `path`, not followed if it is a link; ENOENT when nothing is. */
const entry = (path: string): BigIntStats => lstatSync(path, { bigint: true });

/** Whether a directory is reached by its own path, with no link on the way; ENOENT when it is absent. */
const physical = (directory: string): boolean => realpathSync.native(directory) === directory;

/**
 * Whether the root is still the directory the admission found, by its inode. Its device is the device of every entry
 * judged below it, each against `identity.device`.
 */
const sameRoot = (root: string, identity: DirectoryIdentity): boolean => entry(root).ino === identity.inode;

/** What a directory is, whatever path leads to it: two numbers of 64 bits, which a text or a double would confuse. */
const identityOf = (stats: BigIntStats): DirectoryIdentity => ({ device: stats.dev, inode: stats.ino });

export class NodeRootJanitor implements RootJanitor {
  private readonly account: bigint;
  private readonly open: typeof openSync;

  /**
   * `account`: whose owner FIFOs and directories these are; this process's by default, another in a scenario.
   * `open`: how a directory to shut is opened; a scenario moves the directory at that instant.
   */
  constructor(account: number = process.getuid!(), open: typeof openSync = openSync) {
    this.account = BigInt(account);
    this.open = open;
  }

  names(root: string, device: bigint, below: Below): readonly string[] | undefined {
    try {
      const path = pathOf(root, below);
      // A file, or anything else that is not a directory, has no entries to read: `readdirSync` refuses it.
      if (entry(path).dev !== device || !physical(path)) return undefined;
      return readdirSync(path);
    } catch {
      // None.
    }
  }

  owner(root: string, device: bigint, below: Below): OwnerState {
    try {
      const path = pathOf(root, below);
      const stats = entry(path);
      if (!stats.isFIFO() || stats.dev !== device || stats.uid !== this.account || !physical(dirname(path)))
        return 'unknown';
      // A FIFO opened for writing without blocking: it opens when a process holds it for reading, and fails with
      // ENXIO when none does. Nothing is written; the descriptor is closed at once.
      closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW));
      return 'held';
    } catch (error) {
      return codeOf(error) === 'ENXIO' ? 'released' : 'unknown';
    }
  }

  size(root: string, device: bigint, below: Below): TreeSize | undefined {
    let bytes = 0n;
    let entries = 0;
    /** Counts what is below `directory`; refuses one on another device than `device`, or of another account. */
    const walk = (directory: string, stats: BigIntStats): void => {
      if (stats.dev !== device || stats.uid !== this.account) refuse();
      for (const name of this.enter(directory, stats)) {
        const child = join(directory, name);
        const found = entry(child);
        entries += 1;
        if (found.isDirectory()) walk(child, found);
        else if (found.isFile()) bytes += found.size;
      }
    };
    try {
      const path = pathOf(root, below);
      if (!physical(path)) return undefined;
      walk(path, entry(path));
      return { bytes, entries };
    } catch {
      // Not walked whole: none.
    }
  }

  read(root: string, device: bigint, below: Below): string | undefined {
    try {
      const path = pathOf(root, below);
      if (!physical(dirname(path))) return undefined;
      const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stats = fstatSync(descriptor, { bigint: true });
        if (!stats.isFile() || stats.dev !== device) return undefined;
        return readFileSync(descriptor, 'utf8');
      } finally {
        closeSync(descriptor);
      }
    } catch {
      // Unreadable: none.
    }
  }

  create(root: string, device: bigint, below: Below, text: string): Creation {
    let descriptor: number | undefined;
    try {
      const path = pathOf(root, below);
      const parent = dirname(path);
      if (entry(parent).dev !== device || !physical(parent)) return 'failed';
      descriptor = openSync(
        path,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      );
      writeFileSync(descriptor, text);
      return 'made';
    } catch (error) {
      return codeOf(error) === 'EEXIST' ? 'exists' : 'failed';
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  remove(root: string, identity: DirectoryIdentity, below: Below): boolean {
    try {
      const path = pathOf(root, below);
      if (!sameRoot(root, identity)) return false;
      // Nothing there: nothing to remove.
      if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return true;
      this.removeEntry(path, identity.device);
      return true;
    } catch {
      return false;
    }
  }

  /** The names in a directory of this account, once it is the very one that was judged and is shut to any other account. */
  private enter(path: string, judged: BigIntStats): readonly string[] {
    const descriptor = this.open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const opened = fstatSync(descriptor, { bigint: true });
      if (!isDeepStrictEqual(identityOf(opened), identityOf(judged))) refuse();
      fchmodSync(descriptor, 0o700);
    } finally {
      closeSync(descriptor);
    }
    return readdirSync(path);
  }

  /** Removes what is at `path`, an entry on `device`, the entries of a directory first; refuses what it cannot. */
  private removeEntry(path: string, device: bigint): void {
    const stats = entry(path);
    // The directory holding the entry is reached by its own path just before anything in it is removed.
    if (stats.dev !== device || !physical(dirname(path))) refuse();
    if (!stats.isDirectory()) return unlinkSync(path);
    if (stats.uid === this.account)
      for (const name of this.enter(path, stats)) this.removeEntry(join(path, name), device);
    // A directory of another account goes here when it is empty; the system refuses any other.
    rmdirSync(path);
  }

  rename(root: string, identity: DirectoryIdentity, from: Below, to: Below): boolean {
    try {
      const source = pathOf(root, from);
      const target = pathOf(root, to);
      if (
        !sameRoot(root, identity) ||
        entry(source).dev !== identity.device ||
        lstatSync(target, { throwIfNoEntry: false }) !== undefined ||
        !physical(dirname(source)) ||
        !physical(dirname(target))
      )
        return false;
      renameSync(source, target);
      return true;
    } catch {
      return false;
    }
  }
}
