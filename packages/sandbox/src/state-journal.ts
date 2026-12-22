import { spawnSync } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import { withInput } from '@architect-os/sandbox/child-input';

const statePrefix = '${state}/';

function component(part: string): boolean {
  return (
    part.length > 0 &&
    part !== '.' &&
    !part.includes('..') &&
    !part.includes('/') &&
    !part.includes('\\') &&
    !part.includes('\0')
  );
}

/** Only a relative sequence of components below the shared, host-owned state directory. */
export function isStateLogTemplate(template: string): boolean {
  return template.startsWith(statePrefix) && template.split('/').every(component);
}

/** An entry of `ls -e`: its index, then who it concerns, then whether it allows or denies. */
const PRINTED_ENTRY = /^\s*\d+: .* (allow|deny) /;

function printedEntries(listing: string): string[] {
  return listing.split('\n').flatMap((line) => PRINTED_ENTRY.exec(line)?.[1] ?? []);
}

/**
 * Whether the listing of `ls -lde` (or `ls -ld`) of some directories shows an access list that lets another
 * account in. It is read from the listing, never from the name of the system. Where `ls` prints the entries (macOS
 * `-e`), each on a line of its own, one that allows something is what exposes the directory: the deny-only entry
 * of a home directory does not.
 */
export function exposesAccessList(listing: string): boolean {
  return printedEntries(listing).includes('allow');
}

/** Whether a listing that prints no entry still marks a directory with `+`: an access list `ls` does not show. */
export function showsUnreadAccessList(listing: string): boolean {
  return printedEntries(listing).length === 0 && /^\S+\+\s/m.test(listing);
}

const EFFECTIVE = '#effective:';
const INHERITED = 'default:';
const ENTRY_KINDS = ['user', 'group', 'mask', 'other'];

/**
 * Whether the POSIX access lists printed by `getfacl -n -p` (one block per directory, `# file:` first, the
 * directory the output is created in the first block) let an account other than `account` in: a named entry whose
 * effective permission writes, anywhere; any named entry on the first directory, which it lets list and enter; and
 * any default entry on the first directory, which the files created in it would inherit. A default entry of a
 * directory above says what its children get, never what it lets in. The reading is closed: a line of a kind it does
 * not know is one it cannot vouch for, and opens the directory.
 */
export function exposesPosixAccessList(text: string, account: number): boolean {
  let block = -1;
  for (const line of text.split('\n')) {
    if (line.startsWith('#')) {
      if (line.startsWith('# file: ')) block += 1;
      continue;
    }
    if (line.trim() === '') continue;
    const [entry, masked] = line.split(EFFECTIVE) as [string, string?];
    if (entry.startsWith(INHERITED)) {
      if (block === 0) return true;
      continue;
    }
    const [kind, qualifier, permissions] = entry.split(':');
    if (!ENTRY_KINDS.includes(kind!)) return true;
    if (!qualifier) continue;
    if (kind === 'user' && qualifier === String(account)) continue;
    const effective = (masked ?? permissions!).trim();
    if (effective.includes('w') || (block === 0 && effective !== '---')) return true;
  }
  return false;
}

/** The tools that read an access list, by their fixed places: nothing here is looked up in a `PATH`. */
export const ACCESS_LIST_TOOLS = { ls: '/bin/ls', getfacl: '/usr/bin/getfacl' } as const;

/**
 * The mode bits do not tell who else an access list lets in. `ls -e` shows the entries where it exists; where it is
 * not an option the same listing without it is read, and where that only marks a `+`, `getfacl` reads the entries.
 * A tool that cannot be run, or that fails, refuses.
 */
export function requireNoAccessList(
  directories: readonly string[],
  tools: { readonly ls: string; readonly getfacl: string } = ACCESS_LIST_TOOLS,
  account: number = process.getuid!(),
): void {
  const run = (program: string, args: readonly string[]) =>
    spawnSync(program, [...args, '--', ...directories], { encoding: 'utf8', env: { LC_ALL: 'C' } });
  let listed = run(tools.ls, ['-lde']);
  if (listed.status !== 0) listed = run(tools.ls, ['-ld']);
  if (listed.status !== 0) throw new Error('the access lists of a private output could not be read');
  const open = (printed: string) =>
    new Error(`an access list lets another account into a private output:\n${printed}`);
  if (exposesAccessList(listed.stdout)) throw open(listed.stdout);
  if (!showsUnreadAccessList(listed.stdout)) return;
  const read = run(tools.getfacl, ['-n', '-p']);
  if (read.status !== 0) throw new Error('the access lists of a private output could not be read');
  if (exposesPosixAccessList(read.stdout, account)) throw open(read.stdout);
}

export function checkPrivateDirectory(path: string, device: bigint): void {
  const stat = lstatSync(path, { bigint: true });
  if (
    !stat.isDirectory() ||
    stat.dev !== device ||
    stat.uid !== BigInt(process.getuid!()) ||
    (stat.mode & 0o7777n) !== 0o700n ||
    realpathSync(path) !== path
  )
    throw new Error('unsafe private state directory: ' + path);
}

