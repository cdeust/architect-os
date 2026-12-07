import { realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import type { recordPlanApproval } from '../application/summary.js';

export async function readApprovalLine(input: Readable): Promise<string | null> {
  const line = Buffer.alloc(64);
  let length = 0;
  const stream: AsyncIterable<Buffer | string> = input.iterator({ destroyOnReturn: false });
  for await (const value of stream) {
    const bytes = typeof value === 'string' ? Buffer.from(value) : value;
    const newline = bytes.indexOf(0x0a);
    const count = newline < 0 ? bytes.length : newline;
    if (length + count > line.length) return null;
    bytes.copy(line, length, 0, count);
    length += count;
    if (newline >= 0) return line.toString('utf8', 0, length).replace(/\r$/, '');
  }
  // An incomplete line at EOF is not an explicit confirmation.
  return null;
}

export function writeDecisionFile(decisionPath: string, record: ReturnType<typeof recordPlanApproval>): void {
  const target = resolve(decisionPath);
  const parent = dirname(target);
  // A trusted, stable physical directory is required. wx also refuses an existing leaf (including a symlink).
  if (realpathSync.native(dirname(decisionPath)) !== parent) throw new Error();
  writeFileSync(target, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
