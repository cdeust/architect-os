import assert from 'node:assert/strict';

/** The end of every comment a publisher posts, which GitHub does not show: the run that posted it (journal §445). */
const MARK = '\n\n<!-- run 42 -->';
/** source: what the REST API of GitHub answers to a longer comment, "body is too long (maximum is 65536 characters)". */
const COMMENT_MAX = 65_536;

/** A comment as a reader sees it, once its mark was found at its end, and nowhere else. */
export function unmarked(body: string): string {
  assert.ok(body.length <= COMMENT_MAX, String(body.length));
  assert.equal(body.indexOf(MARK), body.length - MARK.length, body);
  return body.slice(0, -MARK.length);
}
