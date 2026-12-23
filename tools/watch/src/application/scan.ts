// The choice of the parts a run reads, and the intent their new alerts become (journal, §421). No model takes part, and no
// text of an alert comes through here: an alert is named by its number, which says nothing to who cannot open it.
import { BandsRefusal, dayAfter } from '../domain/bands.js';
import { jobsThatRan, madeBy } from '../domain/gate-runs.js';
import { queuedIntent, type FormView } from '../domain/maintain.js';
import type { CiRuns, Files } from '../domain/ports.js';
import {
  dayOf,
  dueParts,
  lookBackOf,
  partsOf,
  type CommittedFile,
  type Part,
  type ScanCall,
  type Scans,
} from '../domain/scan.js';
import type { Log } from './detect.js';

/** The names of the jobs and of the step that the rhythm is counted from, after the name of the part and ` / `. */
export const SCAN = 'Scan';
export const SCAN_STEP = 'Ask Claude to read the part';
export const PUBLISH = 'Report / Publish';
/** The job that runs when a pass found something new, or could not hand over all it found. */
export const AGAIN = 'Again';
/**
 * source: "A matrix will generate a maximum of 256 jobs per workflow run" (docs.github.com, "Running variations of jobs
 * in a workflow"). The parts past it are read by the next run, which begins with them.
 */
export const MATRIX_JOBS = 256;
/**
 * source: "You can re-run a workflow run [...] up to 30 days after its initial run" (docs.github.com, "Re-running
 * workflows and jobs"): a call is looked for in the runs created that many days before it.
 */
const REOPENED_DAYS = 30;

export interface ScanRun {
  readonly ci: CiRuns;
  readonly scans: Scans;
  readonly committed: readonly CommittedFile[];
  readonly today: string;
  readonly log: Log;
}

/** The calls the workflow made since the slowest area was last due. A read that fails throws: no count, no call. */
async function callsOf({ ci, scans, today }: ScanRun): Promise<ScanCall[]> {
  const since = dayAfter(today, -lookBackOf(scans));
  const runs = (await ci.runs(scans.workflow, dayAfter(since, -REOPENED_DAYS), today)).filter(
    (run) => madeBy(run, scans, scans.events) && dayOf({ at: run.updatedAt }) >= since,
  );
  const calls: ScanCall[] = [];
  for (const run of runs) {
    const jobs = await ci.jobs(run.id);
    // An attempt answers for its own call: what an earlier one published says nothing of a later reading.
    const ended = (name: string, since: string): boolean =>
      jobs.some((job) => job.name === name && job.conclusion === 'success' && job.startedAt >= since);
    for (const { name, steps, startedAt: at } of jobsThatRan(jobs)) {
      const step = steps.find((candidate) => candidate.name === SCAN_STEP);
      const [part, job, ...others] = name.split(' / ');
      if (job !== SCAN || others.length > 0 || step === undefined || step.conclusion === 'skipped') continue;
      const finished = ended(`${part} / ${PUBLISH}`, at) && !ended(`${part} / ${AGAIN}`, at);
      calls.push({ part: part!, at, finished });
    }
  }
  return calls;
}

export interface ScanChoice {
  /** Every file of each area, whichever part is due: where a flaw may be reported. */
  readonly areas: Record<string, readonly string[]>;
  readonly parts: readonly Part[];
}

/** The parts this run reads, once every call already made is on the log. */
export async function chooseParts(run: ScanRun): Promise<ScanChoice> {
  const all = run.scans.areas.map((area) => ({ area, parts: partsOf(area, run.scans, run.committed) }));
  const empty = all.find(({ parts }) => parts.length === 0);
  if (empty !== undefined) throw new BandsRefusal('SCAN_AREA_EMPTY', empty.area.id);
  const calls = await callsOf(run);
  for (const call of calls)
    run.log('scan-call', { part: call.part, day: dayOf(call), finished: call.finished });
  const due = dueParts(
    all.flatMap(({ parts }) => parts),
    calls,
    run.today,
  );
  const parts = due.slice(0, MATRIX_JOBS);
  run.log('scan-choice', { parts: parts.map(({ name }) => name), waiting: due.length - parts.length });
  return {
    areas: Object.fromEntries(
      all.map(({ area, parts: own }) => [area.id, own.flatMap(({ files }) => files)]),
    ),
    parts,
  };
}

/** The new alerts of one part, by their numbers, and the run that published them. */
export interface NewAlerts {
  readonly part: string;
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
  const { part, alerts, run, attempt, sha } = found;
  const links = alerts.map(
    (alert) => `- alert ${alert}: https://github.com/${scans.repository}/security/code-scanning/${alert}`,
  );
  const evidence = [
    `Part ${part}, read at commit ${sha} by ${scans.workflow}, run ${run}, attempt ${attempt}.`,
    ['The new alerts:', '', ...links].join('\n'),
  ].join('\n\n');
  const path = `codebase-scan-${part.replaceAll(' ', '-')}.intent.md`;
  queue.write(path, queuedIntent(form, scans.intent, evidence));
  log('scan-held', { part, alerts, path });
}
