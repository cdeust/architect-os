import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  IDENTIFIER,
  QuestionSchema,
  SOURCE_TEXT_NAME,
  VerifiedSchema,
  parseRejection,
  type Answer,
  type Question,
  type Rejection,
  type Verified,
} from '../domain/contract.js';
import { CHANGED, NOT_A_PLAIN_FILE, PUBLISHED_NAME, type Store } from '../domain/ports.js';
import { attempt, unreadFor, type SourceText, type Unread } from '../domain/reading.js';

// Layout of docs/design/evidence-desk.md §3. The ledger is the host's and is authoritative; `out` and `in` are Science's
// to tamper with: every access to them is by a descriptor opened without following a link.

/** The flags of `node:fs` constants the store uses; `O_NOFOLLOW` and `O_NONBLOCK` are undefined where the platform has none. */
export interface OpenConstants {
  O_RDONLY: number;
  O_WRONLY: number;
  O_CREAT: number;
  O_EXCL: number;
  O_NOFOLLOW: number | undefined;
  O_NONBLOCK: number | undefined;
}

type Flags = OpenConstants & { O_NOFOLLOW: number; O_NONBLOCK: number };

export type RefusalCode =
  | 'NOFOLLOW_UNSUPPORTED'
  | 'FOLDER_NOT_CREATED'
  | 'FOLDER_NOT_A_REAL_DIRECTORY'
  | 'FOLDER_NOT_OWNED'
  | 'FOLDER_MODE_NOT_0700';
export interface Refusal {
  code: RefusalCode;
  folder: string;
  detail: string;
}
export type Opened = { ok: true; store: FsStore } | { ok: false; refusal: Refusal };

function refuse(code: RefusalCode, folder: string, detail: string): Refusal {
  return { code, folder, detail };
}

/** Creates the folder 0700 when absent (its parent must exist; the refusal carries the `code` of the error), then requires a real directory of `uid`, mode 0700. */
function checkFolder(folder: string, uid: number): Refusal | undefined {
  try {
    mkdirSync(folder, { mode: 0o700 });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code as string;
    // An entry already there is judged below; anything else (ENOENT, ENOTDIR, ...) is a folder that cannot be made.
    if (code !== 'EEXIST') return refuse('FOLDER_NOT_CREATED', folder, code);
  }
  const stat = lstatSync(folder);
  if (!stat.isDirectory() || realpathSync(folder) !== folder) {
    return refuse(
      'FOLDER_NOT_A_REAL_DIRECTORY',
      folder,
      'a real directory is required: an absolute path whose last component is not a link',
    );
  }
  if (stat.uid !== uid) return refuse('FOLDER_NOT_OWNED', folder, `owner is ${stat.uid}, expected ${uid}`);
  if ((stat.mode & 0o777) !== 0o700) {
    return refuse('FOLDER_MODE_NOT_0700', folder, `mode is ${(stat.mode & 0o777).toString(8)}`);
  }
  return undefined;
}

