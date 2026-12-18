import type { SpecAccount, SpecBilling, SpecInvocation, SpecRoute } from '@architect-os/contracts';

/**
 * The port through which the planning host spends a model turn of a Claude account, billed as the host pays (the
 * subscription of Claude Code or the operator's API key, journal 283): `authorize` before any spend of a batch, `invoke`
 * for one request. A reply names the route that served it, the account, the billing and
 * the session it was answered in, as observed by the adapter; the host checks them against the request.
 */
export interface ClaudeModelDispatcher {
  /** How the host pays the turns it serves (`hostBilling`); it serves only the accounts billed so (journal 283). */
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
