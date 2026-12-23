// The free space of a filesystem, as the receipt of a run records it. Integer arithmetic only: the counts are `bigint`,
// never added across filesystems. No amount is asked for: how much a run will write is not known when it starts, and a
// number chosen beforehand refused runs that had room (docs/design/journal/427.md).

/**
 * One sample of a filesystem, as the port reads it: the blocks available to an unprivileged caller, and their unit, with
 * the identity of the directory the port found at the path while it measured (the admission compares it with the root
 * it inspected, and refuses a sample of another directory).
 */
export interface SpaceSample {
  /** The device of the directory sampled. */
  readonly device: bigint;
  /** Its inode. */
  readonly inode: bigint;
  readonly availableBlocks: bigint;
  readonly blockSize: bigint;
}

/** What the admission records of one filesystem at its start. */
export interface Observation {
  readonly device: bigint;
  readonly availableBytes: bigint;
}

/** The bytes of a sample; none when its unit is not positive or its count negative: such a sample proves nothing. */
export function observe(sample: SpaceSample): Observation | undefined {
  if (sample.blockSize <= 0n || sample.availableBlocks < 0n) return undefined;
  return { device: sample.device, availableBytes: sample.availableBlocks * sample.blockSize };
}
