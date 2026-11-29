// `npm run reflect -- <étape>` : le pas de réflexion sur une étape refusée. Point d'entrée seulement : la réflexion est
// `reflect-tool.ts`. Comme `npm run step`, depuis la racine du worktree :
// `npm --prefix <checkout du lanceur> run reflect -- <étape>`.
import '@architect-os/sandbox/require-run';
const { reflectDependencies, runReflect } = await import('./reflect-tool.js');

process.exitCode = await runReflect(reflectDependencies(process));
