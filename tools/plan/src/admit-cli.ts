// `npm run admit` : l'émetteur du reçu d'admission de Step, entrée distincte de `npm run step` (journal, §125).
import '@architect-os/sandbox/require-run';
const { runAdmissionCommand } = await import('./main.js');
process.exitCode = await runAdmissionCommand(process);
