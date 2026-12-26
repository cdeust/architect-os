// What a target requires of the Step record and of the remote of the delivered commit.

/**
 * Whether the recorded Step outcome satisfies the target requirement: `'passed'` requires `'passed'`, and `'any'` accepts a
 * refused Step too. A Step one of whose checks established nothing was not judged: no target can accept it.
 */
export function outcomeHeld(recorded: string, required: 'passed' | 'any'): boolean {
  return recorded === 'passed' || (required === 'any' && recorded === 'refused');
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
  const bare = bareAddress(addresses);
  return (
    bare === httpsAddress(repository) ||
    bare === `git@github.com:${repository}` ||
    bare === `ssh://git@github.com/${repository}`
  );
}

/**
 * Whether the one effective push address is the https address of the repository: the only one over which git
 * authenticates with a token of the forge. An ssh address pushes with a key of the operator, whatever token the
 * client of the forge holds (docs/design/journal/213.md).
 */
export function remoteIsHttps(addresses: readonly string[], repository: string): boolean {
  return bareAddress(addresses) === httpsAddress(repository);
}

/** The account the forge answers for a GitHub App: its name, then `[bot]`, which no account of a person can end with. */
export function applicationAccount(app: string): string {
  return `${app}[bot]`;
}

/** The https address of a repository of the forge, without the optional `.git`. */
export function httpsAddress(repository: string): string {
  return `https://github.com/${repository}`;
}

/** The one address, without its optional `.git`; undefined when there is none, or more than one. */
function bareAddress(addresses: readonly string[]): string | undefined {
  if (addresses.length !== 1) return undefined;
  const address = addresses[0] as string;
  return address.endsWith('.git') ? address.slice(0, -'.git'.length) : address;
}
