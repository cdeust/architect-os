// `npm run deliver -- <name> [--until ci]` (docs/design/orchestration-fable-5-2.md §14), and `--upstream`, the acts of
// upstream-branch.yml (docs/design/journal/506.md). Entry point only: the commands are in `main.ts`.
import '@architect-os/sandbox/require-run';
const { deliverDependencies, runDeliver, runUpstream, upstreamDependencies } = await import('./main.js');

process.exitCode = await (process.argv[2] === '--upstream'
  ? runUpstream(upstreamDependencies(process))
  : runDeliver(deliverDependencies(process)));
