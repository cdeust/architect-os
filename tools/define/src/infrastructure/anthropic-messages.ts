import type { SpecAccount } from '@architect-os/contracts';
import {
  specMessagesProxy,
  type SpecAccessToken,
  type SpecMessageRefusal,
  type SpecTurnObserver,
} from '@architect-os/sandbox';
import type { ClaudeModelDispatcher, SpecTurnContext } from '../domain/dispatcher.js';

export interface AnthropicMessagesOptions {
  readonly account: string;
  readonly accessToken: SpecAccessToken;
  readonly maxTokens: number;
  readonly limitSeconds: number;
  readonly onRefusal?: (code: SpecMessageRefusal) => void;
  readonly beginTurn?: (turn: SpecTurnContext & { model: string }) => SpecTurnObserver;
}

/**
 * The trusted job chooses one account and the per-turn limits. The driver owns durable reservations
 * across all routes on that account. Node timers above 2,147,483,647 ms would fire after 1 ms (§356).
 */
export function anthropicMessages(
  { account, accessToken, maxTokens, limitSeconds, onRefusal, beginTurn }: AnthropicMessagesOptions,
  transport?: typeof fetch,
): ClaudeModelDispatcher {
  if (
    !account.trim() ||
    !Number.isSafeInteger(maxTokens) ||
    maxTokens < 1 ||
    !Number.isSafeInteger(limitSeconds) ||
    limitSeconds < 1 ||
    limitSeconds > Math.floor(2_147_483_647 / 1000)
  )
    throw Error('SPEC_MESSAGES_SETTINGS_INVALID');
  const send = specMessagesProxy(accessToken, transport, onRefusal);
  const billing = 'federated';
  const allowed = (role: SpecAccount) =>
    role.account === account && role.billing === billing && role.route.provider === 'anthropic';
  return {
    billing,
    authorize: async (role) => allowed(role),
    async invoke(invocation, role, context) {
      if (
        !allowed(role) ||
        invocation.model_route.provider !== role.route.provider ||
        invocation.model_route.model !== role.route.model ||
        invocation.model !== role.route.model
      )
        throw Error('SPEC_MESSAGES_ROUTE_REFUSED');
      if (beginTurn && !context) throw Error('SPEC_TURN_CONTEXT_REQUIRED');
      const { text, model, session_id } = await send(
        invocation,
        maxTokens,
        AbortSignal.timeout(limitSeconds * 1000),
        beginTurn?.({ ...context!, model: role.route.model }),
      );
      return { text, route: { provider: 'anthropic', model }, account, billing, session_id };
    },
  };
}
