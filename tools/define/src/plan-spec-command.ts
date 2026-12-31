import { codeToolSession, toolDependencies } from '@architect-os/sandbox/step-tool';
import { hostBilling, usageJournal, subscriptionPlanningSession } from '@architect-os/sandbox';
import { StateJournal } from '@architect-os/sandbox/state-journal';
import { runPlanSpec } from './plan-spec.js';
import { claudeSessions } from './infrastructure/claude-sessions.js';
import { openaiSessions, type OpenAITextSession } from './infrastructure/openai-sessions.js';
import { providerSessions } from './infrastructure/provider-sessions.js';
import { journalCostLedger } from './infrastructure/journal-cost-ledger.js';
import { journalUsageMeter } from './infrastructure/journal-usage-meter.js';
import { loadPricing } from './infrastructure/pricing.js';

/** Both workstation entries use the same host, billing check, usage meter and private ledger. */
export function planSpecCommand(
  proc: Parameters<typeof runPlanSpec>[0],
  ground?: Parameters<typeof runPlanSpec>[5],
  subscription: (runtime: string) => OpenAITextSession = subscriptionPlanningSession,
) {
  const sessions = codeToolSession(toolDependencies(process));
  const runtime = process.env.ARCHITECT_OS_RUNTIME_ROOT!;
  return runPlanSpec(
    proc,
    () => {
      const billing = hostBilling(process.env);
      const anthropic = claudeSessions(sessions, billing);
      return providerSessions(billing, {
        anthropic,
        // Only grounded planning records the three private commits and their decisions.
        ...(ground && billing === 'subscription' && { openai: openaiSessions(subscription(runtime)) }),
      });
    },
    journalUsageMeter(usageJournal('spec.json', runtime)),
    loadPricing(),
    (session) =>
      journalCostLedger(new StateJournal(runtime, `\${state}/spec-planning/${session}/cost.jsonl`)),
    ground,
  );
}
