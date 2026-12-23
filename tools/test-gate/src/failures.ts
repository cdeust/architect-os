import '@architect-os/sandbox/require-run';
const { tellFailures } = await import('./infrastructure/failures.js');
const { gateReportPath } = await import('./infrastructure/report-paths.js');
const { Workspace } = await import('./infrastructure/workspace.js');
// No lease of the checkout, unlike main.ts and hosted.ts: it reads a report, and a scenario that failed can have left the
// checkout changed, which a lease refuses.
const workspace = new Workspace(process.cwd(), (path) => gateReportPath(process.env, path));
tellFailures(workspace, process.env, process.stdout);
