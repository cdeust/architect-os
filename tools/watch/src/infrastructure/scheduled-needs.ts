import { z } from 'zod';
import { parseAdvisoryReceipt, type AuditRun } from '../application/advisory-observation.js';
import { jsonAt } from '../domain/register.js';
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
  readonly commit?: string;
  readonly mutation?: DependencyObservation & {
    readonly observation?: string;
    readonly artifact?: string;
    readonly archive?: string;
    readonly replay?: string;
    readonly compare?: string;
    readonly exported?: string;
    readonly uploaded?: string;
  };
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

const observationClaims = z.strictObject({
  workflow: z.literal('watch.yml'),
  job: z.literal('advisories'),
  observedUtcDay: z.string(),
  receipt: z.string(),
});

function claims(text: string | undefined) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 1024) return undefined;
  const parsed = observationClaims.safeParse(jsonAt(text));
  return parsed.success ? parsed.data : undefined;
}

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const fullClaim = z.strictObject({
  version: z.literal(1),
  workflow: z.literal('mutation-full.yml'),
  job: z.literal('mutation-full'),
  run: z.string(),
  attempt: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  kind: z.literal('new-replayed-survivors'),
  observedUtcDay: z.string(),
  report: digest,
  registry: digest,
  replay: digest,
  added: z.number().int().positive(),
  fingerprint: digest,
});

/** A comparison observation precedes the artifact checks. Join it to the finished producer, never its logs. */
function finalized(job: WatchDependenciesSnapshot['mutation'], commit: string | undefined) {
  if (
    !job ||
    job.result !== 'failure' ||
    job.replay !== 'success' ||
    job.compare !== 'failure' ||
    job.exported !== 'success' ||
    job.uploaded !== 'success' ||
    !job.artifact ||
    !/^[1-9][0-9]{0,31}$/.test(job.artifact) ||
    !job.archive ||
    !digest.safeParse(job.archive).success ||
    !job.observation ||
    Buffer.byteLength(job.observation) > 1024
  )
    return undefined;
  const parsed = fullClaim.safeParse(jsonAt(job.observation));
  if (
    !parsed.success ||
    parsed.data.commit !== commit ||
    !matches(job.context, parsed.data) ||
    JSON.stringify(parsed.data) !== job.observation
  )
    return undefined;
  const { observedUtcDay, report, registry, replay, added, fingerprint } = parsed.data;
  return {
    observedUtcDay,
    evidence: {
      commit,
      report,
      registry,
      replay,
      added,
      fingerprint,
      artifact: job.artifact,
      archive: job.archive,
    },
  };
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
      if (!seen || !matches(expected, seen.context)) return undefined;
      const valid = <T extends DependencyObservation>(entry: T | undefined, job: string): entry is T =>
        entry !== undefined &&
        entry.workflow === seen.workflow &&
        entry.job === job &&
        matches(expected, entry.context);
      const jobs = new Map<string, unknown>();
      if (seen.workflow === 'mutation-full.yml') {
        const job = valid(seen.mutation, 'mutation-full') ? seen.mutation : undefined;
        if (job) jobs.set(job.job, job.result);
        const fact = finalized(job, seen.commit);
        return {
          workflow: seen.workflow,
          context: expected,
          jobs,
          observedUtcDay: fact?.observedUtcDay ?? '',
          mutation: fact?.evidence,
        };
      }
      if (seen.workflow !== 'watch.yml') return undefined;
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
