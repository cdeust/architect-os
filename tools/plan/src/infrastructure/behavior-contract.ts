import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

import { BEHAVIOR_CONTRACT_MAX_BYTES } from '@architect-os/contracts';

export function readBehaviorContract(path: string): Uint8Array {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > BEHAVIOR_CONTRACT_MAX_BYTES) throw new Error('size');
    const bytes = Buffer.allocUnsafe(BEHAVIOR_CONTRACT_MAX_BYTES + 1);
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
