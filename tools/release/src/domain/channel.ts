// What is live in an environment, and what was live before it (journal, §422). The records are deployments GitHub keeps,
// oldest first. Each is written once its version is live: a record never announces one.
export const ENVIRONMENTS = ['staging', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** `return` puts back the version a rehearsal took away. */
export const REASONS = ['deploy', 'rollback', 'return'] as const;
export type Reason = (typeof REASONS)[number];

export interface Change {
  readonly tag: string;
  readonly reason: Reason;
}

/** The versions up to `tag`, without those that came after it; with it on top when it is not among them. */
export const upTo = (stack: readonly string[], tag: string): string[] =>
  stack.includes(tag) ? stack.slice(0, stack.indexOf(tag) + 1) : [...stack, tag];

/**
 * The versions an environment can go back to, the live one last. A deployment puts its version on top; a rollback takes
 * off what came after the version it went back to. So two rollbacks in a row go two versions back, and the second
 * never returns to the version the first one left.
 */
export function standing(records: readonly Change[]): string[] {
  let stack: string[] = [];
  for (const { tag, reason } of records)
    stack = reason === 'rollback' ? upTo(stack, tag) : [...stack.filter((held) => held !== tag), tag];
  return stack;
}
