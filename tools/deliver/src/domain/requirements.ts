// What a target requires of the Step record and of the remote of the delivered commit.

/** Whether the recorded Step outcome satisfies the target requirement (`'any'` accepts every outcome; `'passed'` requires `'passed'`). */
export function outcomeHeld(recorded: string, required: 'passed' | 'any'): boolean {
  return required === 'any' || recorded === 'passed';
}

/** Every required check is in the record and passed there. */
export function checksHeld(
  recorded: readonly { readonly name: string; readonly passed: boolean }[],
  required: readonly string[],
): boolean {
  return required.every((name) => recorded.some((check) => check.name === name && check.passed));
}

/**
 * Whether the effective push addresses of the remote denote exactly `github.com/<repository>`
 * (https, scp-like `git@github.com:`, or ssh `ssh://git@github.com/`, with optional `.git` suffix).
 * Multiple addresses, zero addresses, credentials, or any other host/repository are refused.
 */
export function remoteMatchesRepository(addresses: readonly string[], repository: string): boolean {
  if (addresses.length !== 1) return false;
  const address = addresses[0] as string;
  const bare = address.endsWith('.git') ? address.slice(0, -'.git'.length) : address;
  return (
    bare === `https://github.com/${repository}` ||
    bare === `git@github.com:${repository}` ||
    bare === `ssh://git@github.com/${repository}`
  );
}
