// `npm run specimens -- check | replay <spécimen> <modèle>` : les evals des prompts du lanceur, sur l'hôte. Point
// d'entrée seulement : la commande est `specimen-tool.ts`.
import '@architect-os/sandbox/require-run';
const { runSpecimens, specimenDependencies } = await import('./specimen-tool.js');

process.exitCode = await runSpecimens(specimenDependencies(process));
