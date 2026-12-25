// What the gate concludes of a mutant from the runs it made itself: cucumber-js on the mutated file, in a process of
// its own, against the same scenarios on the original (docs/design/platform-v3-srt.md §7, « Mutation »). The scenarios
// of one mutant may be divided among jobs; each part gives a finding, and `conclude` joins them. What the runs prove is
// decided by `rattle/mutant_finding` (docs/design/journal/453.md).
import type { Decide } from '@architect-os/contracts/decision-table';

/** How a mutant was detected: a scenario failed on it, its runs did not end, or they broke. */
export type Detection = 'Killed' | 'Timeout' | 'RuntimeError';

export type Finding =
  /** Every scenario of the part passed on the mutant. */
  | { readonly outcome: 'passes' }
  /**
   * `by` holds the scenario that failed on the mutant, passed on the original after that, then failed on the mutant
   * again. It is empty when the runs did not end or broke: the same scenarios did not pass on the mutant twice, and
   * passed on the original after each, but such a run says nothing of the scenario that did it.
   */
  | { readonly outcome: 'detected'; readonly how: Detection; readonly by: readonly string[] }
  /** Something failed, and nothing shows that the mutant is the cause; or a run never played its scenarios. */
  | { readonly outcome: 'unproven'; readonly why: string };

/** What the first run of some scenarios on a mutant tells: they pass, or what is run next to know why not. */
export function lookAnswer(
  decide: Decide,
  {
    passes,
    selected,
    several,
    named,
  }: {
    /** Every scenario passed on the mutant. */
    readonly passes: boolean;
    /** cucumber-js ran the scenarios it was given: it confirmed its selection, and its report holds no other. */
    readonly selected: boolean;
    /** It played more than one, up to the one it stopped at: that one can be run alone. */
    readonly several: boolean;
    /** A step of a scenario failed in it, so it says which one. A run that broke does not. */
    readonly named: boolean;
  },
) {
  return decide('look', { passes, selected, several, named }) as
    'passes' | 'unproven' | 'one' | 'last' | 'all';
}

/** What a run that did not pass says of its scenarios. */
export interface Stop {
  /** Those that it proves to have failed: none when it broke. */
  readonly failed: readonly string[];
  /** It had begun one when it ended. */
  readonly began: boolean;
  /** The one it went wrong in, when its report shows one (`brokeIn` of replay.ts): never the last one for want of another. */
  readonly brokeIn: string | undefined;
}

/** Whether two runs of the same scenarios that did not pass broke in the same way. */
export const breaksAnswer = (
  decide: Decide,
  {
    named,
    namedAgain,
    began,
    beganAgain,
    samePlace,
  }: {
    /** The first run says which scenario failed in it. */
    readonly named: boolean;
    /** The second one does. */
    readonly namedAgain: boolean;
    /** The first run had begun a scenario when it ended. */
    readonly began: boolean;
    /** The second one had. */
    readonly beganAgain: boolean;
    /** The one of the two that broke was, by its own report, in a scenario that failed in the other. */
    readonly samePlace: boolean;
  },
) => decide('breaks', { named, namedAgain, began, beganAgain, samePlace }) as 'alike' | 'apart';

/** Whether, of two runs of the same scenarios that did not pass, one at least broke, and the other as it did (`breaksAnswer`). */
export function brokeAlike(decide: Decide, first: Stop, again: Stop): boolean {
  const isIn = ({ failed }: Stop, { brokeIn }: Stop) => failed.some((scenario) => scenario === brokeIn);
  const alike = breaksAnswer(decide, {
    named: first.failed.length > 0,
    namedAgain: again.failed.length > 0,
    began: first.began,
    beganAgain: again.began,
    samePlace: isIn(first, again) || isIn(again, first),
  });
  return alike === 'alike';
}

/** The scenarios that failed in every one of `runs`, in the order of the first. */
export const failedInEach = (runs: readonly Stop[]): readonly string[] =>
  runs
    .map(({ failed }) => failed)
    .reduce((kept, failed) => kept.filter((scenario) => failed.includes(scenario)));

/**
 * What is known of some scenarios that ran on a mutant, by yes or no. A run not made yet says nothing: it is a no. Each
 * is a run of this mutant, made after the one before: what another mutant or an earlier moment told is no fact here.
 */
export interface TrialFacts {
  /** Every one passed on the mutant. */
  readonly passes: boolean;
  /** cucumber-js ran the scenarios it was given on the mutant. */
  readonly selected: boolean;
  /** The same scenarios ran on the original, after that. */
  readonly controlled?: boolean;
  /** They passed there. */
  readonly sound?: boolean;
  /** They ran on the mutant a second time, after the original. */
  readonly repeated?: boolean;
  /** A step of one and the same scenario failed in both runs on the mutant. */
  readonly sameScenario?: boolean;
  /** Both runs on the mutant played the same scenarios, and neither passed. */
  readonly sameRun?: boolean;
  /** One of the two at least was stopped or broke, as on a broken machine, and the other as it did (`brokeAlike`). */
  readonly broke?: boolean;
  /** They ran on the original once more, after the second run on the mutant. */
  readonly rechecked?: boolean;
  /** They passed there again. */
  readonly stillSound?: boolean;
}

/** What these runs prove of the mutant, or the run that is missing. */
export function trialAnswer(
  decide: Decide,
  {
    passes,
    selected,
    controlled = false,
    sound = false,
    repeated = false,
    sameScenario = false,
    sameRun = false,
    broke = false,
    rechecked = false,
    stillSound = false,
  }: TrialFacts,
) {
  const facts = {
    passes,
    selected,
    controlled,
    sound,
    repeated,
    sameScenario,
    sameRun,
    broke,
    rechecked,
    stillSound,
  };
  return decide('finding', facts) as
    'passes' | 'killed' | 'broken' | 'unproven' | 'control' | 'repeat' | 'recheck';
}

/**
 * Which scenarios of a mutant are left once the lanes ended: `rest` are those its first look did not hold. `looked`: a
 * lane reached it, and it was not set aside as equivalent; `passed`: its first look passed.
 */
export const leftOf = (
  decide: Decide,
  { looked, passed }: { readonly looked: boolean; readonly passed: boolean },
) => decide('rest', { looked, passed }) as 'all' | 'rest' | 'none';

/** Which of two parts of the scenarios of one mutant answers for both; `detected` and `passes` are of the first. */
export const joinAnswer = (
  decide: Decide,
  {
    detected,
    passes,
    otherDetected,
  }: { readonly detected: boolean; readonly passes: boolean; readonly otherDetected: boolean },
) => decide('speaker', { detected, passes, otherDetected }) as 'first' | 'other';

/**
 * What two parts of the scenarios of one mutant say together, so what any number of them say, two by two and in any
 * grouping. One part that detects it is enough, since its scenarios pass on the original: what another part could not
 * prove changes nothing to that. It passes only when every scenario does.
 */
export function conclude(decide: Decide, first: Finding, other: Finding): Finding {
  const speaker = joinAnswer(decide, {
    detected: first.outcome === 'detected',
    passes: first.outcome === 'passes',
    otherDetected: other.outcome === 'detected',
  });
  return { first, other }[speaker];
}
