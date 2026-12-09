import { spawnSync } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';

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

/**
 * Whether the listing of `ls -lde` (or `ls -ld`) of some directories shows an access list that lets another
 * account in. It is read from the listing, never from the name of the system. Where `ls` prints the entries (macOS
 * `-e`), each on a line of its own, one that allows something is what exposes the directory: the deny-only entry
 * of a home directory does not.
 */
export function exposesAccessList(listing: string): boolean {
  return listing.split('\n').some((line) => /^\s*\d+: .* allow /.test(line));
}

/** Whether a listing that prints no entry still marks a directory with `+`: an access list `ls` does not show. */
export function showsUnreadAccessList(listing: string): boolean {
  const lines = listing.split('\n');
  return (
    !lines.some((line) => /^\s*\d+: .* (?:allow|deny) /.test(line)) &&
    lines.some((line) => /^\S+\+\s/.test(line))
  );
}

/**
 * Whether the POSIX access lists printed by `getfacl -n -p` (one block per directory, `# file:` first, the
 * directory the output is created in the first block) let an account other than `account` in: a named entry whose
 * effective permission writes, anywhere; any named entry on the first directory, which it lets list and enter; and
 * any default entry on the first directory, which the files created in it would inherit.
 */
export function exposesPosixAccessList(text: string, account: number): boolean {
  const blocks = text.split(/^# file: .*$/m).slice(1);
  return blocks.some((block, index) =>
    block.split('\n').some((line) => {
      const entry = /^(default:)?(?:user|group):(\d*):([rwx-]{3})(?:\s+#effective:([rwx-]{3}))?\s*$/.exec(
        line,
      );
      if (entry === null) return /^default:/.test(line) && index === 0;
      if (entry[1] !== undefined) return index === 0;
      if (entry[2] === '' || (/^user:/.test(line) && entry[2] === String(account))) return false;
      const effective = entry[4] ?? entry[3]!;
      return effective.includes('w') || (index === 0 && effective !== '---');
    }),
  );
}

/**
 * The mode bits do not tell who else an access list lets in. `ls -e` shows the entries where it exists; where it is
 * not an option the same listing without it is read, and where that only marks a `+`, `getfacl` reads the entries.
 * A probe that cannot be run, or that fails, refuses (`probe` is `ls`, `acl` is `getfacl`).
 */
export function requireNoAccessList(
  directories: readonly string[],
  probe = '/bin/ls',
  acl = 'getfacl',
  account: number = process.getuid!(),
): void {
  const run = (program: string, args: readonly string[]) =>
    spawnSync(program, [...args, '--', ...directories], { encoding: 'utf8', env: { LC_ALL: 'C' } });
  let listed = run(probe, ['-lde']);
  if (listed.status !== 0) listed = run(probe, ['-ld']);
  if (listed.status !== 0) throw new Error('the access lists of a private output could not be read');
  if (exposesAccessList(listed.stdout))
    throw new Error(
      `an access list lets another account into a private output:\n${listed.stdout.trim().slice(0, 600)}`,
    );
  if (!showsUnreadAccessList(listed.stdout)) return;
  const read = run(acl, ['-n', '-p']);
  if (read.status !== 0) throw new Error('the access lists of a private output could not be read');
  if (exposesPosixAccessList(read.stdout, account))
    throw new Error(
      `an access list lets another account into a private output:\n${read.stdout.trim().slice(0, 900)}`,
    );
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

/** An append-only host journal. Check the opened object before writing even when the path was previously valid. */
export class StateJournal {
  readonly path: string;
  private readonly parents: string[];
  private readonly root: string;
  private opened: { device: bigint; inode: bigint } | undefined;
  constructor(root: string | undefined, template: string) {
    if (!root || !isAbsolute(root)) throw new Error('the runtime root for the log is not an absolute path');
    if (!isStateLogTemplate(template)) throw new Error('invalid runtime state log path');
    this.root = root;
    const parts = template.slice(statePrefix.length).split('/');
    this.path = join(root, 'state', ...parts);
    this.parents = parts.slice(0, -1);
  }
  append(text: string): void {
    const dir = privateStateDirectory(this.root, this.parents);
    const parent = lstatSync(dir, { bigint: true });
    const descriptor = openSync(
      this.path,
      constants.O_WRONLY |
        constants.O_APPEND |
        (this.opened ? 0 : constants.O_CREAT) |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK,
      0o600,
    );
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
      writeFileSync(descriptor, text);
      this.opened = { device: stat.dev, inode: stat.ino };
    } finally {
      closeSync(descriptor);
    }
  }
}
