import type { SpecAccount, SpecBilling, SpecInvocation } from '@architect-os/contracts';
import type { SubscriptionModelDispatcher } from '../domain/dispatcher.js';

/** One recorded answer: the text, the model that served it, the session it was answered in. */
export interface RecordedAnswer {
  readonly text: string;
  readonly model: string;
  readonly session_id: string;
}

/**
 * The in-memory dispatcher: the answers given, in order, one per request, as a Claude account of the host's billing
 * would serve them. It authorizes the same accounts as the real one (`claudeSessions`), and refuses a request when no
 * answer is left.
 */
export function recordedAnswers(
  answers: readonly RecordedAnswer[],
  billing: SpecBilling,
): SubscriptionModelDispatcher & {
  readonly requests: SpecInvocation[];
} {
  const requests: SpecInvocation[] = [];
  return {
    requests,
    billing,
    authorize: async (account: SpecAccount) =>
      account.route.provider === 'anthropic' && account.billing === billing,
    async invoke(invocation: SpecInvocation, account: SpecAccount) {
      if (account.route.provider !== 'anthropic') throw Error('SPEC_PROVIDER_UNSUPPORTED');
      if (account.billing !== billing) throw Error('SPEC_BILLING_MISMATCH');
      const answer = answers[requests.length];
      if (answer === undefined) throw Error('SPEC_SESSION_REFUSED');
      requests.push(invocation);
      return {
        text: answer.text,
        route: { provider: 'anthropic' as const, model: answer.model },
        account: account.account,
        billing,
        session_id: answer.session_id,
      };
    },
  };
}
