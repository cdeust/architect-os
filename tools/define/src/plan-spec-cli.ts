import '@architect-os/sandbox/require-run';
const { runPlanSpec } = await import('./plan-spec.js');
const { claudeSessions } = await import('./infrastructure/claude-sessions.js');
const { codeToolSession, metered, toolDependencies } = await import('@architect-os/sandbox/step-tool');
const { hostBilling } = await import('@architect-os/sandbox');
const { StateJournal } = await import('@architect-os/sandbox/state-journal');
const { journalCostLedger } = await import('./infrastructure/journal-cost-ledger.js');
const { loadPricing } = await import('./infrastructure/pricing.js');

// The answers this command was given, one line each, as the proxies of its own sessions record them (journal 444).
const answers: string[] = [];
const sessions = codeToolSession(metered(toolDependencies(process), (line) => answers.push(line)));
// The billing of every session is the host's, from the Claude mode its proxy holds the credential of (journal 283).
// It is read when the dispatcher is made, the one thing that can throw there: an unknown mode is refused by name
// (SPEC_CLAUDE_AUTH_INVALID).
process.exitCode = await runPlanSpec(
  process,
  (limitSeconds) => claudeSessions(sessions, hostBilling(process.env))(limitSeconds),
  answers,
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
