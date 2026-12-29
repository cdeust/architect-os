// Reading what Science wrote, block after block. A read that fails is a value: it is the reason to refuse the one answer
// that needed it, and the others go on.

/** Why a read gave nothing. */
export interface Unread {
  readonly unread: string;
}

/** A text of `in`: the SHA-256 of its bytes, and those bytes decoded, as many times as they are asked for. */
export interface SourceText {
  readonly sha256: string;
  /** Fails when the text can no longer be read, or is no longer the one `sha256` names. */
  chunks(): Iterable<string>;
}

/** The code of the error of a read (its message when it has none). */
export function unreadFor(error: unknown): Unread {
  const { code, message } = error as NodeJS.ErrnoException;
  return { unread: code ?? message };
}

/** What `read` gives, or why it gave nothing. */
export function attempt<T>(read: () => T): T | Unread {
  try {
    return read();
  } catch (error) {
    return unreadFor(error);
  }
}
