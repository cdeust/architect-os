// The confirmation the operator types on the displayed Plan. The decision itself is recorded by the issuer in the host
// authority directory (journal, §172): no file of the caller holds it.
import type { Readable } from 'node:stream';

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
