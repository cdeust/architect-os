// A rootless daemon maps the container's non-root UID to a subordinate host UID. Never chmod the real worktree.
// The model writes a private copy; the host independently validates a bounded delta before applying it.
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { z } from 'zod';
import { readBoundedFile } from './private-text.js';

export const reservedDockerPaths = ['.git', '.claude', '.codex', 'steps', 'reflection'] as const;
const MAX_FILE = 16 * 1024 * 1024;
const MAX_TREE = 512 * 1024 * 1024;
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const pathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (path) =>
      !/[\0\r\n\\]/.test(path) &&
      path
        .split('/')
        .every(
          (piece) =>
            piece !== '' && piece !== '.' && piece !== '..' && piece.toLowerCase() !== 'node_modules',
        ) &&
      !reservedDockerPaths.some((name) => name === path.split('/')[0]!.toLowerCase()),
  );
const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const dockerDeltaSchema = z.strictObject({
  base_sha256: hashSchema,
  changes: z
    .array(
      z.discriminatedUnion('op', [
        z.strictObject({ op: z.literal('remove'), path: pathSchema }),
        z.strictObject({
          op: z.literal('write'),
          path: pathSchema,
          content: z.base64().max(Math.ceil(MAX_FILE / 3) * 4),
          sha256: hashSchema,
          executable: z.boolean(),
        }),
      ]),
    )
    .max(512),
});
export type DockerDelta = z.infer<typeof dockerDeltaSchema>;
type Entry = readonly [path: string, kind: 'file' | 'symlink', value: string, executable: boolean];
const hidden = (name: string, root: boolean) =>
  name === 'node_modules' ||
  (root && reservedDockerPaths.includes(name as (typeof reservedDockerPaths)[number]));

function tree(root: string, copy?: string) {
  const entries: Entry[] = [];
  let total = 0;
  function walk(dir: string, prefix: string) {
    if (copy !== undefined && prefix !== '') {
      const destination = join(copy, prefix);
      mkdirSync(destination, { mode: 0o700 });
      chmodSync(destination, 0o777);
    }
    for (const basename of readdirSync(dir)) {
      if (hidden(basename, prefix === '')) continue;
      const path = prefix ? prefix + '/' + basename : basename;
      pathSchema.parse(path);
      const file = join(dir, basename),
        stat = lstatSync(file),
        destination = copy === undefined ? undefined : join(copy, path);
      if (stat.isDirectory()) walk(file, path);
      else if (stat.isSymbolicLink()) {
        const target = readlinkSync(file);
        entries.push([path, 'symlink', target, false]);
        if (destination !== undefined) symlinkSync(target, destination);
      } else if (stat.isFile() && stat.nlink === 1 && stat.size <= MAX_FILE) {
        const bytes = readFileSync(file);
        if (bytes.length !== stat.size || (total += bytes.length) > MAX_TREE)
          throw Error('DOCKER_WORKTREE_LIMIT');
        const executable = Boolean(stat.mode & 0o111);
        entries.push([path, 'file', digest(bytes), executable]);
        if (destination !== undefined) {
          writeFileSync(destination, bytes, { mode: 0o600, flag: 'wx' });
          chmodSync(destination, executable ? 0o777 : 0o666);
        }
      } else throw Error('DOCKER_WORKTREE_ENTRY');
    }
  }
  walk(root, '');
  // Match delta.py: sort complete UTF-8 paths, regardless of filesystem enumeration order.
  entries.sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0])));
  return { entries, sha256: digest(JSON.stringify(entries)) };
}

/** The direct API editor uses the same host snapshot and transactional delta verifier without a guest copy. */
export function deltaBase(root: string) {
  return tree(root).sha256;
}

/** Send only the observed source files. A re-opened path must still identify the same bytes. */
export async function sendDockerTree(root: string, send: (line: unknown) => Promise<void>) {
  const { entries, sha256 } = tree(root);
  for (const [path, kind, value, executable] of entries) {
    if (kind === 'symlink') await send({ path, symlink: value });
    else {
      const bytes = readBoundedFile(
        join(root, path),
        MAX_FILE,
        'DOCKER_WORKTREE_ENTRY',
        (stat) => stat.nlink === 1,
      );
      if (digest(bytes) !== value) throw Error('DOCKER_WORKTREE_CHANGED');
      await send({ path, content: bytes.toString('base64'), executable });
    }
  }
  await send({ end: sha256 });
  return sha256;
}

