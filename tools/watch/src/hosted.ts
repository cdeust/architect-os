// No CLI arguments, no source queries. Only the scheduled job wires its direct dependencies into Watch.
import '@architect-os/sandbox/require-run';
const { runScheduledWatch } = await import('./main.js');
process.exitCode = await runScheduledWatch(process);
