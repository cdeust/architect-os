import { realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { recordPlanApproval } from '../application/summary.js';

export function readApprovalLine(input: Readable): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input, terminal: false, crlfDelay: Infinity });
    lines.once('line', (line) => {
      resolve(Buffer.byteLength(line) <= 64 ? line : null);
      lines.close();
    });
    lines.once('close', () => resolve(null));
    lines.once('error', (error) => {
      reject(error);
      lines.close();
    });
  });
}

export function writeDecisionFile(decisionPath: string, record: ReturnType<typeof recordPlanApproval>): void {
  const target = resolve(decisionPath);
  const parent = dirname(target);
  // A trusted, stable physical directory is required. wx also refuses an existing leaf (including a symlink).
  if (realpathSync.native(dirname(decisionPath)) !== parent) throw new Error();
  writeFileSync(target, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
