import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { unanswered } from '@architect-os/contracts';
import { readCapped } from '@architect-os/sandbox';
import { saysNothing } from '@architect-os/sandbox/github-answer';

// Read only the released files. No Git checkout, dependency installer, credentials or producer code runs here.
const BASE = 'https://raw.githubusercontent.com/cdeust/ai-architect-mcp-spec/';
const failed = 'SPEC_DOWNLOAD_FAILED';
const digest = (data) => createHash('sha256').update(data).digest('hex');

async function download(commit, path, { bytes, sha256 }) {
  const response = await fetch(BASE + commit + '/' + path, { redirect: 'error' }).catch(() => {
    throw unanswered(failed);
  });
  if (response.status !== 200) throw (await saysNothing(response)) ? unanswered(failed) : Error(failed);
  if (!response.body) throw Error(failed);
  const data = await readCapped(Readable.fromWeb(response.body), bytes);
  if (Buffer.byteLength(data) !== bytes || digest(data) !== sha256) throw Error('SPEC_PRODUCER_MISMATCH');
  return data;
}

/**
 * Install at `root` the files `producer` pins. A folder that holds them already asks nothing; any other content, an
 * earlier pin for instance, is replaced whole, once every file is there: an interrupted installation, or a refused
 * one, leaves what was at `root`.
 *
 * @param {string} root
 * @param {{ commit: string, files: Record<string, { bytes: number, sha256: string }> }} producer
 */
export async function installSpec(root, { commit, files }) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('SPEC_PIN_INVALID');
  const pinned = Object.entries(files);
  const holds = ([path, { sha256 }]) =>
    existsSync(join(root, path)) && digest(readFileSync(join(root, path))) === sha256;
  if (pinned.every(holds)) return;
  const stage = mkdtempSync(root + '.');
  try {
    for (const [path, pin] of pinned) {
      const output = join(stage, path);
      mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
      writeFileSync(output, await download(commit, path, pin), { mode: 0o600, flag: 'wx' });
    }
    rmSync(root, { recursive: true, force: true });
    renameSync(stage, root);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
