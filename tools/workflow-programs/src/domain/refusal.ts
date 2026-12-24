// The two ways a program of the merge chain stops (docs/design/journal/407.md). A refusal says why it does not act, and
// is a wait when its words start with one of the waiting words of the program that raised it; an answer of GitHub, of
// the verifier or of the environment that has not the form a program reads is a failure, never a wait.

/** A refusal to act; a wait when its words start with one of the waiting words of the program that raised it. */
export class PostMergeError extends Error {}

/**
 * GitHub did not answer, or refused for now (domain/answer.ts): it was not reached, it failed, a limit of its API ended
 * the call, main moved under a merge. The decision is taken again by a new run. Every other error is settled: a new run
 * would come to the same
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

/**
 * What kept the pull requests of one commit from their merge, each by its number: what is wrong with one says nothing of
 * the others, and only once none is merged does it end the program (docs/design/journal/445.md).
 */
export class Held {
  readonly #waiting: readonly string[];
  readonly #errors: (readonly [number: number, error: unknown])[] = [];

  /** `waiting` are the words that the waits of the program start with. */
  constructor(waiting: readonly string[]) {
    this.#waiting = waiting;
  }

  add(number: number, error: unknown): void {
    this.#errors.push([number, error]);
  }

  /** One error for all: an answer that was lost asks for a new run, a refusal is red, and waits alone are a wait. */
  end(): unknown {
    const isLost = ([, error]: readonly [number, unknown]): boolean => error instanceof LostAnswer;
    const isRefused = ([, error]: readonly [number, unknown]): boolean => !isWait(error, this.#waiting);
    const lost = this.#errors.filter(isLost);
    const refused = this.#errors.filter(isRefused);
    const [first] = this.#errors.map(([, error]) => error);
    if (this.#errors.length === 1) return first;
    const words = (errors: typeof lost): string =>
      errors.map(([number, error]) => `#${number}: ${said(error)}`).join('; ');
    if (lost.length > 0) return new LostAnswer(words(lost));
    if (refused.length > 0) return new PostMergeError(words(refused));
    return new PostMergeError(`${String(this.#waiting[0])} ${words(this.#errors)}`);
  }
}
