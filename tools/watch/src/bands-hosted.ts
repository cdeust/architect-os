// `bands.yml` runs this entry with `detect` or `hold` (journal, §406). Entry point only: the jobs are in `main.ts`.
import '@architect-os/sandbox/require-run';
const { runBandsJob } = await import('./main.js');
process.exitCode = await runBandsJob(process);
