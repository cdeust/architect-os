import type { BoundRefusal, RequestCounts, SpendBound } from '../domain/bounds.js';
import type { TaskGrant, TokenTable } from '../domain/tokens.js';

/** The two calls of the gateway, and the two questions of the relay: what is this key worth, and may it spend this? */
export class BrokerService {
  constructor(
    private readonly tokens: TokenTable,
    private readonly bound: SpendBound,
    private readonly counts: RequestCounts,
  ) {}

  grant(input: { token: string; task: string; parent?: string }): void {
    const { token, ...grant } = input;
    this.tokens.grant(token, grant);
  }

  revoke(token: string): boolean {
    return this.tokens.revoke(token);
  }

  authorize(key: string): TaskGrant | null {
    return this.tokens.resolve(key);
  }

  /**
   * The bound of a request of an authorized key: its model and its ceiling first, then one request of its budget. A
   * request refused for its body takes nothing of the budget: it never leaves.
   */
  admit(key: string, path: string, body: Readonly<Record<string, unknown>>): BoundRefusal | null {
    const refusal = this.bound.refusalOf(path, body);
    if (refusal !== null) return refusal;
    return this.counts.take(key) ? null : 'TOKEN_BUDGET_SPENT';
  }
}
