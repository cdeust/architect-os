// The RootJanitor of the host: Node built-ins only (the admission runs before any install). Declarations read:
// node_modules/@types/node/fs.d.ts (lstatSync with `bigint` and `throwIfNoEntry`, readdirSync, realpathSync.native,
// openSync with constants.O_WRONLY, O_NONBLOCK, O_NOFOLLOW, O_CREAT, O_EXCL, fstatSync, readSync, writeSync, closeSync,
// unlinkSync, rmdirSync, renameSync; an error's `code`, such as ENXIO, EEXIST, ENOENT) and process.d.ts (getuid).
//
// A link is never followed: every entry is judged by `lstat`, a link is removed as itself, and the directory holding
// an entry is checked to be reached by its own path (`realpath`) just before the entry is removed or created. Node
// offers no `unlinkat`: a process that still writes in the tree could race that check; the admission retires only a
// run whose owner has released it, and a link it finds is removed, never entered.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeSync,
  type BigIntStats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { Creation, OwnerState, RootJanitor, TreeSize } from '#runtime/domain/janitor.js';
import type { DirectoryIdentity } from '#runtime/domain/ports.js';
import { isComponent, type Below } from '#runtime/domain/root.js';

const codeOf = (error: unknown): unknown => (error as { code?: unknown }).code;

/** The path of components below the root, or none when one of them is not a plain component. */
function pathOf(root: string, below: Below): string | undefined {
  return below.length > 0 && below.every(isComponent) ? join(root, ...below) : undefined;
}

const entry = (path: string): BigIntStats | undefined =>
  lstatSync(path, { bigint: true, throwIfNoEntry: false });

/** Whether a directory is reached by its own path, with no link on the way. */
function physical(directory: string): boolean {
  try {
    return realpathSync.native(directory) === directory;
  } catch {
    return false;
  }
}

/** Whether the root still has the identity the admission found. */
function sameRoot(root: string, identity: DirectoryIdentity): boolean {
  const top = entry(root);
  return top?.isDirectory() === true && top.dev === identity.device && top.ino === identity.inode;
}

export class NodeRootJanitor implements RootJanitor {
  private readonly account: bigint;

  /** `account`: the user an owner FIFO must belong to; this process's by default, another one in a scenario. */
  constructor(account: number = process.getuid!()) {
    this.account = BigInt(account);
  }

  names(root: string, device: bigint, below: Below): readonly string[] | undefined {
    const path = pathOf(root, below);
    if (path === undefined) return undefined;
    try {
      const stats = entry(path);
      if (stats?.isDirectory() !== true || stats.dev !== device || !physical(path)) return undefined;
      return readdirSync(path).sort();
    } catch {
      return undefined;
    }
  }

  owner(root: string, device: bigint, below: Below): OwnerState {
    const path = pathOf(root, below);
    if (path === undefined) return 'unknown';
    try {
      const stats = entry(path);
      if (
        stats?.isFIFO() !== true ||
        stats.dev !== device ||
        stats.uid !== this.account ||
        !physical(dirname(path))
      )
        return 'unknown';
      // A FIFO opened for writing without blocking: it opens when a process holds it for reading, and fails with
      // ENXIO when none does. Nothing is written; the descriptor is closed at once.
      const descriptor = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
      closeSync(descriptor);
      return 'held';
    } catch (error) {
      return codeOf(error) === 'ENXIO' ? 'released' : 'unknown';
    }
  }

  size(root: string, device: bigint, below: Below): TreeSize | undefined {
    const path = pathOf(root, below);
    if (path === undefined) return undefined;
    let bytes = 0n;
    let entries = 0;
    const walk = (directory: string): boolean => {
      for (const name of readdirSync(directory)) {
        const child = join(directory, name);
        const stats = entry(child);
        if (stats === undefined) continue;
        entries += 1;
        if (stats.isDirectory()) {
          if (stats.dev !== device || !walk(child)) return false;
        } else if (stats.isFile()) bytes += stats.size;
      }
      return true;
    };
    try {
      const top = entry(path);
      if (top?.isDirectory() !== true || top.dev !== device || !physical(path)) return undefined;
      return walk(path) ? { bytes, entries } : undefined;
    } catch {
      return undefined;
    }
  }

  read(root: string, device: bigint, below: Below, maxBytes: number): string | undefined {
    const path = pathOf(root, below);
    if (path === undefined || !physical(dirname(path))) return undefined;
    let descriptor: number;
    try {
      descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
      return undefined;
    }
    try {
      const stats = fstatSync(descriptor, { bigint: true });
      if (!stats.isFile() || stats.dev !== device || stats.size > BigInt(maxBytes)) return undefined;
      // One byte more than allowed: a file that grew after its stat reads as too long.
      const buffer = Buffer.alloc(maxBytes + 1);
      let length = 0;
      for (;;) {
        const read = readSync(descriptor, buffer, length, buffer.length - length, null);
        if (read === 0) break;
        length += read;
      }
      return length > maxBytes ? undefined : buffer.subarray(0, length).toString('utf8');
    } catch {
      return undefined;
    } finally {
      closeSync(descriptor);
    }
  }

  create(root: string, device: bigint, below: Below, text: string): Creation {
    const path = pathOf(root, below);
    if (path === undefined) return 'failed';
    const parent = entry(dirname(path));
    if (parent?.isDirectory() !== true || parent.dev !== device || !physical(dirname(path))) return 'failed';
    let descriptor: number;
    try {
      descriptor = openSync(
        path,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      );
    } catch (error) {
      return codeOf(error) === 'EEXIST' ? 'exists' : 'failed';
    }
    try {
      const bytes = Buffer.from(text, 'utf8');
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
      return 'made';
    } catch {
      try {
        unlinkSync(path);
      } catch {
        // Already gone.
      }
      return 'failed';
    } finally {
      closeSync(descriptor);
    }
  }

  remove(root: string, identity: DirectoryIdentity, below: Below, last: readonly string[]): boolean {
    const path = pathOf(root, below);
    if (path === undefined || !last.every(isComponent) || !sameRoot(root, identity)) return false;
    try {
      return this.removeEntry(path, identity.device, last);
    } catch {
      return false;
    }
  }

  /** Removes what is at `path`, `last` of its direct children after the others; true when nothing is left there. */
  private removeEntry(path: string, device: bigint, last: readonly string[]): boolean {
    const stats = entry(path);
    // Nothing there: nothing to remove.
    if (stats === undefined) return true;
    // The directory holding the entry is reached by its own path just before anything in it is removed.
    if (!physical(dirname(path))) return false;
    if (!stats.isDirectory()) {
      tolerateAbsent(() => unlinkSync(path));
      return true;
    }
    if (stats.dev !== device) return false;
    const firsts = readdirSync(path).filter((name) => !last.includes(name));
    for (const name of firsts) if (!this.removeEntry(join(path, name), device, [])) return false;
    for (const name of last) if (!this.removeEntry(join(path, name), device, [])) return false;
    if (!physical(dirname(path))) return false;
    tolerateAbsent(() => rmdirSync(path));
    return true;
  }

  rename(root: string, identity: DirectoryIdentity, from: Below, to: Below): boolean {
    const source = pathOf(root, from);
    const target = pathOf(root, to);
    if (source === undefined || target === undefined || !sameRoot(root, identity)) return false;
    try {
      const moved = entry(source);
      if (
        moved === undefined ||
        moved.dev !== identity.device ||
        entry(target) !== undefined ||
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

/** Runs a removal; an entry already gone (another admission retired it at the same instant) is not a failure. */
function tolerateAbsent(remove: () => void): void {
  try {
    remove();
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
}
