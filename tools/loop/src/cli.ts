// `npm run loop -- decide` (docs/design/journal/336.md). Entry point only: the command is `main.ts`.
import '@architect-os/sandbox/require-run';
const { loopDependencies, runLoop } = await import('./main.js');

process.exitCode = await runLoop(loopDependencies(process));
