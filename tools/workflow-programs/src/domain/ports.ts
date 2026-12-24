// The ports of the programs of the merge chain. Each has an adapter in memory and a real one (src/infrastructure).

export type Method = 'GET' | 'PATCH' | 'POST' | 'PUT';

/**
 * The API of GitHub, with the token of one job: the parsed JSON of a 2xx answer, null for one that has no content, or a
 * PostMergeError, as for an answer of GraphQL (`POST /graphql`) that holds errors. It is a LostAnswer when GitHub did not
 * answer, or refused for now: the call can be made again.
 */
export interface Forge {
  request(method: Method, path: string, body?: unknown): Promise<unknown>;
}

/**
 * `gh attestation verify` on the bytes of a subject, for one certificate identity and one predicate type: the parsed
 * JSON it printed, or a PostMergeError when it refused or printed what is not JSON. It is a LostAnswer when what it
 * verifies with could not be had, or when it did not complete.
 */
export interface AttestationVerifier {
  verify(subject: string, identity: string, predicateType: string): Promise<unknown>;
}

/**
 * One decision of a program of `rattle/` (docs/design/journal/430.md): its answer to facts, each by the name its table
 * gives it, in the order of the table; a ShapeError when no line of the table answers them.
 */
export type Decide = (decision: string, facts: Readonly<Record<string, boolean>>) => string;

/** A line of the log of the step: a notice, or what the program decided. */
export type Log = (line: string) => void;
