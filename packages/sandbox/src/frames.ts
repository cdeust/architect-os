/** The JSON lines a guest writes, one value each: a line past `limit` bytes, cut or unreadable ends the reading. */
export async function* frames(stream: NodeJS.ReadableStream, limit: number) {
  let parts: Buffer[] = [];
  let bytes = 0;
  for await (const raw of stream) {
    const chunk = Buffer.from(raw);
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      bytes += end - start;
      if (bytes > limit) throw Error('SBX_FRAME_LIMIT');
      parts.push(chunk.subarray(start, end));
      if (newline === -1) break;
      try {
        yield JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(parts)));
      } catch {
        throw Error('SBX_FRAME_INVALID');
      }
      parts = [];
      bytes = 0;
      start = end + 1;
    }
  }
  if (bytes) throw Error('SBX_FRAME_INCOMPLETE');
}
