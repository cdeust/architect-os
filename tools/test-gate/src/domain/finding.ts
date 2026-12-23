// What the gate concludes of a mutant from the runs it made itself: cucumber-js on the mutated file, in a process of
// its own, against the same scenarios on the original (docs/design/platform-v3-srt.md §7, « Mutation »). The scenarios
// of one mutant may be divided among jobs; each part gives a finding, and `conclude` joins them.

/** How a mutant was detected: a scenario failed on it, its run did not end, or its run broke. */
export type Detection = 'Killed' | 'Timeout' | 'RuntimeError';

export type Finding =
  /** Every scenario of the part passed on the mutant. */
  | { readonly outcome: 'passes' }
  /** The scenarios `by` pass on the original and not on the mutant. */
  | { readonly outcome: 'detected'; readonly how: Detection; readonly by: readonly string[] }
  /** Something failed on the mutant, and nothing shows that the mutant is the cause. */
  | { readonly outcome: 'unproven'; readonly why: string };

/** What the first run of some scenarios on a mutant tells: they pass, or what is run next to know why not. */
export function lookAnswer(facts: {
  /** Every scenario passed on the mutant. */
  readonly passes: boolean;
  /** cucumber-js ran the scenarios it was given. */
  readonly selected: boolean;
  /** There is more than one: the one it stopped at can be run alone. */
  readonly several: boolean;
}): 'passes' | 'unproven' | 'one' | 'all' {
  if (facts.passes) return 'passes';
  if (!facts.selected) return 'unproven';
  return facts.several ? 'one' : 'all';
}

/** What is known of some scenarios that ran on a mutant, by yes or no. A run not made yet says nothing: it is a no. */
export interface TrialFacts {
  /** Every one passed on the mutant. */
  readonly passes: boolean;
  /** A step failed there, by an assertion or a throw: not a run that broke, which a broken machine gives too. */
  readonly failed: boolean;
  /** The same scenarios ran on the original. */
  readonly controlled?: boolean;
  /** They passed there. */
  readonly sound?: boolean;
  /** They ran on the original once more, after the mutant. */
  readonly rechecked?: boolean;
  /** They passed there again. */
  readonly stillSound?: boolean;
}

/** What these runs prove of the mutant, or the run that is missing: the decision alone (journal 427). */
export function trialAnswer(facts: TrialFacts): Finding['outcome'] | 'control' | 'recheck' {
  if (facts.passes) return 'passes';
  if (!facts.controlled) return 'control';
  if (!facts.sound) return 'unproven';
  if (facts.failed) return 'detected';
  if (!facts.rechecked) return 'recheck';
  return facts.stillSound ? 'detected' : 'unproven';
}

/** Which scenarios of a mutant are left once the lanes ended: `rest` are those its first look did not hold. */
export function leftOf({
  looked,
  passed,
}: {
  /** A lane reached it, and it was not set aside as equivalent. */
  readonly looked: boolean;
  /** Its first look passed. */
  readonly passed: boolean;
}): 'all' | 'rest' | 'none' {
  if (!looked) return 'all';
  return passed ? 'rest' : 'none';
}

/** Which of two parts of the scenarios of one mutant answers for both: the decision alone (journal 427). */
export function joinAnswer(facts: {
  /** The first part detects the mutant. */
  readonly detected: boolean;
  /** The first part passes. */
  readonly passes: boolean;
  /** The other part detects the mutant. */
  readonly otherDetected: boolean;
}): 'first' | 'other' {
  if (facts.detected) return 'first';
  return facts.passes || facts.otherDetected ? 'other' : 'first';
}

/**
 * What two parts of the scenarios of one mutant say together, so what any number of them say, two by two. One part that
 * detects it is enough, since its scenarios pass on the original: what another part could not prove changes nothing to
 * that. Without one, a part that proves nothing leaves the mutant unproven. It passes only when both pass, so when every
 * scenario does.
 */
export function conclude(first: Finding, other: Finding): Finding {
  const answer = joinAnswer({
    detected: first.outcome === 'detected',
    passes: first.outcome === 'passes',
    otherDetected: other.outcome === 'detected',
  });
  return { first, other }[answer];
}
