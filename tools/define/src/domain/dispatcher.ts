import type { SpecAccount, SpecBilling, SpecInvocation, SpecRoute } from '@architect-os/contracts';

export type PlannedTurn = { readonly invocation: SpecInvocation; readonly account: SpecAccount };
export type ReservedTurn = () => ReturnType<ClaudeModelDispatcher['invoke']>;

/**
 * The planning host authorizes the entire batch before reserving quota. Each invocation returns the
 * observed model and session, account and host billing.
 */
export interface ClaudeModelDispatcher {
  readonly billing: SpecBilling;
  /** A composed host may preflight every declared role before the producer spends the first turn. */
  preflight?(accounts: readonly SpecAccount[]): Promise<boolean>;
  /** A grant can be reserved only for all the exact prompts. Dispatch follows the durable host save. */
  reserveBatch?(turns: readonly PlannedTurn[]): Promise<readonly ReservedTurn[]>;
  authorize(account: SpecAccount): Promise<boolean>;
  invoke(
    invocation: SpecInvocation,
    account: SpecAccount,
  ): Promise<{
    text: string;
    route: SpecRoute;
    account: string;
    billing: SpecBilling;
    session_id: string;
  }>;
}
