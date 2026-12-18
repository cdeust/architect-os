import '@architect-os/sandbox/require-run';
// `npm run craftsmanship`, first command: the files of the change, as the gate lists them, for the checker that
// tools/test-gate/craftsmanship.sh runs next (docs/design/journal/296.md).
const { gateReportPath } = await import('./infrastructure/report-paths.js');
const { Workspace } = await import('./infrastructure/workspace.js');
const { writeJudgedPaths } = await import('./infrastructure/craftsmanship.js');
const root = process.cwd();
const workspace = new Workspace(root, (path) => gateReportPath(process.env, path));
process.exitCode = writeJudgedPaths(root, workspace, process.stdout);
