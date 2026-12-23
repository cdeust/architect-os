import { readBoundedFile } from '@architect-os/sandbox/private-text';

export const INVALID_BEHAVIOR_CONTRACT = 'PLAN_BEHAVIOR_CONTRACT_INVALID';

/** The same regular-file, no-follow and stable-size checks as the impact preview, whatever the size of the file. */
export function readBehaviorContract(path: string): unknown {
  const bytes = readBoundedFile(path, Infinity, INVALID_BEHAVIOR_CONTRACT, () => true);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
