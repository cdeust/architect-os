import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

const LIMIT = 64 * 1024;

export function readBehaviorContract(path: string): Uint8Array {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > LIMIT) throw new Error('size');
    const bytes = Buffer.allocUnsafe(LIMIT + 1);
    let used = 0;
    while (used < bytes.length) {
      const read = readSync(fd, bytes, used, bytes.length - used, null);
      if (read === 0) return bytes.subarray(0, used);
      used += read;
    }
    throw new Error('size');
  } finally {
    closeSync(fd);
  }
}
