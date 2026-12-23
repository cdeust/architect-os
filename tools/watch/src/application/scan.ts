// The choice of the area a run reads, and the intent its new alerts become (journal, §421). No model takes part, and no
// text of an alert comes through here: an alert is named by its number, which says nothing to who cannot open it.
import { dayAfter } from '../domain/bands.js';
import { jobsThatRan, madeBy } from '../domain/gate-runs.js';
import { queuedIntent, type FormView } from '../domain/maintain.js';
import type { CiRuns, Files } from '../domain/ports.js';
import { lookBackOf, nextArea, type ScanCall, type ScanChoice, type Scans } from '../domain/scan.js';
import type { Log } from './detect.js';

/** The names of the jobs and of the step of `codebase-scan.yml` that the rhythm is counted from. */
export const SCAN = 'Scan ';
export const SCAN_STEP = 'Ask Claude to read the area';
export const publishedBy = (area: string): string => `Report ${area} / Publish`;

export interface ScanRun {
  readonly ci: CiRuns;
  readonly scans: Scans;
  readonly today: string;
  readonly log: Log;
}

/** The calls the workflow made since the slowest area was last due. A read that fails throws: no count, no call. */
async function callsOf({ ci, scans, today }: ScanRun): Promise<ScanCall[]> {
  const from = dayAfter(today, -lookBackOf(scans));
  const runs = (await ci.runs(scans.workflow, from, today)).filter((run) => madeBy(run, scans, scans.events));
  const calls: ScanCall[] = [];
  for (const run of runs) {
    const jobs = await ci.jobs(run.id);
    for (const { name, steps } of jobsThatRan(jobs)) {
      const step = steps.find((candidate) => candidate.name === SCAN_STEP);
      if (!name.startsWith(SCAN) || step === undefined || step.conclusion === 'skipped') continue;
      const area = name.slice(SCAN.length);
      const published = jobs.some((job) => job.name === publishedBy(area) && job.conclusion === 'success');
      calls.push({ area, day: run.createdAt.slice(0, 10), published });
    }
  }
  return calls;
}

/** The area this run reads, once every call already made is on the log. */
export async function chooseArea(run: ScanRun): Promise<ScanChoice> {
  const calls = await callsOf(run);
  for (const call of calls) run.log('scan-call', { ...call });
  const choice = nextArea(run.scans, calls, run.today);
  run.log('scan-choice', {
    choice: choice.kind,
    ...(choice.kind === 'nothing-due' ? {} : { area: choice.area.id }),
  });
  return choice;
}

/** The new alerts of one area, by their numbers, and the run that published them. */
export interface NewAlerts {
  readonly area: string;
  readonly alerts: readonly number[];
  readonly run: string;
  readonly attempt: string;
  readonly sha: string;
}

export interface HoldAlerts {
  readonly queue: Files;
  readonly scans: Scans;
  readonly form: FormView;
  readonly found: NewAlerts;
  readonly log: Log;
}

/** Leaves one intent in the queue of Maintain for the alerts that are new, for the owner's triage. */
export function holdAlerts({ queue, scans, form, found, log }: HoldAlerts): void {
  const { area, alerts, run, attempt, sha } = found;
  const links = alerts.map(
    (alert) => `- alert ${alert}: https://github.com/${scans.repository}/security/code-scanning/${alert}`,
  );
  const evidence = [
    `Area ${area}, read at commit ${sha} by ${scans.workflow}, run ${run}, attempt ${attempt}.`,
    ['The new alerts:', '', ...links].join('\n'),
  ].join('\n\n');
  const path = `codebase-scan-${area}.intent.md`;
  queue.write(path, queuedIntent(form, scans.intent, evidence));
  log('scan-held', { area, alerts, path });
}
