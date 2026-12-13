import { realpathSync } from 'node:fs';
import { userInfo } from 'node:os';

/**
 * The home of the account the broker runs under, as the account database gives it (`userInfo`, the passwd entry), its
 * real place as the system resolves it (`realpathSync.native`: links followed, the case of the disk, the resolution
 * `accountHome` of `packages/sandbox` uses, so that both name one home by one string): never `HOME`, which a caller can
 * set. `${home}` of `broker.json` resolves to it, so that the key file the broker
 * reads does not move with the environment of whoever starts it (journal, §197). The broker cannot import
 * `packages/sandbox`, whose `accountHome` is the same reading: it has its own.
 */
export function accountHome(): string {
  return realpathSync.native(userInfo().homedir);
}
