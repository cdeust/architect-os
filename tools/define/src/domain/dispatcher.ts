import type { SpecAccount, SpecBilling, SpecInvocation, SpecRoute } from '@architect-os/contracts';

/**
 * The planning host authorizes the entire batch before reserving quota. Each invocation returns the
 * observed model and session (the message ID for a stateless Messages call), account and host billing.
 */
export interface ClaudeModelDispatcher {
  readonly billing: SpecBilling;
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