/** Admission creates state; subsequent host operations may create only its private descendants. */
export function privateStateDirectory(root: string, components: readonly string[]): string {
  if (root === '/' || !isAbsolute(root) || realpathSync(root) !== root || !components.every(component))
    throw new Error('unsafe runtime state path');
  const device = lstatSync(root, { bigint: true }).dev;
  let dir = join(root, 'state');
  checkPrivateDirectory(dir, device);
  for (const part of components) {
    dir = join(dir, part);
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    checkPrivateDirectory(dir, device);
  }
  return dir;
}

/**
 * An append-only host journal. Check the opened object before writing, and before reading, even when the path was
 * previously valid. What is appended is synchronized to the disk before the file is closed: a record that says what
 * the host is about to do is of no use if a crash can lose it after the act (docs/design/journal/214.md).
 */
export class StateJournal {
  readonly path: string;
  private readonly parents: string[];
  private readonly root: string;
  private opened: { device: bigint; inode: bigint } | undefined;
  private readonly sync: (descriptor: number) => void;
  private readonly python: string;
  /**
   * `sync` is fsync(2) on the descriptor of the journal, for `append`; a scenario gives its own to see it called.
   * `python` runs journal-lock.py, for `read` and `appendLine`; a scenario gives one that cannot run.
   */
  constructor(
    root: string | undefined,
    template: string,
    sync: (descriptor: number) => void = fsyncSync,
    python = '/usr/bin/python3',
  ) {
    this.sync = sync;
    this.python = python;
    if (!root || !isAbsolute(root)) throw new Error('the runtime root for the log is not an absolute path');
    if (!isStateLogTemplate(template)) throw new Error('invalid runtime state log path');
    this.root = root;
    const parts = template.slice(statePrefix.length).split('/');
    this.path = join(root, 'state', ...parts);
    this.parents = parts.slice(0, -1);
  }
  append(text: string): void {
    this.withChecked(
      constants.O_WRONLY | constants.O_APPEND | (this.opened ? 0 : constants.O_CREAT),
      (descriptor) => {
        writeFileSync(descriptor, text);
        this.sync(descriptor);
      },
    );
  }
  /**
   * The bytes of the journal, read through the same checks as a write and under a shared lock, so that no repair is
   * halfway through; empty when nothing was ever appended.
   */
  read(): Buffer {
    try {
      return this.withChecked(constants.O_RDONLY, (descriptor) =>
        this.underLock(
          'read',
          descriptor,
          // Stryker disable next-line StringLiteral: équivalent: le mode read de journal-lock.py ne lit pas son entrée standard
          '',
        ),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return Buffer.alloc(0);
      throw error;
    }
  }
  /**
   * Appends `line` and its line break to a journal that several hosts' processes write (docs/design/journal/214.md).
   * Under one exclusive lock held from the read to the flush: the bytes after the last line break, left by a write that
   * did not complete, are cut, then the line is appended and flushed to the disk. Without that lock, a writer that read
   * the journal before another appended would cut back to what it read, and erase a line already flushed.
   */
  appendLine(line: string): void {
    if (line.includes('\n')) throw new Error('a line of the runtime state log holds no line break');
    this.withChecked(
      constants.O_RDWR | constants.O_APPEND | (this.opened ? 0 : constants.O_CREAT),
      (descriptor) => void this.underLock('append', descriptor, `${line}\n`),
    );
  }
  /** Runs journal-lock.py `mode` on the checked descriptor, given as its fd 3; its standard output. */
  private underLock(mode: 'read' | 'append', descriptor: number, input: string): Buffer {
    const helper = join(dirname(findPackageJSON(import.meta.url) as string), 'journal-lock.py');
    const run = withInput(input, (stdin) =>
      spawnSync(this.python, ['-I', helper, mode], {
        stdio: [stdin, 'pipe', 'pipe', descriptor],
        env: {},
        maxBuffer: Number.MAX_SAFE_INTEGER,
      }),
    );
    if (run.status !== 0)
      throw new Error('runtime state log not ' + (mode === 'read' ? 'read' : 'written') + ' under its lock');
    return run.stdout;
  }
  /** Opens the journal with `access`, checks the opened object and its parent, and gives the descriptor to `use`. */
  private withChecked<Result>(access: number, use: (descriptor: number) => Result): Result {
    const dir = privateStateDirectory(this.root, this.parents);
    const parent = lstatSync(dir, { bigint: true });
    const descriptor = openSync(this.path, access | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      const stat = fstatSync(descriptor, { bigint: true });
      if (
        !stat.isFile() ||
        stat.nlink !== 1n ||
        stat.uid !== parent.uid ||
        stat.dev !== parent.dev ||
        (stat.mode & 0o7777n) !== 0o600n
      )
        throw new Error('unsafe private state log: ' + this.path);
      // Revalidate the parent and final name after open. All bytes go through this checked descriptor.
      const current = lstatSync(this.path, { bigint: true });
      const now = lstatSync(dir, { bigint: true });
      if (
        current.dev !== stat.dev ||
        current.ino !== stat.ino ||
        now.dev !== parent.dev ||
        now.ino !== parent.ino ||
        realpathSync(dir) !== dir
      )
        throw new Error('runtime state log changed while opening');
      if (this.opened && (this.opened.device !== stat.dev || this.opened.inode !== stat.ino))
        throw new Error('runtime state log was replaced');
      const result = use(descriptor);
      this.opened = { device: stat.dev, inode: stat.ino };
      return result;
    } finally {
      closeSync(descriptor);
    }
  }
}
