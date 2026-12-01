// `npm run step:cost [-- <racine du dépôt>]` : le registre des coûts des étapes publiées (journal §143). Point d'entrée
// seulement : la commande est `step-cost-tool.ts`.
import '@architect-os/sandbox/require-run';
const { runStepCost, stepCostDependencies } = await import('./step-cost-tool.js');

process.exitCode = runStepCost(stepCostDependencies(process));
