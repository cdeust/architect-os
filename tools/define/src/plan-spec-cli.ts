import '@architect-os/sandbox/require-run';
const { planSpecCommand } = await import('./plan-spec-command.js');

process.exitCode = await planSpecCommand(process);
