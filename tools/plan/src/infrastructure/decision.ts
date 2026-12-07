import { readSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export function readLineFromFd(fd: number): string | null {
  const bytes: number[] = [];
  const buf = Buffer.alloc(1);
  while (readSync(fd, buf, 0, 1, null) > 0) {
    if (buf[0] === 0x0a) break;
    bytes.push(buf[0]!);
  }
  return bytes.length === 0 ? null : Buffer.from(bytes).toString('utf8').replace(/\r$/, '');
}

export function writeDecisionFile(decisionPath: string, approvalSha256: string): void {
  const parent = realpathSync(dirname(decisionPath));
  const target = join(parent, basename(decisionPath));
  const record = { version: 1, decision: 'approve', approval_sha256: approvalSha256 };
  writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
}
