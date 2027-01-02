import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { MODEL_NAME } from '@architect-os/contracts';
import { installedAccountHost } from './host-settings.js';
import { storedAccount } from './openai-keychain.js';
import { readPrivateText } from './private-text.js';
import { privateStateDirectory } from './state-journal.js';
import { responsesText } from './responses-text.js';
import { usageJournal } from './tool.js';

const promptText = z.string().trim().min(1);
const planningChecksSchema = z.strictObject({
  heading: promptText,
  apiResults: promptText,
  beforePublication: promptText,
});

/** Both parts belong to the trusted launcher. Claude and hosted planning use the base prompt alone. */
export function planningInstructions(launcher: string): string {
  const decoder = new TextDecoder(undefined, { fatal: true });
  const read = (file: string) => decoder.decode(readFileSync(join(launcher, file)));
  const base = promptText.parse(read('prompts/spec.md'));
  const checks = planningChecksSchema.parse(JSON.parse(read('prompts/spec-openai.json')));
  return `${base}\n\n## ${checks.heading}\n\n- ${checks.apiResults}\n- ${checks.beforePublication}\n`;
}

const policySchema = z.strictObject({
  models: z
    .array(z.string().regex(MODEL_NAME))
    .min(1)
    .refine((models) => new Set(models).size === models.length),
  bytes: z.int().positive(),
  tokens: z.int().positive(),
});

/** The local, explicitly configured subscription route, using the already approved OpenAI account and no new secrets.
 * Only the owner's private runtime allowlist can admit planning models; the account verifies the native catalogue.
 * The configuration is loaded once per planning command, and never read out of the candidate worktree.
 */
function subscriptionTextSession(
  runtime: string,
  purpose: 'planning' | 'ci-review',
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'ready' | 'access' | 'close'> = storedAccount,
  call: typeof responsesText = responsesText,
) {
  const account = 'openai-subscription';
  const tool = purpose === 'planning' ? 'spec.json' : 'ci-review.json';
  let policy: z.infer<typeof policySchema> | undefined;
  let bound: { hostId: string; client_id: string; accountHash: string } | undefined;
  function registered(dir: string) {
    const host = installedAccountHost(dir);
    const identity = {
      hostId: host.hostId,
      client_id: host.previous.client_id,
      accountHash: host.previous.accountHash,
    };
    bound ??= identity;
    if (
      bound.hostId !== identity.hostId ||
      bound.client_id !== identity.client_id ||
      bound.accountHash !== identity.accountHash
    )
      throw Error('OPENAI_ACCOUNT_CHANGED');
    return host;
  }
  function load() {
    const dir = privateStateDirectory(runtime, ['openai']);
    policy ??= policySchema.parse(
      JSON.parse(
        readPrivateText(
          join(dir, purpose + '.json'),
          process.getuid!(),
          purpose === 'planning' ? 'OPENAI_PLANNING_POLICY' : 'OPENAI_REVIEW_POLICY',
        ),
      ),
    );
    return { dir, policy };
  }
  return {
    account,
    async ready(model: string) {
      try {
        const { dir, policy } = load();
        if (!policy.models.includes(model)) return false;
        const host = registered(dir);
        const session = open(host, model, dir);
        try {
          return await session.ready();
        } finally {
          session.close();
        }
      } catch {
        return false;
      }
    },
    async answer(model: string, prompt: string, limitSeconds: number, effort?: 'low' | 'medium' | 'high') {
      const { dir, policy } = load();
      if (!policy.models.includes(model)) throw Error('SPEC_ROUTE_REFUSED');
      const host = registered(dir);
      const session = open(host, model, dir);
      try {
        const journal = usageJournal(tool, runtime);
        const launcher = dirname(findPackageJSON(import.meta.url)!);
        return await call(
          {
            model,
            instructions:
              tool === 'spec.json'
                ? planningInstructions(launcher)
                : readFileSync(join(launcher, 'prompts/ci-openai.md'), 'utf8'),
            // The subscription service can omit Content-Type. Verify the complete event stream
            // before reading text. Other callers keep their declared-type policy.
            ...(purpose === 'planning' && { streamType: 'verify-events' as const }),
            budget: { seconds: limitSeconds, bytes: policy.bytes, tokens: policy.tokens },
            access: (signal) => session.access(signal),
            record: (receipt) =>
              journal.append(
                JSON.stringify({
                  at: new Date().toISOString(),
                  provider: 'openai',
                  ...(purpose === 'ci-review' ? { purpose } : {}),
                  billing: 'subscription',
                  route: '/v1/responses',
                  model: receipt.model,
                  terminal: receipt.terminal,
                  input_tokens: receipt.inputTokens,
                  output_tokens: receipt.outputTokens,
                }) + '\n',
              ),
          },
          prompt,
          effort,
        );
      } finally {
        session.close();
      }
    },
  };
}

/** The private policy and trusted prompt of each role are distinct. A review never borrows the planning allowlist. */
export function subscriptionPlanningSession(
  runtime: string,
  open: Parameters<typeof subscriptionTextSession>[2] = storedAccount,
  call: typeof responsesText = responsesText,
) {
  return subscriptionTextSession(runtime, 'planning', open, call);
}

export function subscriptionReviewSession(
  runtime: string,
  open: Parameters<typeof subscriptionTextSession>[2] = storedAccount,
  call: typeof responsesText = responsesText,
) {
  return subscriptionTextSession(runtime, 'ci-review', open, call);
}
