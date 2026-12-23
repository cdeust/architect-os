/**
 * Port CodeGraph (journal §274, step 5; §276): the files of a repository as the code graph of Codebase holds them. The
 * host launches Codebase itself; Spec never calls it and Codebase never calls Spec. A failure is a value with a named
 * code, never an exception across the port.
 */

/** The binary that answered, as the host identified it before the launch: its version and the SHA-256 it compared. */
export interface CodeGraphProducer {
  readonly version: string;
  readonly binary_sha256: string;
}

/** The relative paths of every `File` node of the graph, sorted, with the binary that produced them. */
export interface CodeGraphFiles {
  readonly files: readonly string[];
  readonly producer: CodeGraphProducer;
}

export type CodeGraphErrorCode =
  /** The binary is absent, or its SHA-256 or version differs from the committed pin: nothing was launched. */
  | 'CODE_GRAPH_UNPINNED'
  /** The sandbox refused to start, or the process ended before it answered. */
  | 'CODE_GRAPH_UNAVAILABLE'
  /** The process answered outside the protocol, with an error, or with a shape the host does not accept. */
  | 'CODE_GRAPH_INVALID'
  /** The operator interrupted the reading (SIGINT, SIGTERM, SIGHUP): the sandbox was stopped, the graph folder removed. */
  | 'CODE_GRAPH_INTERRUPTED';

/**
 * What the reading could not release after it: the sandbox did not stop, or its private graph folder could not be
 * removed. It is added to the result and never replaces it: the files read stay true, the failure stays named.
 */
export interface CodeGraphLeftover {
  readonly code: 'CODE_GRAPH_LEFTOVER';
  readonly message: string;
}

export type CodeGraphResult<T = CodeGraphFiles> = (
  | { readonly status: 'ok'; readonly graph: T }
  | {
      readonly status: 'failed';
      readonly error: { readonly code: CodeGraphErrorCode; readonly message: string };
    }
) & { readonly leftover?: CodeGraphLeftover };

export interface CodeGraph {
  /**
   * `repo`: the absolute path of the repository to read; it is never written. `interruption`: once aborted, the reading
   * stops, releases what it holds and answers CODE_GRAPH_INTERRUPTED, naming the reason of the abort.
   */
  files(repo: string, interruption?: AbortSignal): Promise<CodeGraphResult>;
}

export const codeGraphFailure = (code: CodeGraphErrorCode, message: string): CodeGraphResult<never> => ({
  status: 'failed',
  error: { code, message },
});

/**
 * The order of the files of a graph: by their UTF-8 bytes, as Codebase compares the strings of `ORDER BY`. It differs from
 * the UTF-16 order of `Array.prototype.sort` when a name holds a character beyond U+FFFF.
 */
export const byUtf8 = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** What an aborted interruption says: its reason, the signal for the command. */
export const interruptedBy = (interruption: AbortSignal): string =>
  `interrupted by ${String(interruption.reason)}`;

/** The answer to a reading whose interruption was aborted. */
export const interrupted = (interruption: AbortSignal): CodeGraphResult<never> =>
  codeGraphFailure('CODE_GRAPH_INTERRUPTED', interruptedBy(interruption));
