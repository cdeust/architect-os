import { parseAdvisoryReceipt, type AuditRun } from '../application/advisory-observation.js';
import type { ScheduledWatchHost } from './maintain-command.js';

interface DependencyObservation {
  /** These four fields are metadata from the scheduler, not values parsed from job stdout. */
  readonly workflow: string;
  readonly job: string;
  readonly context: AuditRun;
  readonly result: unknown;
}
interface WatchDependenciesSnapshot {
  /** The scheduler associates the whole read with this run attempt. */
  readonly workflow: string;
  readonly context: AuditRun;
  readonly watch?: DependencyObservation;
  /** A boundary adapter reads only the named output of the scheduler's direct advisory dependency. */
  readonly advisories?: DependencyObservation & { readonly advisoryObservation?: string };
}

export interface WatchSchedulerPort {
  /** A single scheduler read. This port cannot be constructed by using CLI input as evidence of provenance. */
  readDirectDependencies(request: AuditRun): Promise<WatchDependenciesSnapshot | undefined>;
}

const matches = (expected: AuditRun, actual: AuditRun): boolean =>
  expected.run === actual.run && expected.attempt === actual.attempt;

function claims(text: string | undefined) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 1024) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const { workflow, job, observedUtcDay, receipt } = v as Record<string, unknown>;
  if (
    Object.keys(v).length !== 4 ||
    workflow !== 'watch.yml' ||
    job !== 'advisories' ||
    typeof observedUtcDay !== 'string' ||
    typeof receipt !== 'string'
  )
    return undefined;
  return { workflow, job, observedUtcDay, receipt };
}

/** Consume scheduler-scoped dependency values; no forge access, parsing of filenames, or artifact side effects here. */
export function scheduledHostFromNeeds(
  engine: WatchSchedulerPort,
  ports: ScheduledWatchHost['ports'],
): ScheduledWatchHost {
  return {
    ports,
    async snapshot(request) {
      const expected = { run: request.run, attempt: request.attempt };
      const seen = await engine.readDirectDependencies({ ...expected });
      if (!seen || seen.workflow !== 'watch.yml' || !matches(expected, seen.context)) return undefined;
      const valid = <T extends DependencyObservation>(entry: T | undefined, job: string): entry is T =>
        entry !== undefined &&
        entry.workflow === seen.workflow &&
        entry.job === job &&
        matches(expected, entry.context);
      const jobs = new Map<string, unknown>();
      const watch = seen.watch;
      const advisories = seen.advisories;
      if (valid(watch, 'watch')) jobs.set('watch', watch.result);
      if (valid(advisories, 'advisories')) jobs.set('advisories', advisories.result);
      const output = valid(advisories, 'advisories') ? claims(advisories.advisoryObservation) : undefined;
      const scoped = output !== undefined && parseAdvisoryReceipt(output.receipt, expected) !== undefined;
      return {
        workflow: seen.workflow,
        context: expected,
        jobs,
        // Missing output keeps regular diagnostics with unknown day and never transitions to the queue.
        observedUtcDay: scoped ? output.observedUtcDay : '',
        advisory: !scoped
          ? undefined
          : { workflow: output.workflow, job: output.job, context: expected, receipt: output.receipt },
      };
    },
  };
}
