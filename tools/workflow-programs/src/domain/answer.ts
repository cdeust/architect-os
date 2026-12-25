// Whether what GitHub gave in the place of an answer is a refusal, or says nothing of what was asked: the decision `reply`
// that rattle/github_wait proves, on the status, the headers and the words of it (docs/design/journal/445.md). The words
// are those of .github/claude/silence.py, where the source of each is: features/descriptive/no-answer.feature holds the two
// files equal.
import type { Decide } from '#workflow-programs/domain/ports.js';

/** What a job writes when it ends for want of an answer: scripts/ci_job_retry.py runs it again for this line alone. */
export const SILENCE = '::notice title=No answer::GITHUB';

/** What GitHub writes when it refuses for now: past a limit, too soon, on a main that moved, before a check has ended. */
export const FOR_NOW =
  /rate limit|rate_limit|submitted too quickly|(?:Base|Head) branch was modified|Required status checks? (?![\s\S]*\bfailing\b).*\b(?:expected|pending)\b/i;

/** The error of GraphQL that is a failure of GitHub. */
export const BROKE = 'Something went wrong while executing your query';

/** What came in the place of the answer. */
export interface Given {
  /** None for the errors of GraphQL, which come with a 200. */
  readonly status?: number;
  readonly message: string;
  /** Whether a header says that the call is past a limit. */
  readonly limited?: boolean;
}

/** Whether the same call may be answered later. source of the two statuses: RFC 9110, section 15.5.9; RFC 6585, section 4. */
export function isSilent({ status, message, limited = false }: Given, decide: Decide): boolean {
  const answer = decide('reply', {
    blames_request: status === undefined ? !message.includes(BROKE) : status >= 400 && status < 500,
    asks_to_wait: status === 408 || status === 429 || limited || FOR_NOW.test(message),
  });
  return answer === 'silent';
}
