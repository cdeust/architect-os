import {
  MODEL_NAME,
  OPENAI_GRANT_ACCOUNT,
  specReceipt,
  type SpecAccount,
  type SpecInvocation,
} from '@architect-os/contracts';
import type { ClaudeModelDispatcher } from '../domain/dispatcher.js';
import { provedIn } from '@architect-os/sandbox/proved-decisions';

const decide = provedIn('planning_route');

export interface OpenAITextSession {
  // This is the account label admitted by the host, never supplied by a model or untrusted artifact.
  readonly account: string;
  ready(model: string, limitSeconds: number): Promise<boolean>;
  /** Provider observation, not the requested model or a host-generated session identifier. */
  answer(
    model: string,
    prompt: string,
    limitSeconds: number,
    effort?: SpecInvocation['effort'],
  ): Promise<{ text: string; model: string; session_id: string }>;
}

/** The trusted entry selects a fixed funding route independently of the model, prompt and requested account. */
const sessionsFor =
  (billing: 'subscription' | 'api-grant') =>
  (session: OpenAITextSession) =>
  (limitSeconds: number): ClaudeModelDispatcher => {
    if ((session.account === OPENAI_GRANT_ACCOUNT) !== (billing === 'api-grant'))
      throw Error('SPEC_BILLING_MISMATCH');
    async function admitted(account: SpecAccount) {
      const selected =
        decide('account', {
          providerMatches: account.route.provider === 'openai',
          accountMatches: account.account === session.account,
          billingMatches: account.billing === billing,
          modelNamed: MODEL_NAME.test(account.route.model),
        }) === 'eligible';
      const accountReady = selected && (await session.ready(account.route.model, limitSeconds));
      return decide('admission', { selected, accountReady }) === 'admitted';
    }
    return {
      billing,
      authorize: admitted,
      async invoke(invocation, account) {
        const model = account.route.model;
        if (!(await admitted(account))) throw Error('SPEC_ROUTE_REFUSED');
        if (
          decide('selection', {
            configured: account.route.provider === 'openai',
            billingMatches: account.billing === billing,
            routeMatches:
              account.account === session.account &&
              account.route.model === model &&
              invocation.model === model &&
              invocation.model_route.model === model &&
              invocation.model_route.provider === 'openai',
          }) !== 'selected'
        )
          throw Error('SPEC_ROUTE_REFUSED');
        const answer = await session.answer(model, invocation.prompt, limitSeconds, invocation.effort);
        if (
          decide('answer', {
            modelMatches: answer.model === model,
            sessionObserved:
              /^resp_[a-zA-Z0-9_-]+$/.test(answer.session_id) &&
              specReceipt.shape.session_id.safeParse(answer.session_id).success,
            textPresent: Boolean(answer.text.trim()),
          }) !== 'accepted'
        )
          throw Error('SPEC_NATIVE_RECEIPT_REFUSED');
        return {
          text: answer.text,
          route: { provider: 'openai', model: answer.model },
          account: session.account,
          billing,
          session_id: answer.session_id,
        };
      },
    };
  };

export const openaiSessions = sessionsFor('subscription');
export const openaiGrantSessions = sessionsFor('api-grant');
