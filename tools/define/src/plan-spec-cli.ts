import '@architect-os/sandbox/require-run';
const { runPlanSpec } = await import('./plan-spec.js');
const { claudeSessions } = await import('./infrastructure/claude-sessions.js');
const { codeToolSession, toolDependencies } = await import('@architect-os/sandbox/step-tool');

const session = codeToolSession(toolDependencies(process));
process.exitCode = await runPlanSpec(process, (limitSeconds) => claudeSessions(session, limitSeconds));
