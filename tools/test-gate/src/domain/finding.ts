// What the gate concludes of a mutant from the runs it made itself: cucumber-js on the mutated file, in a process of
// its own, against the same scenarios on the original (docs/design/platform-v3-srt.md §7, « Mutation »). The scenarios
// of one mutant may be divided among jobs; each part gives a finding, and `conclude` joins them. What the runs prove is
// decided by `rattle/mutant_finding` (docs/design/journal/453.md).
import type { Decide } from '@architect-os/contracts/decision-table';

/** How a mutant was detected: a scenario failed on it, its run did not end, or its run broke. */
export type Detection = 'Killed' | 'Timeout' | 'RuntimeError';

export type Finding =
  /** Every scenario of the part passed on the mutant. */
  | { readonly outcome: 'passes' }
  /** The scenarios `by` pass on the original, and failed on the mutant before that and after it. */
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
  }: {
    /** Every scenario passed on the mutant. */
    readonly passes: boolean;
    /** cucumber-js ran the scenarios it was given: it confirmed its selection, and its report holds no other. */
    readonly selected: boolean;
    /** There is more than one: the one it stopped at can be run alone. */
    readonly several: boolean;
  },
) {
  return decide('look', { passes, selected, several }) as 'passes' | 'unproven' | 'one' | 'all';
}

/** What is known of some scenarios that ran on a mutant, by yes or no. A run not made yet says nothing: it is a no. */
export interface TrialFacts {
  /** Every one passed on the mutant. */
  readonly passes: boolean;
  /** cucumber-js ran the scenarios it was given on the mutant. */
  readonly selected: boolean;
  /** A step failed in each run on the mutant, by an assertion or a throw: none broke, as a broken machine makes one. */
  readonly failed: boolean;
  /** The same scenarios ran on the original. */
  readonly controlled?: boolean;
  /** They passed there. */
  readonly sound?: boolean;
  /** They ran on the mutant a second time, after the original. */
  readonly repeated?: boolean;
  /** cucumber-js ran the scenarios it was given there too, and they did not all pass. */
  readonly failsAgain?: boolean;
  /** They ran on the original once more, after the mutant. */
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
    failed,
    controlled = false,
    sound = false,
    repeated = false,
    failsAgain = false,
    rechecked = false,
    stillSound = false,
  }: TrialFacts,
) {
  const facts = {
    passes,
    selected,
    failed,
    controlled,
    sound,
    repeated,
    failsAgain,
    rechecked,
    stillSound,
  };
  return decide('finding', facts) as Finding['outcome'] | 'control' | 'repeat' | 'recheck';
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
