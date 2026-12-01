import '@architect-os/sandbox/require-run';
const { runPlanSpec } = await import('./plan-spec.js');
const { claudeSessions } = await import('./infrastructure/claude-sessions.js');
const { codeToolSession, toolDependencies } = await import('@architect-os/sandbox/step-tool');

process.exitCode = await runPlanSpec(process, claudeSessions(codeToolSession(toolDependencies(process))));
