// The job `verdict` of pipeline-after-merge.yml: the check run aos-verdict on the head decided on, while the review it
// judged is still the latest verdict of the head. It reads with the token of the job and writes the check with the
// token of the App alone (docs/design/journal/407.md).
// Sources: https://docs.github.com/en/rest/checks/runs#create-a-check-run,
// https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request
import { isRecord } from '#workflow-programs/domain/json.js';
import type { Forge } from '#workflow-programs/domain/ports.js';
import { demand, isWait } from '#workflow-programs/domain/refusal.js';
import { approvesSince, isReview, reviewOf } from '#workflow-programs/domain/review.js';
import { STALE, UNSETTLED, latestReview } from '#workflow-programs/application/reading.js';
import {
  type Environment,
  headOf,
  needed,
  pullRequestOf,
  repositoryOf,
} from '#workflow-programs/application/environment.js';

/** A stale decision waits: it ends green, posts nothing and writes nothing, and nothing merges after it. */
export const VERDICT_WAITING = ['merge held:'] as const;

/** The conclusion of the check for each decision that has one. */
const CONCLUSIONS: ReadonlyMap<string | undefined, 'success' | 'failure'> = new Map([
  ['approve', 'success'],
  ['block', 'failure'],
]);

/** The check run GitHub answered, and the failed read a failure was posted after, if one failed. */
export interface Posted {
  readonly posted: unknown;
  readonly unread: unknown;
}

/**
 * The check run of the decision. A success is posted only while the review it judged is the latest verdict of the head
 * and no newer review is unsettled: a read that fails posts nothing, and nothing merges. A failure is posted unless a
 * newer review has approved the head, whose run decides: a read that fails, or that sees no verdict or a newer block,
 * posts it all the same, so the success of an earlier review cannot stay on a blocked head.
 */
export async function post(environment: Environment, reader: Forge, writer: Forge): Promise<Posted> {
  const repository = repositoryOf(environment);
  const number = pullRequestOf(environment);
  const head = headOf(environment);
  const conclusion = CONCLUSIONS.get(environment['DECISION']);
  demand(conclusion !== undefined, 'the decision is neither approve nor block');
  const review = environment['REVIEW'] ?? '';
  let unread: unknown;
  try {
    demand(isReview(review), 'the decision names no review');
    const pr = await reader.request('GET', `/repos/${repository}/pulls/${number}`);
    demand(isRecord(pr), 'GitHub returned no pull request');
    // The last read before the post: nothing between it and the POST but this process.
    const latest = await latestReview(reader, pr, head, repository);
    if (conclusion === 'success') {
      demand(reviewOf(latest.run) === review, STALE);
      demand(!latest.unsettled, UNSETTLED);
    } else {
      demand(!approvesSince(latest, review), STALE);
    }
  } catch (error) {
    if (conclusion === 'success' || (error instanceof Error && error.message === STALE)) throw error;
    unread = isWait(error, VERDICT_WAITING) ? undefined : error;
  }
  const runUrl = `${needed(environment, 'GITHUB_SERVER_URL')}/${repository}/actions/runs/${needed(environment, 'GITHUB_RUN_ID')}`;
  const posted = await writer.request('POST', `/repos/${repository}/check-runs`, {
    name: 'aos-verdict',
    head_sha: head,
    status: 'completed',
    conclusion,
    details_url: runUrl,
    output: {
      title: `verdict ${conclusion}`,
      summary: `Pull request #${number} at ${head}: ${conclusion}, decided by the resolver run ${runUrl} on the review run ${review}.`,
    },
  });
  return { posted, unread };
}
