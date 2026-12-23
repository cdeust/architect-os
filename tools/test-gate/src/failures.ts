import '@architect-os/sandbox/require-run';
const { tellFailuresOf } = await import('./infrastructure/failures.js');
// No lease of the checkout, unlike main.ts and hosted.ts: it reads a report, and a scenario that failed can have left the
// checkout changed, which a lease refuses.
process.exitCode = tellFailuresOf(process);
