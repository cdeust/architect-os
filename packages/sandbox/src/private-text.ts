import { STEP_ARTIFACT_MAX_BYTES } from '@architect-os/contracts';
import { closeSync, constants, fstatSync, openSync, readSync, type Stats } from 'node:fs';

/**
 * The one reader of a file the host names by its path: every consumer reads through it, none opens such a file itself.
 * The path is opened once, without following a final link (`O_NOFOLLOW`) and without waiting (`O_NONBLOCK`: a FIFO
 * does not block the open, and is then refused as no regular file). The file must be a regular file that `accepts`
 * admits, announced at `maxBytes` at most; it is read into a buffer of the announced size plus one byte, so a file that
 * grew since is refused without a byte read past that buffer, and one that shrank is refused too. Throws
 * `Error(refusal)`; an error of the open or of a read propagates as it is.
 */
export function readBoundedFile(
  path: string,
  maxBytes: number,
  refusal: string,
  accepts: (stat: Stats) => boolean,
): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !accepts(stat) || stat.size > maxBytes) throw new Error(refusal);
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    for (;;) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (count === 0) break;
      offset += count;
      // A full buffer holds one byte more than announced: refused at once, never with a read of no byte.
      if (offset === buffer.length) throw new Error(refusal);
    }
    if (offset !== stat.size) throw new Error(refusal);
    return buffer.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

/** A file of the account `uid` that no other account may read or write: what a private file of the host is. */
export const ownedPrivately = (uid: number) => (stat: Stats) => stat.uid === uid && (stat.mode & 0o077) === 0;

/** A private file of the host with a single link, of the size of an artifact at most, as strict UTF-8. */
export function readPrivateText(path: string, uid: number, refusal: string, preserveBom = false): string {
  const owned = ownedPrivately(uid);
  const bytes = readBoundedFile(
    path,
    STEP_ARTIFACT_MAX_BYTES,
    refusal,
    (stat) => stat.nlink === 1 && owned(stat),
  );
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBom }).decode(bytes);
}
