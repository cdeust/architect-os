/**
 * What a task token may spend (docs/design/platform-v3-srt.md, §2, Broker, « Borne d'un jeton »): a fuse against the
 * abuse of a credential (threat D), never a management of the cost (decision 11): a closed list of models, a ceiling on
 * `max_tokens`, a number of requests per token. The values are data, in `broker.json`.
 */
export interface SpendBounds {
  /** The models a token may ask for, by their exact identifier. */
  readonly models: readonly string[];
  /** The ceiling of `max_tokens` in one request. */
  readonly maxTokens: number;
  /**
   * The requests a token may send upstream, for its whole life, revocations and grants again included. A request the
   * relay replays with a key read again, after an upstream 401, is one request.
   */
  readonly requestsPerToken: number;
  /** The routes whose body carries no `max_tokens` (count_tokens), as regular expressions on the path and the query. */
  readonly routesWithoutMaxTokens: readonly string[];
}

/**
 * The codes of a refusal, stable: the end of the message of the 403, and the `error_type` of the usage record of the
 * task. Nothing maps them yet to the error code of a `Result`: a worker that does is `next` (journal §141).
 */
export type BoundRefusal =
  | 'MODEL_NOT_ALLOWED'
  | 'MAX_TOKENS_MISSING'
  | 'MAX_TOKENS_INVALID'
  | 'MAX_TOKENS_ABOVE_CEILING'
  | 'TOKEN_BUDGET_SPENT';

/**
 * The bound of one request, on its body as the policy admitted it: an object, each field once at its root. The model and
 * the ceiling are read at the root only, where the API reads them; a `model` in `metadata` or in a message selects
 * nothing upstream. A `max_tokens` is a whole number from 1 to the ceiling, on every route that receives one.
 */
export class SpendBound {
  private readonly withoutMaxTokens: readonly RegExp[];

  constructor(private readonly bounds: SpendBounds) {
    this.withoutMaxTokens = bounds.routesWithoutMaxTokens.map((route) => new RegExp(route));
  }

  refusalOf(path: string, body: Readonly<Record<string, unknown>>): BoundRefusal | null {
    // A value that is not a string is in no list of strings: `includes` compares without converting.
    if (!this.bounds.models.includes(body['model'] as string)) return 'MODEL_NOT_ALLOWED';
    const maxTokens = body['max_tokens'];
    if (maxTokens === undefined)
      return this.withoutMaxTokens.some((route) => route.test(path)) ? null : 'MAX_TOKENS_MISSING';
    if (!Number.isInteger(maxTokens) || (maxTokens as number) < 1) return 'MAX_TOKENS_INVALID';
    return (maxTokens as number) > this.bounds.maxTokens ? 'MAX_TOKENS_ABOVE_CEILING' : null;
  }
}

/**
 * The requests each token has sent upstream, one per request of its client: the relay asks the bound once, and a replay
 * after an upstream 401 takes nothing more. The count of a token outlives its revocation: the gateway revokes every
 * token while data is down and grants the same ones again at its return (gateway/src/application/usage-forwarder.ts),
 * and a count reset there would give a fresh budget at each outage. It lives in the memory of the broker, as the
 * tokens do: a broker that ends ends the gateway (gateway/src/main.ts), and every token with it; no token outlives the
 * process that counts it. One number per token granted since the broker started.
 */
export class RequestCounts {
  private readonly sent = new Map<string, number>();

  constructor(private readonly limit: number) {}

  /** Takes one request of the token's budget, or answers false when the budget is spent; check and count in one turn. */
  take(token: string): boolean {
    const sent = this.sent.get(token) ?? 0;
    if (sent >= this.limit) return false;
    this.sent.set(token, sent + 1);
    return true;
  }
}
