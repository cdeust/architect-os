// `npm run step:next -- <steps/<nom>> <state/steps/<run>/<nom>> <dossier suivant>` : la passe qui suit une étape
// refusée (docs/design/orchestration-fable-5-2.md, §4). Point d'entrée seulement : la commande est `step-next-tool.ts`.
import '@architect-os/sandbox/require-run';
const { runStepNext, stepNextDependencies } = await import('./step-next-tool.js');

process.exitCode = runStepNext(stepNextDependencies(process));
