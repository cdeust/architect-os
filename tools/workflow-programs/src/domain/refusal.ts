// The two ways a program of the merge chain stops (docs/design/journal/407.md). A refusal says why it does not act, and
// is a wait when its words start with one of the waiting words of the program that raised it; an answer of GitHub, of
// the verifier or of the environment that has not the form a program reads is a failure, never a wait.

/** A refusal to act; a wait when its words start with one of the waiting words of the program that raised it. */
export class PostMergeError extends Error {}

/**
 * GitHub did not answer: it was not reached, it failed, or a limit of its API ended the call. Nothing was refused, so the
 * decision is taken again by a new run. Every other error is settled: a new run would come to the same
 * (docs/design/journal/445.md).
 */
export class LostAnswer extends PostMergeError {}

/** An answer whose form the program does not read: a field of something that is not an object, a missing key. */
export class ShapeError extends Error {}

/** What an adapter of `Decide` says of a question that no line of its decisions answers: a failure, never an answer. */
export const unanswered = (decision: string, facts: Readonly<Record<string, boolean>>): ShapeError =>
  new ShapeError(`no table answers ${decision}: ${[...Object.keys(facts), 'answer'].join(' ')}`);

/** The refusal `message` unless `condition` holds. */
export function demand(condition: boolean, message: string): asserts condition {
  if (!condition) throw new PostMergeError(message);
}

/** Whether a refusal is one of the waits of a program: its words start with one of `waiting`. */
export const isWait = (error: unknown, waiting: readonly string[]): boolean =>
  error instanceof PostMergeError &&
  !(error instanceof LostAnswer) &&
  waiting.some((word) => error.message.startsWith(word));

/** What a program prints of an error it did not foresee: its message, never a stack. */
export const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
