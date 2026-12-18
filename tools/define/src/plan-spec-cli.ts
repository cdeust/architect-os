import '@architect-os/sandbox/require-run';
const { runPlanSpec } = await import('./plan-spec.js');
const { claudeSessions } = await import('./infrastructure/claude-sessions.js');
const { codeToolSession, toolDependencies } = await import('@architect-os/sandbox/step-tool');
const { hostBilling } = await import('@architect-os/sandbox');

// The billing of every session is the host's, from the Claude mode its proxy holds the credential of (journal 283).
process.exitCode = await runPlanSpec(
  process,
  claudeSessions(codeToolSession(toolDependencies(process)), hostBilling(process.env)),
);