/** Only this private staging directory receives the subordinate user's writes. No permissions change on the original. */
export function stageDockerWorktree(original: string, staging: string, review: boolean) {
  mkdirSync(staging, { mode: 0o700 });
  chmodSync(staging, review ? 0o755 : 0o777);
  const before = tree(original, staging);
  // Read-only reserved mounts are staged as readable copies. Reject links and special entries in these host-only paths.
  function copyProtected(src: string, dst: string, stat = lstatSync(src)) {
    if (stat.isDirectory()) {
      mkdirSync(dst, { mode: 0o700 });
      for (const n of readdirSync(src)) copyProtected(join(src, n), join(dst, n));
      chmodSync(dst, 0o555);
    } else if (stat.isFile() && stat.nlink === 1) {
      copyFileSync(src, dst);
      chmodSync(dst, stat.mode & 0o111 ? 0o555 : 0o444);
    } else throw Error('DOCKER_RESERVED_PATH');
  }
  for (const name of reservedDockerPaths) {
    const src = join(original, name),
      dst = join(staging, name);
    // A dangling link is a protected entry, never an absent optional directory.
    const stat = lstatSync(src, { throwIfNoEntry: false });
    if (stat) copyProtected(src, dst, stat);
    else if (name === '.claude' || name === '.codex') {
      mkdirSync(dst, { mode: 0o700 });
      chmodSync(dst, 0o555);
    } else throw Error('DOCKER_RESERVED_PATH');
  }
  return before;
}
/** Only after the container has stopped: unseal host-owned directories in the private copy,
 * without following symlinks or changing the permissions of the original or other owners. */
export function removeDockerStage(root: string, hostUid: number) {
  const top = lstatSync(root);
  if (!top.isDirectory() || top.uid !== hostUid || (top.mode & 0o077) !== 0)
    throw Error('DOCKER_CLEANUP_ROOT');
  function unseal(directory: string) {
    const stat = lstatSync(directory);
    if (!stat.isDirectory()) return;
    if (stat.uid === hostUid) chmodSync(directory, 0o700);
    for (const name of readdirSync(directory)) unseal(join(directory, name));
  }
  unseal(root);
  rmSync(root, { recursive: true, force: true });
}
function parents(root: string, path: string, created?: string[]) {
  const names = path.split('/').slice(0, -1);
  let here = root;
  for (const name of names) {
    here = join(here, name);
    // lstat also sees dangling symlinks. No descendant of a missing directory can
    // exist during preflight, and only the commit pass may create directories.
    const stat = lstatSync(here, { throwIfNoEntry: false });
    if (!stat) {
      if (!created) return;
      mkdirSync(here, { mode: 0o755 });
      created.push(here);
    } else if (!stat.isDirectory() || !readdirSync(dirname(here)).includes(name))
      throw Error('DOCKER_DELTA_PATH');
  }
}

export interface DockerDeltaReceipt {
  readonly changes: number;
  readonly base_sha256: string;
  readonly delta_sha256: string;
}

/** Rehash and validate before writing. Retain the backups until the host accepts the receipt. */
export function applyDockerDelta(
  original: string,
  expected: string,
  raw: unknown,
  publish?: (receipt: DockerDeltaReceipt) => void,
): DockerDeltaReceipt {
  const delta = dockerDeltaSchema.parse(raw),
    before = tree(original);
  if (before.sha256 !== expected || delta.base_sha256 !== expected) throw Error('DOCKER_DELTA_BASE');
  const existing = new Map(before.entries.map((entry) => [entry[0], entry]));
  const byPath = new Set<string>();
  let bytes = 0;
  for (const change of delta.changes) {
    if (
      byPath.has(change.path) ||
      [...byPath].some((p) => p.startsWith(change.path + '/') || change.path.startsWith(p + '/'))
    )
      throw Error('DOCKER_DELTA_PATH');
    byPath.add(change.path);
    const prior = existing.get(change.path);
    if (prior?.[1] === 'symlink' || (change.op === 'remove' && !prior)) throw Error('DOCKER_DELTA_PATH');
    parents(original, change.path);
    const file = join(original, change.path);
    const observed = lstatSync(file, { throwIfNoEntry: false });
    if (observed && (!prior || !observed.isFile())) throw Error('DOCKER_DELTA_PATH');
    if (change.op === 'write') {
      const content = Buffer.from(change.content, 'base64');
      if (
        content.length > MAX_FILE ||
        digest(content) !== change.sha256 ||
        (bytes += content.length) > 64 * 1024 * 1024
      )
        throw Error('DOCKER_DELTA_DIGEST');
    }
  }
  const backups: ({ file: string } | { file: string; data: Buffer; mode: number })[] = [],
    created: string[] = [];
  function write(file: string, data: Buffer, mode: number) {
    const temporary = join(dirname(file), '.aos-docker-write-' + randomUUID());
    try {
      writeFileSync(temporary, data, { mode: 0o600, flag: 'wx' });
      chmodSync(temporary, mode);
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  try {
    for (const change of delta.changes) {
      const file = join(original, change.path);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (stat && (!existing.has(change.path) || !stat.isFile())) throw Error('DOCKER_DELTA_PATH');
      backups.push(stat ? { file, data: readFileSync(file), mode: stat.mode & 0o777 } : { file });
      if (change.op === 'remove') rmSync(file);
      else {
        parents(original, change.path, created);
        const mode = (stat ? stat.mode & 0o666 : 0o644) | (change.executable ? 0o111 : 0);
        write(file, Buffer.from(change.content, 'base64'), mode);
      }
    }
    const receipt = {
      changes: delta.changes.length,
      base_sha256: expected,
      delta_sha256: digest(JSON.stringify(delta)),
    };
    publish?.(receipt);
    return receipt;
  } catch (error) {
    for (const backup of backups.reverse())
      if ('data' in backup) write(backup.file, backup.data, backup.mode);
      else rmSync(backup.file, { force: true });
    for (const directory of created.reverse()) rmdirSync(directory);
    throw error;
  }
}
