import type { ReadFailure } from './violation.js';

export type Command =
  | { readonly name: 'plan' | 'check'; readonly job: string }
  /** Writes the mutation debt registry from the mutation report. */
  | { readonly name: 'debt' }
  /** `debt realign`: puts the entries of the registry back on their text. */
  | { readonly name: 'realign' }
  /** Prepares the first run of the suite, for Stryker; `mutants` then judges those of the change from what it recorded. */
  | { readonly name: 'first-run' }
  | { readonly name: 'mutants' };

const USAGE = 'usage : test-gate plan|check [--job <nom>] | first-run | mutants | debt [realign]';

/** `plan|check [--job <name>]` (the job defaults to linux), `first-run`, `mutants`, or `debt [realign]`. */
export function parseArguments(args: readonly string[]): Command | ReadFailure {
  const [name, ...options] = args;
  if (name === 'debt') {
    if (options.length === 0) return { name };
    const [action] = options;
    return options.length === 1 && action === 'realign' ? { name: action } : { failure: USAGE };
  }
  if (name === 'first-run' || name === 'mutants') return options.length === 0 ? { name } : { failure: USAGE };
  if (name !== 'plan' && name !== 'check') return { failure: USAGE };
  if (options.length === 0) return { name, job: 'linux' };
  const [flag, job, ...rest] = options;
  if (flag !== '--job' || job === undefined || rest.length > 0) return { failure: USAGE };
  return { name, job };
}
