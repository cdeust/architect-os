// The port through which the admission retires what the runtime itself made and recorded under a root (docs/design/
// orchestration-fable-5-2.md §14, « Au démarrage, l'hôte retire les exécutions dont le processus propriétaire n'existe
// plus », and the retention of `state` and `cache`). Two adapters: NodeRootJanitor (the host) and MemoryRootJanitor (the
// scenarios). Every path is given as components below the root, never as a text to join; nothing is followed through a
// link, nothing is entered on another device than the root's, and nothing is removed outside the path asked for.
import type { DirectoryIdentity } from '#runtime/domain/ports.js';
import type { Below } from '#runtime/domain/root.js';

/**
 * Whether the owner of a run still holds it. The owner is a FIFO, `run/<id>/owner`, that the shell entry `aos` makes and
 * holds open (descriptor 9) before it replaces itself with the command: the kernel keeps it held while the command, or
 * any process that inherited the descriptor, lives, and releases it when the last of them ends, whatever pid is reused
 * since. `held`: a process holds it. `released`: it is the FIFO of this run and nobody holds it: the run is abandoned.
 * `unknown`: no FIFO there, a link, another kind of file, another device, another account, or an error: no provenance,
 * the run is kept.
 */
export type OwnerState = 'held' | 'released' | 'unknown';

/** What a tree holds, counted without following a link: the bytes of its regular files, and its entries. */
export interface TreeSize {
  readonly bytes: bigint;
  readonly entries: number;
}

/** An exclusive creation: made, already there (an earlier pass made it), or failed. */
export type Creation = 'made' | 'exists' | 'failed';

export interface RootJanitor {
  /** The names of the entries of a directory below the root, in no given order; none when it is absent or not a directory. */
  names(root: string, device: bigint, below: Below): readonly string[] | undefined;
  /** Whether the owner FIFO at `below` is held. */
  owner(root: string, device: bigint, below: Below): OwnerState;
  /**
   * The size of the tree at `below`, a directory on `device`; none when it cannot be walked whole, which a directory of
   * another account in it prevents. Only for a tree whose owner has let go: every directory of this account is shut to
   * any other account before it is listed, and stays so.
   */
  size(root: string, device: bigint, below: Below): TreeSize | undefined;
  /** The whole text of a regular file at `below`; none otherwise. */
  read(root: string, device: bigint, below: Below): string | undefined;
  /**
   * A new regular file at `below`, made exclusively with this text, private to the account: `made` once all of it is
   * written. A write that fails midway leaves what it wrote: the caller judges what it reads back.
   */
  create(root: string, device: bigint, below: Below, text: string): Creation;
  /**
   * Removes the tree at `below`, when the root still has `identity`: every entry below it, a link as itself, then
   * `below` itself. A directory of this account is shut to any other before it is listed, and goes whatever its mode, as
   * long as the account can read it: the seals of a session end with it. One of another account is never listed: it goes
   * when it is empty. Any other one, a directory on another device, or anything else that cannot be removed, stops the
   * removal and leaves the rest. True when nothing is left at `below`.
   */
  remove(root: string, identity: DirectoryIdentity, below: Below): boolean;
  /** Renames `from` to `to`, both below the root, on its device, when nothing is at `to`. */
  rename(root: string, identity: DirectoryIdentity, from: Below, to: Below): boolean;
}
