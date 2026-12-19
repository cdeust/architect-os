import '@architect-os/sandbox/require-run';
const { runPlanSpec } = await import('./plan-spec.js');
const { claudeSessions } = await import('./infrastructure/claude-sessions.js');
const { codeToolSession, toolDependencies } = await import('@architect-os/sandbox/step-tool');
const { hostBilling, usageJournal } = await import('@architect-os/sandbox');
const { planningStageGate } = await import('./infrastructure/stage-gates.js');
const { StateJournal } = await import('@architect-os/sandbox/state-journal');
const { journalCostLedger } = await import('./infrastructure/journal-cost-ledger.js');
const { journalUsageMeter } = await import('./infrastructure/journal-usage-meter.js');
const { loadPricing } = await import('./infrastructure/pricing.js');

const sessions = codeToolSession(toolDependencies(process));
// The billing of every session is the host's, from the Claude mode its proxy holds the credential of (journal 283).
// It is read when the dispatcher is made, the one thing that can throw there: an unknown mode is refused by name
// (SPEC_CLAUDE_AUTH_INVALID).
process.exitCode = await runPlanSpec(process, {
  dispatcher: (limitSeconds) => claudeSessions(sessions, hostBilling(process.env))(limitSeconds),
  // The cost of the answers is read from the journal the proxy of `spec.json` appends to (journal 283).
  meter: journalUsageMeter(usageJournal('spec.json', process.env.ARCHITECT_OS_RUNTIME_ROOT)),
  pricing: loadPricing(),
  // The cost of each command of a planning, kept in the private folder of its session.
  ledger: (session) =>
    journalCostLedger(
      new StateJournal(
        process.env.ARCHITECT_OS_RUNTIME_ROOT,
        `\${state}/spec-planning/${session}/cost.jsonl`,
      ),
    ),
  // The work branch of the worktree the command was started from, and the issuer of the receipts of its gates (§333).
  stages: () => planningStageGate(process.env, process.cwd()),
});
