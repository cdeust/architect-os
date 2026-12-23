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

/**
 * What the parts of the scenarios of one mutant say together. One part that detects it is enough, since its scenarios
 * pass on the original: what another part could not prove changes nothing to that. Without one, a part that proves
 * nothing leaves the mutant unproven. It passes only when every part passes, so when every scenario does.
 */
export function conclude(findings: readonly Finding[]): Finding {
  return (
    findings.find(({ outcome }) => outcome === 'detected') ??
    findings.find(({ outcome }) => outcome === 'unproven') ?? { outcome: 'passes' }
  );
}
