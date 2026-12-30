import { closeSync, constants, existsSync, lstatSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

/** SQLITE_BUSY: another process holds the transaction. */
const taken = (error: unknown) => (error as { errcode?: number }).errcode === 5;

/** Whether a process of this host holds the lock file `path` now. It takes nothing another reader would find taken. */
export function isHeld(path: string): boolean {
  if (!existsSync(path)) return false;
  using db = new DatabaseSync(path);
  try {
    db.exec('SELECT 1 FROM sqlite_schema');
    return false;
  } catch (e) {
    return taken(e);
  }
}

/**
 * Runs `operation` alone among the processes of this host that name the lock file `path`. The lock is an exclusive
 * SQLite transaction: the OS releases it when its holder ends, however it ends, so a waiter needs no deadline.
 * `waiting` is called each time the lock is found taken. Throws `Error(refusal)` when the file is not a private file of
 * this account with a single link.
 */
export async function exclusive<T>(
  path: string,
  refusal: string,
  operation: () => T | Promise<T>,
  signal?: AbortSignal,
  waiting?: () => void,
): Promise<T> {
  try {
    closeSync(openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  const st = lstatSync(path);
  if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid!() || (st.mode & 0o777) !== 0o600)
    throw Error(refusal);
  const db = new DatabaseSync(path);
  try {
    for (;;) {
      signal?.throwIfAborted();
      try {
        db.exec('BEGIN EXCLUSIVE');
        break;
      } catch (e) {
        if (!taken(e)) throw e;
        waiting?.();
        // sqliteDefaultBusyCallback's steady-state retry interval (SQLite src/main.c).
        await delay(100, undefined, { signal });
      }
    }
    return await operation();
  } finally {
    db.close();
  }
}
