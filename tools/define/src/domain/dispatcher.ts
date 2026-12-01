import type { SpecAccount, SpecInvocation, SpecRoute } from '@architect-os/contracts';

/**
 * The port through which the planning host spends a model turn of a subscription account: `authorize` before any
 * spend of a batch, `invoke` for one request. A reply names the route that served it, the account, the billing and
 * the session it was answered in, as observed by the adapter; the host checks them against the request.
 */
export interface SubscriptionModelDispatcher {
  authorize(account: SpecAccount): Promise<boolean>;
  invoke(
    invocation: SpecInvocation,
    account: SpecAccount,
  ): Promise<{
    text: string;
    route: SpecRoute;
    account: string;
    billing: 'subscription';
    session_id: string;
  }>;
}
