import '@architect-os/sandbox/require-run';
const { runPlanSpec } = await import('./plan-spec.js');
const { claudeSessions } = await import('./infrastructure/claude-sessions.js');
const { codeToolSession, toolDependencies } = await import('@architect-os/sandbox/step-tool');
const { hostBilling, usageJournal } = await import('@architect-os/sandbox');
const { StateJournal } = await import('@architect-os/sandbox/state-journal');
const { journalCostLedger } = await import('./infrastructure/journal-cost-ledger.js');
const { journalUsageMeter } = await import('./infrastructure/journal-usage-meter.js');
const { loadPricing } = await import('./infrastructure/pricing.js');

// The billing of every session is the host's, from the Claude mode its proxy holds the credential of (journal 283).
process.exitCode = await runPlanSpec(
  process,
  // Read when the dispatcher is made, so that an unknown mode is refused by name (SPEC_CLAUDE_AUTH_INVALID).
  (limitSeconds) =>
    claudeSessions(codeToolSession(toolDependencies(process)), hostBilling(process.env))(limitSeconds),
  // The cost of the answers is read from the journal the proxy of `spec.json` appends to (journal 283).
  journalUsageMeter(usageJournal('spec.json', process.env.ARCHITECT_OS_RUNTIME_ROOT)),
  loadPricing(),
  // The cost of each command of a planning, kept in the private folder of its session.
  (session) =>
    journalCostLedger(
      new StateJournal(
        process.env.ARCHITECT_OS_RUNTIME_ROOT,
        `\${state}/spec-planning/${session}/cost.jsonl`,
      ),
    ),
);
