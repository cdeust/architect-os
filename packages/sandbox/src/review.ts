// `npm run review -- <arguments de claude>` : lance Claude Code sous srt avec le profil `reviewer` (lecture seule) et le
// prompt du lanceur. Point d'entrée seulement : l'outil est `code-tool.ts`, décrit par `review.json`.
// Comme `npm run code`, depuis le worktree : `npm --prefix <checkout du lanceur> run review`.
import '@architect-os/sandbox/require-run';
const { failureReporter, reviewDependencies, runCodeTool } = await import('./code-tool.js');

process.exitCode = await Promise.resolve()
  .then(() => runCodeTool(reviewDependencies(process)))
  .catch(failureReporter(process.stderr));
