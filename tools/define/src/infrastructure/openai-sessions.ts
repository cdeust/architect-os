import {
  LONGEST_TIMER_SECONDS,
  MODEL_NAME,
  OPENAI_GRANT_ACCOUNT,
  type SpecAccount,
  type SpecInvocation,
} from '@architect-os/contracts';
import type { ClaudeModelDispatcher } from '../domain/dispatcher.js';
import { provedIn } from '@architect-os/sandbox/proved-decisions';

const decide = provedIn('planning_route');

type TextAnswer = { text: string; model: string; session_id: string };
type TextPrompt = Pick<SpecInvocation, 'model' | 'prompt' | 'effort'>;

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
  ): Promise<TextAnswer>;
  reserveBatch?(
    prompts: readonly TextPrompt[],
    limitSeconds: number,
  ): Promise<readonly (() => Promise<TextAnswer>)[]>;
}

/**
 * The trusted entry selects a fixed funding route independently of the model, prompt and requested account. A request
 * lasts as long as its answer: the host is given the longest time a timer of Node takes.
 */
const sessionsFor =
  (billing: 'subscription' | 'api-grant') =>
  (session: OpenAITextSession): ClaudeModelDispatcher => {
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
      const accountReady = selected && (await session.ready(account.route.model, LONGEST_TIMER_SECONDS));
      return decide('admission', { selected, accountReady }) === 'admitted';
    }
    async function checked(invocation: SpecInvocation, account: SpecAccount) {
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
      return { model, prompt: invocation.prompt, effort: invocation.effort };
    }
    function observed(model: string, answer: TextAnswer) {
      if (
        decide('answer', {
          modelMatches: answer.model === model,
          sessionObserved: /^resp_[a-zA-Z0-9_-]+$/.test(answer.session_id),
          textPresent: Boolean(answer.text.trim()),
        }) !== 'accepted'
      )
        throw Error('SPEC_NATIVE_RECEIPT_REFUSED');
      return {
        text: answer.text,
        route: { provider: 'openai' as const, model: answer.model },
        account: session.account,
        billing,
        session_id: answer.session_id,
      };
    }
    return {
      billing,
      authorize: admitted,
      ...(billing === 'api-grant' && {
        async reserveBatch(turns) {
          if (!session.reserveBatch) throw Error('SPEC_ROUTE_REFUSED');
          const prompts = await Promise.all(
            turns.map(({ invocation, account }) => checked(invocation, account)),
          );
          const reserved = await session.reserveBatch(prompts, LONGEST_TIMER_SECONDS);
          if (reserved.length !== prompts.length || prompts.some((_, i) => typeof reserved[i] !== 'function'))
            throw Error('SPEC_ROUTE_REFUSED');
          return reserved.map((send, index) => async () => observed(prompts[index]!.model, await send()));
        },
      }),
      async invoke(invocation, account) {
        const { model, prompt, effort } = await checked(invocation, account);
        return observed(model, await session.answer(model, prompt, LONGEST_TIMER_SECONDS, effort));
      },
    };
  };

export const openaiSessions = sessionsFor('subscription');
export const openaiGrantSessions = sessionsFor('api-grant');
