// Whether what GitHub gave in the place of an answer is a refusal, or says nothing of what was asked: the decision `reply`
// that `rattle/github_wait` proves, on the status, the headers and the words of it (docs/design/journal/445.md). The words
// are those of .github/claude/silence.py, where the source of each is. The merge chain holds them too: it runs before any
// install, so it imports no package. features/descriptive/no-answer.feature holds the three equal.
import type { Decide } from './decision-table.js';

/** What a job writes when it ends for want of an answer: scripts/ci_job_retry.py runs it again for this line alone. */
export const SILENCE = '::notice title=No answer::GITHUB';

/** What a program throws when it got no answer: the code it gives to that, with the word as its cause. */
export const unanswered = (code: string): Error => new Error(code, { cause: SILENCE });

/** Whether an error is one of these: the program that ends on it writes the word. */
export const isUnanswered = (error: unknown): boolean => error instanceof Error && error.cause === SILENCE;

/** What GitHub writes when it refuses for now: past a limit, too soon, on a main that moved, before a check has ended. */
export const FOR_NOW =
  /rate limit|rate_limit|submitted too quickly|(?:Base|Head) branch was modified|Required status checks? (?![\s\S]*\bfailing\b).*\b(?:expected|pending)\b/i;

/** What came in the place of the answer. */
export interface GitHubReply {
  readonly status: number;
  readonly message: string;
  /** Whether a header says that the call is past a limit. */
  readonly limited: boolean;
}

/**
 * Whether the same call may be answered later, by the decisions of `rattle/github_wait`.
 * source of the two statuses: RFC 9110, section 15.5.9; RFC 6585, section 4.
 */
export const isSilent = (decide: Decide, { status, message, limited }: GitHubReply): boolean =>
  decide('reply', {
    blames_request: status >= 400 && status < 500,
    asks_to_wait: status === 408 || status === 429 || limited || FOR_NOW.test(message),
  }) === 'silent';

/** Whether an answer other than the one asked for says nothing of what was asked. It reads the body, and gives none of it. */
export async function saysNothing(decide: Decide, answer: Response): Promise<boolean> {
  const { status, headers } = answer;
  // GitHub answers 403 to a call past a limit, and says so in one of these two headers.
  // source: docs.github.com, "Rate limits for the REST API", "Exceeding the rate limit".
  const limited =
    status === 403 && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0');
  let message: string;
  try {
    message = await answer.text();
  } catch {
    return true; // Cut before its end: what it refused, if it did, is not known.
  }
  return isSilent(decide, { status, message, limited });
}
