// The Forge over the API of GitHub, REST and GraphQL, with Node's fetch (https://docs.github.com/en/rest,
// https://docs.github.com/en/graphql). Its errors name the method, the path and the status, never a header, the token or
// the body of the answer. Whether GitHub refused, or did not answer, is decided by `isSilent` (docs/design/journal/445.md).
import { type Given, isSilent } from '#workflow-programs/domain/answer.js';
import { get, isEmpty, isRecord } from '#workflow-programs/domain/json.js';
import type { Decide, Forge, Method } from '#workflow-programs/domain/ports.js';
import { LostAnswer, PostMergeError } from '#workflow-programs/domain/refusal.js';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export class RestForge implements Forge {
  readonly #token: string;
  readonly #fetch: Fetch;
  readonly #decide: Decide;

  constructor(token: string, fetcher: Fetch, decide: Decide) {
    this.#token = token;
    this.#fetch = fetcher;
    this.#decide = decide;
  }

  async request(method: Method, path: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#token}`,
      Accept: 'application/vnd.github+json',
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const unreadable = new LostAnswer(`GitHub ${method} ${path}: unreadable response`);
    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(`https://api.github.com${path}`, init);
      text = await response.text();
    } catch {
      throw unreadable;
    }
    if (!response.ok) {
      const { status, headers: said } = response;
      // GitHub answers 403 to a call past a limit, and says so in one of these two headers.
      // source: docs.github.com, "Rate limits for the REST API", "Exceeding the rate limit".
      const limited =
        status === 403 && (said.has('retry-after') || said.get('x-ratelimit-remaining') === '0');
      throw this.#stopped({ status, message: text, limited }, `GitHub ${method} ${path}: HTTP ${status}`);
    }
    // "204 No Content": the start of a workflow has nothing to give back.
    if (response.status === 204) return null;
    let answer: unknown;
    try {
      answer = JSON.parse(text) as unknown;
    } catch {
      throw unreadable;
    }
    // GraphQL says what it refuses in a 200, beside what it gives.
    const errors = path === '/graphql' && isRecord(answer) ? get(answer, 'errors') : undefined;
    if (isEmpty(errors)) return answer;
    throw this.#stopped(
      { message: JSON.stringify(errors) },
      `GitHub ${method} ${path}: the answer holds errors`,
    );
  }

  /** What a call ends with when GitHub gave this in the place of the answer. */
  #stopped(given: Given, words: string): PostMergeError {
    return isSilent(given, this.#decide) ? new LostAnswer(words) : new PostMergeError(words);
  }
}
