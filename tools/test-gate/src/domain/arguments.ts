import type { ReadFailure } from './violation.js';

export type Command =
  | {
      readonly name: 'plan' | 'check' | 'inventory' | 'inventory-check' | 'inventory-project';
      readonly job: string;
    }
  /** Writes the mutation debt registry from the mutation report. */
  | { readonly name: 'debt' }
  /** `debt realign`: puts the entries of the registry back on their text. */
  | { readonly name: 'realign' }
  | { readonly name: 'compare' }
  /** Replays the verdicts of the mutation report in the perimeter and the canary. */
  | { readonly name: 'replay' };

const USAGE =
  'usage : test-gate plan|check|inventory|inventory-check|inventory-project [--job <nom>] | debt [realign|compare] | replay';

/** `plan|check|inventory… [--job <name>]` (the job defaults to linux), `debt [realign|compare]`, or `replay`. */
export function parseArguments(args: readonly string[]): Command | ReadFailure {
  const [name, ...options] = args;
  if (name === 'debt') {
    if (options.length === 0) return { name };
    const [action] = options;
    return options.length === 1 && (action === 'realign' || action === 'compare')
      ? { name: action }
      : { failure: USAGE };
  }
  if (name === 'replay') return options.length === 0 ? { name } : { failure: USAGE };
  switch (name) {
    case 'inventory':
    case 'inventory-project':
    case 'inventory-check':
    case 'plan':
    case 'check':
      break;
    default:
      return { failure: USAGE };
  }
  if (options.length === 0) return { name, job: 'linux' };
  const [flag, job, ...rest] = options;
  if (flag !== '--job' || job === undefined || rest.length > 0) return { failure: USAGE };
  return { name, job };
}
