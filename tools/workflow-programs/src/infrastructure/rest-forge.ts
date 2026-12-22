// The Forge over the REST API of GitHub, with Node's fetch (https://docs.github.com/en/rest). Its errors name the method,
// the path and the status, never a header, the token or the body of the answer.
import type { Forge } from '#workflow-programs/domain/ports.js';
import { PostMergeError } from '#workflow-programs/domain/refusal.js';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export class RestForge implements Forge {
  readonly #token: string;
  readonly #fetch: Fetch;

  constructor(token: string, fetcher: Fetch) {
    this.#token = token;
    this.#fetch = fetcher;
  }

  async request(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#token}`,
      Accept: 'application/vnd.github+json',
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const unreadable = new PostMergeError(`GitHub ${method} ${path}: unreadable response`);
    let response: Response;
    try {
      response = await this.#fetch(`https://api.github.com${path}`, init);
    } catch {
      throw unreadable;
    }
    if (!response.ok) throw new PostMergeError(`GitHub ${method} ${path}: HTTP ${response.status}`);
    try {
      return JSON.parse(await response.text()) as unknown;
    } catch {
      throw unreadable;
    }
  }
}
