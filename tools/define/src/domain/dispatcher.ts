import type { SpecAccount, SpecBilling, SpecInvocation, SpecRoute } from '@architect-os/contracts';

/**
 * The planning host authorizes the entire batch before reserving quota. Each invocation returns the
 * observed model and session, account and host billing.
 */
export interface ClaudeModelDispatcher {
  readonly billing: SpecBilling;
  /** A composed host may preflight every declared role before the producer spends the first turn. */
  preflight?(accounts: readonly SpecAccount[]): Promise<boolean>;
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
