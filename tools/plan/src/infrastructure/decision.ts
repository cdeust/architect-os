import { writeFileSync } from 'node:fs';
import type { Readable } from 'node:stream';
import type { recordPlanApproval } from '../application/summary.js';
import { requirePrivateOutputs } from './private-output.js';

export async function readApprovalLine(input: Readable): Promise<string | null> {
  const line = Buffer.alloc(64);
  let length = 0;
  const stream: AsyncIterable<Buffer | string> = input.iterator({ destroyOnReturn: false });
  for await (const value of stream) {
    const bytes = Buffer.from(value);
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
  // The approval authorizes a Step: it is written where no session writes (`requirePrivateOutputs`), as the
  // request and the policy it approves are. wx also refuses an existing leaf (including a symlink).
  requirePrivateOutputs('PLAN_DECISION', [decisionPath]);
  writeFileSync(decisionPath, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
