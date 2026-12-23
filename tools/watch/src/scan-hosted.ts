// `codebase-scan.yml` runs this entry with `select` or `hold` (journal, §421). Entry point only: the jobs are in `main.ts`.
import '@architect-os/sandbox/require-run';
const { runScanJob } = await import('./main.js');
process.exitCode = await runScanJob(process);
