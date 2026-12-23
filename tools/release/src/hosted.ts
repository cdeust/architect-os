// `release.yml` runs this entry with `plan` or `apply` (journal, §422). Entry point only: the jobs are in `main.ts`.
import '@architect-os/sandbox/require-run';
const { releaseHost, runRelease } = await import('./main.js');
process.exitCode = await runRelease(releaseHost(process));
