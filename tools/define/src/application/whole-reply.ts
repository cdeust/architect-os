import { createHash } from 'node:crypto';
import { specTextPage } from '@architect-os/contracts';

/** What a reading asks for: the piece that starts at an offset, or the reply as the producer gives it first. */
export type Piece = { readonly text_offset?: number };

/** A reply that is a piece of a longer one. Any other is whole, and whoever reads it judges its form. */
function pieceOf(reply: string) {
  let read: unknown;
  try {
    read = JSON.parse(reply);
  } catch {
    // A text that is no JSON is no piece.
  }
  return specTextPage.safeParse(read).data;
}

/**
 * The whole text of a reply. The producer answers a reply that is too long for one answer with a piece of its text
 * (docs/design/journal/437.md): the pieces are asked in order and joined, and the result has the digest that each named.
 * It ends: a piece holds at least one character, and none is asked past the length that the first one gave.
 */
export async function wholeReply(run_id: string, read: (piece: Piece) => Promise<string>): Promise<string> {
  const first = await read({});
  let piece = pieceOf(first);
  if (!piece) return first;
  const { total, text_sha256 } = piece.__page;
  let whole = '';
  for (;;) {
    const { text, __page: at } = piece;
    if (piece.run_id !== run_id || at.total !== total || at.text_sha256 !== text_sha256)
      throw Error('SPEC_REPLY_PAGE_CHANGED');
    if (at.offset !== whole.length || at.count !== text.length) throw Error('SPEC_REPLY_PAGE_INVALID');
    whole += text;
    if (at.next_offset === null) break;
    if (at.next_offset !== whole.length || whole.length >= total) throw Error('SPEC_REPLY_PAGE_INVALID');
    piece = pieceOf(await read({ text_offset: whole.length }));
    if (!piece) throw Error('SPEC_REPLY_PAGE_INVALID');
  }
  if (createHash('sha256').update(whole).digest('hex') !== text_sha256)
    throw Error('SPEC_REPLY_DIGEST_MISMATCH');
  return whole;
}
