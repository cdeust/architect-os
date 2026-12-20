import './require-run.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { readCapped } from '@architect-os/sandbox';
import producer from '../tools/define/producer.json' with { type: 'json' };

// Read only the released files. No Git checkout, dependency installer, credentials or producer code runs here.
const root = resolve('.spec-producer');
const base = 'https://raw.githubusercontent.com/cdeust/ai-architect-mcp-spec/';
async function install(path) {
  const { bytes, sha256 } = producer.files[path];
  const response = await fetch(base + producer.commit + '/' + path, { redirect: 'error' });
  if (response.status !== 200 || !response.body) throw Error('SPEC_DOWNLOAD_FAILED');
  const data = await readCapped(Readable.fromWeb(response.body), bytes);
  if (Buffer.byteLength(data) !== bytes || createHash('sha256').update(data).digest('hex') !== sha256)
    throw Error('SPEC_PRODUCER_MISMATCH');
  const output = join(root, path);
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
  writeFileSync(output, data, { mode: 0o600, flag: 'wx' });
}

try {
  if (!/^[0-9a-f]{40}$/.test(producer.commit)) throw Error('SPEC_PIN_INVALID');
  mkdirSync(root, { mode: 0o700 });
  for (const path of ['mcp-server/index.js', 'mcp-server/package.json', 'packages/skill/skill-config.json'])
    await install(path);
} catch {
  console.error('SPEC_PROVISION_FAILED');
  process.exitCode = 1;
}
