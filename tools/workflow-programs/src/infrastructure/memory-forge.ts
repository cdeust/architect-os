// The Forge in memory: answers keyed by `METHOD path`, each call recorded as `[method, path, body]`. An answer
// `{ "(http status)": n }` is the refusal the REST adapter gives for that status, a lost answer from 500 on, or when it
// has `"(for now)": true`;
// `{ "(in turn)": [a, b] }` answers a at the first call of its key, b at the next and every later one;
// `{ "(until)": [call, a, b] }` answers a until that call is made, b after it; a call it does not answer fails.
import { isRecord } from '#workflow-programs/domain/json.js';
import type { Forge, Method } from '#workflow-programs/domain/ports.js';
import { LostAnswer, PostMergeError } from '#workflow-programs/domain/refusal.js';

export type Call = readonly [method: string, path: string, body: unknown];

export class MemoryForge implements Forge {
  readonly calls: Call[] = [];
  readonly #answers: ReadonlyMap<string, unknown>;
  readonly #turns = new Map<string, number>();

  constructor(answers: Readonly<Record<string, unknown>>) {
    this.#answers = new Map(Object.entries(answers));
  }

  request(method: Method, path: string, body?: unknown): Promise<unknown> {
    this.calls.push([method, path, body ?? null]);
    const key = `${method} ${path}`;
    if (!this.#answers.has(key))
      return Promise.reject(new PostMergeError(`the forge in memory answers no ${key}`));
    const answer = this.#inTime(key, this.#answers.get(key));
    if (isRecord(answer) && Object.hasOwn(answer, '(http status)')) {
      const status = answer['(http status)'] as number;
      const said = `GitHub ${method} ${path}: HTTP ${status}`;
      const isLost = status >= 500 || answer['(for now)'] === true;
      return Promise.reject(isLost ? new LostAnswer(said) : new PostMergeError(said));
    }
    return Promise.resolve(structuredClone(answer));
  }

  #inTime(key: string, answer: unknown): unknown {
    if (!isRecord(answer)) return answer;
    if (Object.hasOwn(answer, '(until)')) {
      const [call, before, after] = answer['(until)'] as readonly unknown[];
      return this.calls.some(([method, path]) => `${method} ${path}` === call) ? after : before;
    }
    if (!Object.hasOwn(answer, '(in turn)')) return answer;
    const turns = answer['(in turn)'] as readonly unknown[];
    const turn = this.#turns.get(key) ?? 0;
    this.#turns.set(key, turn + 1);
    return turns[Math.min(turn, turns.length - 1)];
  }
}
