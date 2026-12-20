import { BEHAVIOR_CONTRACT_MAX_BYTES } from '@architect-os/contracts';
import { readBoundedFile } from '@architect-os/sandbox/private-text';

export const INVALID_BEHAVIOR_CONTRACT = 'PLAN_BEHAVIOR_CONTRACT_INVALID';

/** Use the same regular-file, no-follow and stable-size checks as the impact preview. */
export function readBehaviorContract(path: string): unknown {
  const bytes = readBoundedFile(path, BEHAVIOR_CONTRACT_MAX_BYTES, INVALID_BEHAVIOR_CONTRACT, () => true);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
