// The names of the branches of a delivery (docs/design/orchestration-fable-5-2.md §14, threat T: no option, no path).
import { StepNameSchema } from '@architect-os/contracts';

/** The branch of a prefix for a name, or undefined when it is not the name of a Step. */
export function trialBranch(prefix: string, name: string): string | undefined {
  return StepNameSchema.safeParse(name).success ? `${prefix}${name}` : undefined;
}
