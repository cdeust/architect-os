// The Forge in memory: answers keyed by `METHOD path`, each call recorded as `[method, path, body]`. An answer
// `{ "(http status)": n }` is the refusal the REST adapter gives for that status; `{ "(in turn)": [a, b] }` answers a
// at the first call of its key, b at the next and every later one; a call it does not answer fails.
import { isRecord } from '#workflow-programs/domain/json.js';
import type { Forge } from '#workflow-programs/domain/ports.js';
import { PostMergeError } from '#workflow-programs/domain/refusal.js';

export type Call = readonly [method: string, path: string, body: unknown];

export class MemoryForge implements Forge {
  readonly calls: Call[] = [];
  readonly #answers: ReadonlyMap<string, unknown>;
  readonly #turns = new Map<string, number>();

  constructor(answers: Readonly<Record<string, unknown>>) {
    this.#answers = new Map(Object.entries(answers));
  }

  request(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<unknown> {
    this.calls.push([method, path, body ?? null]);
    const key = `${method} ${path}`;
    if (!this.#answers.has(key))
      return Promise.reject(new PostMergeError(`the forge in memory answers no ${key}`));
    const answer = this.#inTurn(key, this.#answers.get(key));
    if (isRecord(answer) && Object.hasOwn(answer, '(http status)')) {
      return Promise.reject(
        new PostMergeError(`GitHub ${method} ${path}: HTTP ${String(answer['(http status)'])}`),
      );
    }
    return Promise.resolve(structuredClone(answer));
  }

  #inTurn(key: string, answer: unknown): unknown {
    if (!isRecord(answer) || !Object.hasOwn(answer, '(in turn)')) return answer;
    const turns = answer['(in turn)'] as readonly unknown[];
    const turn = this.#turns.get(key) ?? 0;
    this.#turns.set(key, turn + 1);
    return turns[Math.min(turn, turns.length - 1)];
  }
}
