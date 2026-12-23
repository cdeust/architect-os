// The names of the branches of a delivery (docs/design/orchestration-fable-5-2.md §14, threat T: no option, no path).
import { StepNameSchema } from '@architect-os/contracts';

/** Whether the trial branch is pushed, from yes and no alone: a later attempt waits for the run an earlier one asked. */
export const asksTrial = (facts: {
  /** An earlier attempt of this delivery may have pushed it. */
  readonly again: boolean;
  /** It is on the forge, at this commit. */
  readonly there: boolean;
}): boolean => !(facts.again && facts.there);

/**
 * Whether main still holds the commit of the launcher, from yes and no alone. Others merge while a Build runs, and that
 * stops nothing: only a main that lost this commit does.
 */
export const holdsLauncher = (main: {
  /** The forge names a commit for it. */
  readonly read: boolean;
  /** It is the one of the launcher. */
  readonly same: boolean;
  /** It descends from the one of the launcher. */
  readonly descends: boolean;
}): boolean => main.read && (main.same || main.descends);

/** The branch of a prefix for a name, or undefined when it is not the name of a Step. */
export function trialBranch(prefix: string, name: string): string | undefined {
  return StepNameSchema.safeParse(name).success ? `${prefix}${name}` : undefined;
}
