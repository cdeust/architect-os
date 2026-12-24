// The Forge over the REST API of GitHub, with Node's fetch (https://docs.github.com/en/rest). Its errors name the method,
// the path and the status, never a header, the token or the body of the answer. Whether GitHub answered no, or did not
// answer, is the decision `wait` that `rattle/github_wait` proves (docs/design/journal/431.md, 445.md).
import type { Decide, Forge, Method } from '#workflow-programs/domain/ports.js';
import { LostAnswer, PostMergeError } from '#workflow-programs/domain/refusal.js';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** source: the test of GitHub's own client, @octokit/plugin-throttling 11.0.5 (dist-src/index.js). */
const SECONDARY = /\bsecondary rate\b/i;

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
      const said = `GitHub ${method} ${path}: HTTP ${response.status}`;
      throw this.#isLost(response, text) ? new LostAnswer(said) : new PostMergeError(said);
    }
    // "204 No Content": the start of a workflow has nothing to give back.
    if (response.status === 204) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw unreadable;
    }
  }

  /** Whether the same call may be answered later: GitHub failed, or a limit of its API ended the call. */
  #isLost({ status, headers }: Response, text: string): boolean {
    const answer = this.#decide('wait', {
      answered: true,
      server_error: status >= 500,
      limit: status === 403 || status === 429,
      too_many: status === 429,
      retry_after: headers.has('retry-after'),
      spent: headers.get('x-ratelimit-remaining') === '0',
      names_a_limit: SECONDARY.test(text),
    });
    return answer !== 'never';
  }
}
