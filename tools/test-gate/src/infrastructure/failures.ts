import { summaryOf, toldOf } from '../domain/failing.js';
import { parseCucumberReport } from './cucumber-report.js';
import type { Output } from './gate-context.js';
import { gateReportPath } from './report-paths.js';
import { Workspace } from './workspace.js';

/** What `failures.ts` uses of its process. */
export interface Host {
  readonly cwd: () => string;
  readonly env: NodeJS.ProcessEnv;
  readonly stdout: Output;
}

/** The report cucumber.mjs asks for. */
const REPORT = 'reports/cucumber.ndjson';
/** What a part of the functional suite says of its failures, whole, for the artifact of its job. */
const FAILURES = 'reports/suite-failures.md';

/** Appends `text` to the summary of the step, when the job has one; `file` holds it whole. */
export function summarize(workspace: Workspace, env: NodeJS.ProcessEnv, text: string, file: string): void {
  const summary = env['GITHUB_STEP_SUMMARY'];
  if (summary !== undefined && summary !== '') workspace.append(summary, summaryOf(text.split('\n'), file));
}

/**
 * `failures.ts`: names each failing scenario of the Cucumber report of this job, in reports/suite-failures.md, in
 * the summary of the step and as annotations. A part of the suite stays green when its scenarios fail, since
 * gate-linux is the one that judges: without this, nothing of that part says so (issue #332).
 */
export function tellFailures(workspace: Workspace, env: NodeJS.ProcessEnv, out: Output): void {
  const report = workspace.read(REPORT);
  const told = toldOf(
    report === null ? { failure: `${REPORT} absent` } : parseCucumberReport(report, () => true, true),
  );
  const text = told.lines.join('\n');
  workspace.write(FAILURES, text);
  summarize(workspace, env, text, FAILURES);
  out.write(told.annotations.map((command) => `${command}\n`).join(''));
}

/** `failures.ts` in its own process, where the reports are those of its admitted run; its exit code. */
export function tellFailuresOf({ cwd, env, stdout }: Host): number {
  tellFailures(new Workspace(cwd(), (path) => gateReportPath(env, path)), env, stdout);
  return 0;
}
