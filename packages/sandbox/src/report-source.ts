// What the report of a Step is laid out from (journal, §287), and the words its parts share: a session, a verdict the
// host received, the statuses the reviews gave to a criterion or a departure.
import { codeSpan, duration, say, type Said } from '@architect-os/contracts';
import type { GivenClaim } from './build-claims.js';
import { sameLine, type CitedLine, type CitedTree, type CommittedLine } from './cited-trees.js';
import type { DeliveryDemands } from './delivery-target.js';
import type { ReviewVerdict } from './review-verdict.js';
import { DEFAULT_SESSION_PROVIDER, type StepFile } from './step-file.js';
import type { StepRecord } from './step-record.js';

/**
 * Where the record keeps the SHA-256 of the Plan form among the files of the launcher: its path in the checkout of the
 * launcher, the other files being under `packages/sandbox`, where no `tools/` is.
 */
export const PLAN_FORM_FILE = 'tools/plan/plan-form.json';

/** What a review's verdict file holds: the verdict the host received, or the reason it refused it. */
export type KeptVerdict = ReviewVerdict | { readonly invalid: string };

/** What the report is laid out from: all of it data the host holds once the last review is over. */
export interface ReportSource {
  /**
   * The record of the step, without the digest of this page, which it binds once the page is laid out. It is the one
   * the step has just built: unlike the record of an older step, it holds the admission receipt the step ran under, the
   * Plan form among the files of the launcher (`reportedRecord`), and the files it kept.
   */
  readonly record: StepRecord;
  /** The step file: the checks of the plan and their commands, the reviews it sets, its acceptance criteria. */
  readonly step: StepFile;
  /** The departures the build declared, as the host gave them to the reviews: none when it gave none. */
  readonly claims: readonly GivenClaim[];
  /** The verdict file of each review that ran, by its name: one for each review of the record. */
  readonly verdicts: Readonly<Record<string, KeptVerdict>>;
  /**
   * The lines the reviews cite that the worktree the build left no longer holds as quoted, each with the commit the host
   * found it at (`committedLines`). Every review is judged against the same trees, so a line is at that commit for all of
   * them.
   */
  readonly committed: readonly CommittedLine[];
  /** What the target description the admission bound asks of the delivery once the step is over. */
  readonly demands: DeliveryDemands;
}

/** Where the host found a line a review cites. */
export function foundIn(source: Pick<ReportSource, 'committed'>, cited: CitedLine): CitedTree {
  return source.committed.find((line) => sameLine(line, cited))?.tree ?? 'built';
}

export type Review = StepRecord['reviews'][number];

export type Session = StepRecord['sessions'][number];

/** A model session in words: its model, its provider, its effort and how long it ran. */
export function session({ model, provider, effort, durationSeconds }: Session): Said {
  return say`the model ${codeSpan(model)} of ${codeSpan(provider ?? DEFAULT_SESSION_PROVIDER)}, with ${codeSpan(effort)} effort, in ${duration(durationSeconds)}`;
}

/** Whether a recorded session ran to its end: completed, not stopped, with exit code 0 when it was kept. */
export const succeeded = ({ completed, stopped, exitCode }: Session): boolean =>
  completed && !stopped && (exitCode ?? 0) === 0;

/** The verdict a review of the record received, when the host received it. */
export function received(source: ReportSource, name: string): ReviewVerdict | undefined {
  const kept = source.verdicts[name]!;
  return 'invalid' in kept ? undefined : kept;
}

/** The statuses of a criterion or a departure across the reviews that received a verdict. */
export function statuses<Status extends string>(
  source: ReportSource,
  pick: (verdict: ReviewVerdict) => readonly { id: string; status: Status }[],
  id: string,
): { review: string; status: Status }[] {
  return source.record.reviews.flatMap(({ name }) => {
    const given = received(source, name);
    const entry = given && pick(given).find((item) => item.id === id);
    return entry ? [{ review: name, status: entry.status }] : [];
  });
}

/** The words of a departure's status. */
export const DEPARTURE: Record<'verified' | 'refuted' | 'not_checked', Said> = {
  verified: say`verified it`,
  refuted: say`refuted it`,
  not_checked: say`did not check it`,
};

/** The words of a criterion's status. */
export const CRITERION: Record<'met' | 'unmet' | 'not_established', Said> = {
  met: say`found it met`,
  unmet: say`found it not met`,
  not_established: say`could not establish it`,
};
