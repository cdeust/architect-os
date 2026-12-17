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
    readonly refused?: string;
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
// The claim is compared byte for byte with its parsed form: each schema keeps the order its producer writes.
const producer = {
  version: z.literal(1),
  workflow: z.literal('mutation-full.yml'),
  job: z.literal('mutation-full'),
  run: z.string(),
  attempt: z.string(),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
};
const fullClaim = z.discriminatedUnion('kind', [
  z.strictObject({
    ...producer,
    kind: z.literal('new-replayed-survivors'),
    observedUtcDay: z.string(),
    report: digest,
    registry: digest,
    replay: digest,
    added: z.number().int().positive(),
    fingerprint: digest,
  }),
  // A pass its estimate refused (tools/test-gate/src/infrastructure/hosted-gate.ts, `refused`; journal 272).
  // Refused at the hour or more, or under it on the lower bounds it names, never both, never neither.
  z
    .strictObject({
      ...producer,
      kind: z.literal('refused-by-estimate'),
      observedUtcDay: z.string(),
      lanes: z.number().int().positive(),
      estimateMs: z.number().int().positive(),
      hourMs: z.literal(3_600_000),
      lowerBounds: z.array(z.string().regex(/^[a-z][A-Za-z]*$/)).max(32),
      throughput: digest,
      standing: z.boolean(),
    })
    .refine(({ estimateMs, hourMs, lowerBounds }) => estimateMs >= hourMs === (lowerBounds.length === 0)),
]);

/**
 * The steps of the judge each claim needs: a comparison ran the replay of rule 7 green and the registry red after a
 * plan it admitted; a refusal stopped at its plan, so neither ran.
 */
const STEPS = {
  'new-replayed-survivors': { refused: 'success', replay: 'success', compare: 'failure' },
  'refused-by-estimate': { refused: 'failure', replay: 'skipped', compare: 'skipped' },
} as const;

/** An observation precedes the artifact checks. Join it to the finished producer, never its logs. */
function finalized(job: WatchDependenciesSnapshot['mutation'], commit: string | undefined) {
  if (
    !job ||
    job.result !== 'failure' ||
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
  if (!parsed.success) return undefined;
  const steps = STEPS[parsed.data.kind];
  if (
    job.refused !== steps.refused ||
    job.replay !== steps.replay ||
    job.compare !== steps.compare ||
    parsed.data.commit !== commit ||
    !matches(job.context, parsed.data) ||
    JSON.stringify(parsed.data) !== job.observation
  )
    return undefined;
  const { version, workflow, job: name, run, attempt, observedUtcDay, ...claim } = parsed.data;
  return { observedUtcDay, evidence: { ...claim, artifact: job.artifact, archive: job.archive } };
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