/** The ledger and its three folders, the desk and its two, each checked in turn; the first refusal names its folder. */
export function openFsStore(ledger: string, desk: string, uid: number, constants: OpenConstants): Opened {
  const { O_NOFOLLOW, O_NONBLOCK } = constants;
  if (O_NOFOLLOW === undefined) {
    return {
      ok: false,
      refusal: refuse(
        'NOFOLLOW_UNSUPPORTED',
        desk,
        'this platform has no O_NOFOLLOW: a link cannot be refused',
      ),
    };
  }
  if (O_NONBLOCK === undefined) {
    return {
      ok: false,
      refusal: refuse(
        'NOFOLLOW_UNSUPPORTED',
        desk,
        'this platform has no O_NONBLOCK: a FIFO would block the read',
      ),
    };
  }
  const store = new FsStore(ledger, desk, { ...constants, O_NOFOLLOW, O_NONBLOCK });
  for (const folder of [
    ledger,
    store.asked,
    store.verifiedDir,
    store.ledgerSources,
    desk,
    store.out,
    store.in,
  ]) {
    const refusal = checkFolder(folder, uid);
    if (refusal !== undefined) return { ok: false, refusal };
  }
  return { ok: true, store };
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

/** How many characters `digest` gives. */
const FINGERPRINT_LENGTH = 64;

/**
 * The name the files of an identifier carry: the identifier, or its fingerprint once it is longer than one, because a
 * file system bounds a name (255 bytes on APFS and ext4) and the desk bounds no identifier. No identifier starts with
 * `_`, so that the two never meet.
 */
const nameOf = (id: string): string => (id.length <= FINGERPRINT_LENGTH ? id : `_${digest(id)}`);
const FINGERPRINT_NAME = /^_[0-9a-f]{64}$/;

/** How much is read at a time; every block is read. */
const BLOCK_BYTES = 65_536;

function* decoded(blocks: Iterable<Buffer>): Generator<string> {
  const decoder = new StringDecoder();
  for (const block of blocks) yield decoder.write(block);
  yield decoder.end();
}

/** A text of `in` that failed as it was read: what tells it from a ledger that failed as it was written. */
class Lost extends Error {
  constructor(readonly why: Unread) {
    super(why.unread);
  }
}

function* orLost(blocks: Iterable<Buffer>): Generator<Buffer> {
  try {
    yield* blocks;
  } catch (error) {
    throw new Lost(unreadFor(error));
  }
}

export class FsStore implements Store {
  readonly asked: string;
  readonly verifiedDir: string;
  readonly ledgerSources: string;
  readonly out: string;
  readonly in: string;

  constructor(
    ledger: string,
    desk: string,
    private readonly flags: Flags,
  ) {
    this.asked = join(ledger, 'asked');
    this.verifiedDir = join(ledger, 'verified');
    this.ledgerSources = join(ledger, 'sources');
    this.out = join(desk, 'out');
    this.in = join(desk, 'in');
  }

  saveQuestion(question: Question): void {
    const name = nameOf(question.id);
    this.write(join(this.asked, `${name}.json`), [json(question)]);
    this.write(this.questionFile(question.id), [json(question)]);
  }
  /** Where Science reads a question. */
  questionFile(id: string): string {
    return join(this.out, `${nameOf(id)}.question.json`);
  }
  /** Where Science writes its answer to a question. */
  answerFile(id: string): string {
    return join(this.in, `${nameOf(id)}.answer.json`);
  }
  /** Writes in `in` the answer to a question the ledger asked; false, and nothing written, for any other. */
  saveAnswer(answer: Answer): boolean {
    if (this.question(answer.id) === undefined) return false;
    this.write(this.answerFile(answer.id), [json(answer)]);
    return true;
  }
  question(id: string): Question | undefined {
    return IDENTIFIER.test(id) ? this.questionNamed(nameOf(id)) : undefined;
  }
  askedIds(): string[] {
    return this.idsIn(this.asked, '.json');
  }
  answerIds(): string[] {
    return this.idsIn(this.in, '.answer.json');
  }
  answer(id: string): { readonly raw: string } | Unread {
    if (!IDENTIFIER.test(id)) return { unread: NOT_A_PLAIN_FILE };
    return attempt(() => ({ raw: this.text(this.answerFile(id)) }));
  }
  sourceText(name: string): SourceText | Unread {
    if (!SOURCE_TEXT_NAME.test(name)) return { unread: NOT_A_PLAIN_FILE };
    return attempt(() => {
      const hash = createHash('sha256');
      for (const block of this.blocks(join(this.in, name))) hash.update(block);
      const sha256 = hash.digest('hex');
      return { sha256, chunks: () => decoded(this.unchanged(name, sha256)) };
    });
  }
  rejection(id: string): Rejection | undefined {
    if (!IDENTIFIER.test(id)) return undefined;
    const text = attempt(() => ({ raw: this.text(join(this.out, `${nameOf(id)}.rejected.json`)) }));
    return 'raw' in text ? parseRejection(text.raw) : undefined;
  }
  saveRejection(rejection: Rejection): void {
    this.write(join(this.out, `${nameOf(rejection.id)}.rejected.json`), [json(rejection)]);
  }
  saveVerified(record: Verified, texts: ReadonlyMap<string, string>): Unread | undefined {
    try {
      for (const [sha256, name] of texts)
        this.write(join(this.ledgerSources, `${sha256}.txt`), orLost(this.unchanged(name, sha256)));
    } catch (error) {
      if (error instanceof Lost) return error.why;
      throw error;
    }
    const name = nameOf(record.id);
    this.write(join(this.verifiedDir, `${name}.json`), [json(record)]);
    // The record is written before the rejection goes: if `out/<name>.rejected.json` is a directory, `unlinkSync` throws
    // (EISDIR, EPERM on some platforms) and the error propagates, with the verified record already in the ledger. The
    // next run sees the identifier as verified and does not come back to it; the entry in `out` is left for the owner.
    try {
      unlinkSync(join(this.out, `${name}.rejected.json`));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return undefined;
  }
  verified(id: string): Verified | undefined {
    if (!IDENTIFIER.test(id)) return undefined;
    const raw = this.keptText(join(this.verifiedDir, `${nameOf(id)}.json`));
    return raw === undefined ? undefined : VerifiedSchema.parse(JSON.parse(raw));
  }
  verifiedIds(): string[] {
    return this.idsIn(this.verifiedDir, '.json');
  }
  publish(name: string, content: string): void {
    if (!PUBLISHED_NAME.test(name)) throw new Error(`not a name of a published file: ${name}`);
    this.write(join(this.out, name), [content]);
  }

  private questionNamed(name: string): Question | undefined {
    const raw = this.keptText(join(this.asked, `${name}.json`));
    return raw === undefined ? undefined : QuestionSchema.parse(JSON.parse(raw));
  }

  /**
   * The identifiers the files `<name><suffix>` of a folder are named after, sorted: by `nameOf` alone, the name they are
   * read under. A fingerprint is one of a question of the ledger, or of nothing. Any other file is not of the desk (a
   * copy by macOS leaves `._a.json` beside `a.json`): it is neither read nor listed.
   */
  private idsIn(folder: string, suffix: string): string[] {
    return readdirSync(folder)
      .filter((file) => file.endsWith(suffix))
      .map((file) => file.slice(0, -suffix.length))
      .flatMap((name) => {
        if (IDENTIFIER.test(name)) return nameOf(name) === name ? [name] : [];
        return FINGERPRINT_NAME.test(name) ? (this.questionNamed(name)?.id ?? []) : [];
      })
      .sort();
  }

  /**
   * The text of a file of the ledger, or undefined when it holds none of that name. The ledger is the host's: a file of
   * it that is there and cannot be read is a failure of the host, never the absence of what it keeps.
   */
  private keptText(file: string): string | undefined {
    try {
      return this.text(file);
    } catch (error) {
      const cause = (error as Error).cause as NodeJS.ErrnoException | undefined;
      if (cause?.code === 'ENOENT') return undefined;
      throw cause ?? error;
    }
  }

  /** The whole text of a file; one that no string can hold fails as its chunks are put together. */
  private text(file: string): string {
    let text = '';
    for (const chunk of decoded(this.blocks(file))) text += chunk;
    return text;
  }

  /**
   * The blocks of a file, to its end. It is opened without following a link and without blocking (a FIFO opens at once),
   * then judged on the descriptor itself: never a check by path followed by a read.
   */
  private *blocks(file: string): Generator<Buffer> {
    let descriptor: number;
    try {
      descriptor = openSync(file, this.flags.O_RDONLY | this.flags.O_NOFOLLOW | this.flags.O_NONBLOCK);
    } catch (cause) {
      throw new Error(NOT_A_PLAIN_FILE, { cause });
    }
    try {
      const stat = fstatSync(descriptor);
      if (!stat.isFile() || stat.nlink !== 1) throw new Error(NOT_A_PLAIN_FILE);
      const block = Buffer.alloc(BLOCK_BYTES);
      for (let size = readSync(descriptor, block); size > 0; size = readSync(descriptor, block))
        yield block.subarray(0, size);
    } finally {
      closeSync(descriptor);
    }
  }

  /** The blocks of a text of `in`, which fail at their end when they are not those `sha256` names. */
  private *unchanged(name: string, sha256: string): Generator<Buffer> {
    const hash = createHash('sha256');
    for (const block of this.blocks(join(this.in, name))) {
      hash.update(block);
      yield block;
    }
    if (hash.digest('hex') !== sha256) throw new Error(CHANGED);
  }

  /**
   * A temporary file created in exclusivity, then a rename: it replaces a link at the destination, it does not follow it.
   * A write that fails leaves no temporary file.
   */
  private write(file: string, parts: Iterable<string | Buffer>): void {
    const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    const { O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW } = this.flags;
    const descriptor = openSync(temporary, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
    try {
      for (const part of parts) writeFileSync(descriptor, part);
      renameSync(temporary, file);
    } catch (error) {
      unlinkSync(temporary);
      throw error;
    } finally {
      closeSync(descriptor);
    }
  }
}
