import { measureSession } from '@architect-os/sandbox/measure';
import { SESSION_ARGUMENTS, type StepSession } from '@architect-os/sandbox/step-tool';
import type { SpecAccount, SpecBilling, SpecInvocation } from '@architect-os/contracts';
import type { SubscriptionModelDispatcher } from '../domain/dispatcher.js';

/**
 * What a `claude -p --verbose --output-format stream-json` stream names: the models of the API's answers
 * (`message.model`, which only the assistant events carry; not `modelUsage`, which also counts the client's auxiliary
 * calls) and the sessions its events carry (`session_id`, SDK 0.3.326 sdk.d.ts: SDKSystemMessage, SDKResultSuccess).
 */
function observed(stream: string) {
  const models = new Set<string>();
  const sessions = new Set<string>();
  for (const line of stream.split('\n')) {
    let event: { session_id?: unknown; message?: { model?: unknown } };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const model = event.message?.model;
    if (typeof model === 'string') models.add(model);
    if (typeof event.session_id === 'string') sessions.add(event.session_id);
  }
  return { models: [...models], sessions: [...sessions] };
}

/**
 * The real dispatcher: each model request of Spec is one Claude Code session under srt, through the tool `spec.json`
 * (profile `reviewer`, the host auth proxy, the launcher prompt `prompts/spec.md`), started as every session of the
 * launcher is (`codeToolSession`). The model and effort are those of the request, the prompt goes on stdin, the bound
 * is the operator's `session_limit_seconds`. The reply is the session's result; the served model and the session are
 * those the stream names, one each, never taken from the request. Only a Claude account billed as the host pays its
 * sessions is served: `billing` is the host's (`hostBilling`), the one the proxy of each session holds the credential
 * of; an account billed otherwise is refused before any session (`SPEC_BILLING_MISMATCH`, journal 283).
 */
export const claudeSessions =
  (session: StepSession, billing: SpecBilling) =>
  (limitSeconds: number): SubscriptionModelDispatcher => ({
    billing,
    authorize: async (account: SpecAccount) =>
      account.route.provider === 'anthropic' && account.billing === billing,
    async invoke(invocation: SpecInvocation, account: SpecAccount) {
      if (account.route.provider !== 'anthropic') throw Error('SPEC_PROVIDER_UNSUPPORTED');
      if (account.billing !== billing) throw Error('SPEC_BILLING_MISMATCH');
      const argv = [...SESSION_ARGUMENTS, '--model', invocation.model];
      if (invocation.effort !== undefined) argv.push('--effort', invocation.effort);
      const chunks: Buffer[] = [];
      const { exitCode, stopped } = await session(
        'spec.json',
        argv,
        invocation.prompt,
        limitSeconds,
        (chunk) => chunks.push(Buffer.from(chunk)),
      );
      const stream = Buffer.concat(chunks).toString();
      const { models, sessions } = observed(stream);
      const measure = measureSession(stream);
      if (exitCode !== 0 || stopped || !measure.completed) throw Error('SPEC_SESSION_REFUSED');
      const [model] = models;
      if (model === undefined || models.length > 1) throw Error('SPEC_SERVED_MODEL_UNOBSERVED');
      const [session_id] = sessions;
      if (session_id === undefined || sessions.length > 1) throw Error('SPEC_SESSION_UNOBSERVED');
      return {
        text: measure.report,
        route: { provider: 'anthropic' as const, model },
        account: account.account,
        billing,
        session_id,
      };
    },
  });
