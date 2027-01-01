import type { SpecAccount, SpecBilling, SpecRoute } from '@architect-os/contracts';
import type { ClaudeModelDispatcher } from '../domain/dispatcher.js';
import { provedIn } from '@architect-os/sandbox/proved-decisions';

const decide = provedIn('planning_route');

type Provider = SpecRoute['provider'];

/** Routes are fixed by the trusted host. A missing route or exhausted account never falls back to another provider. */
export function providerSessions(
  billing: SpecBilling,
  adapters: Readonly<Partial<Record<Provider, ClaudeModelDispatcher>>>,
): ClaudeModelDispatcher {
  // Take a copy so later changes to a configuration object cannot change the selection of a running step.
  const routes = new Map<Provider, ClaudeModelDispatcher>();
  for (const provider of ['anthropic', 'openai', 'google'] as const) {
    const adapter = adapters[provider];
    if (!adapter) continue;
    if (adapter.billing !== billing || (billing === 'api-grant' && provider !== 'openai'))
      throw Error('SPEC_BILLING_MISMATCH');
    routes.set(provider, adapter);
  }
  async function authorize(account: SpecAccount) {
    const adapter = routes.get(account.route.provider);
    const selected =
      decide('selection', {
        configured: adapter !== undefined,
        billingMatches: account.billing === billing,
        routeMatches: true,
      }) === 'selected';
    const accountReady = selected && (await adapter!.authorize(account));
    return decide('admission', { selected, accountReady }) === 'admitted';
  }

  return {
    billing,
    authorize,
    ...(billing === 'api-grant' && {
      async reserveBatch(turns) {
        const adapter = routes.get('openai');
        if (!adapter?.reserveBatch || turns.some(({ account }) => account.route.provider !== 'openai'))
          throw Error('SPEC_ROUTE_REFUSED');
        return adapter.reserveBatch(turns);
      },
    }),
    async preflight(accounts) {
      // Wait for every probe. A rejection or a missing account leaves no positive authorization.
      const readiness = await Promise.all(
        accounts.map((account) => authorize(account).catch(() => undefined)),
      );
      return readiness.every(Boolean);
    },
    async invoke(invocation, account) {
      const adapter = routes.get(account.route.provider);
      const selection = decide('selection', {
        configured: adapter !== undefined,
        billingMatches: account.billing === billing,
        routeMatches:
          invocation.model === account.route.model &&
          invocation.model_route.model === account.route.model &&
          invocation.model_route.provider === account.route.provider,
      });
      if (selection === 'unsupported') throw Error('SPEC_PROVIDER_UNSUPPORTED');
      if (selection === 'billing_mismatch') throw Error('SPEC_BILLING_MISMATCH');
      const selected = selection === 'selected';
      const accountReady = selected && (await adapter!.authorize(account));
      if (decide('admission', { selected, accountReady }) !== 'admitted') throw Error('SPEC_ROUTE_REFUSED');
      return adapter!.invoke(invocation, account);
    },
  };
}
