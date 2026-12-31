// The step a branch of the loop is for: what follows the prefix, when it is the name of a step.
import { isStepName } from '@architect-os/sandbox/step-record';

export function stepOfBranch(branch: string, prefix: string): string | undefined {
  const name = branch.slice(prefix.length);
  return branch.startsWith(prefix) && isStepName(name) ? name : undefined;
}
