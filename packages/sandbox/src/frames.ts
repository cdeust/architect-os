/**
 * The JSON lines of a stream, one value each: a line past `limit` bytes, cut or unreadable ends the reading. A host
 * gives a limit to what a guest writes; what the host itself writes needs none. Only the byte of a line feed ends a line:
 * JSON leaves U+2028 and U+2029 as they are in a text, and `node:readline` cuts there too.
 * Node also runs this file as it is, for the tools of a session (tool-guest-main.mjs).
 */
export async function* frames(stream: NodeJS.ReadableStream, limit = Infinity) {
  for await (const frame of sizedFrames(stream, limit)) yield frame.value;
}

/** Keep the original line size, excluding LF. Serializing the parsed value loses padding and escapes. */
export async function* sizedFrames(stream: NodeJS.ReadableStream, limit: number) {
  let parts: Buffer[] = [];
  let bytes = 0;
  for await (const raw of stream) {
    const chunk = Buffer.from(raw);
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      bytes += end - start;
      if (bytes > limit) throw Error('OPENAI_FRAME_LIMIT');
      parts.push(chunk.subarray(start, end));
      if (newline === -1) break;
      try {
        const value = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(parts)));
        yield { value, bytes };
      } catch {
        throw Error('OPENAI_FRAME_INVALID');
      }
      parts = [];
      bytes = 0;
      start = end + 1;
    }
  }
  if (bytes) throw Error('OPENAI_FRAME_INCOMPLETE');
}
