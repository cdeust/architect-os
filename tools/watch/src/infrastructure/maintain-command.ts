import { MaintainRefusal, type MutationEvidence } from '../domain/maintain.js';
import { applyScheduledWatch, type MaintainPorts, type ScheduledWatch } from './scheduled-maintain.js';
import type { AuditRun } from '../application/advisory-observation.js';

const id = /^[1-9][0-9]{0,31}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && id.test(value);
export interface ObservedSchedule {
  readonly workflow: string;
  readonly context: AuditRun;
  /** UTC calendar day of the observed run attempt, never the consumer's processing time. */
  readonly observedUtcDay: string;
  readonly jobs: ScheduledWatch['jobs'];
  readonly mutation?: MutationEvidence;
  readonly advisory?: {
    readonly workflow: string;
    readonly job: string;
    readonly context: AuditRun;
    readonly receipt: string;
  };
}

/**
 * This port is supplied only by the host composition. Its label is checked for consistency, not for authenticity:
 * a deserialized object supplied by argv, a file in a checkout, or raw command output is not this port.
 * The ordinary CLI supplies no port; only the scheduled host entry binds the job's direct dependencies.
 */
export interface ScheduledWatchHost {
  snapshot(requested: AuditRun): Promise<ObservedSchedule | undefined>;
  readonly ports: Omit<MaintainPorts, 'record'>;
}

type Write = (line: string) => unknown;
const matches = (expected: AuditRun, actual: AuditRun): boolean =>
  expected.run === actual.run && expected.attempt === actual.attempt;

const observedDay = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length !== 10 || value.startsWith('0')) return undefined;
  const midnight = `${value}T00:00:00.000Z`;
  return new Date(midnight).toJSON() === midnight ? value : undefined;
};

export async function maintainCommand(
  operands: readonly string[],
  host: ScheduledWatchHost | undefined,
  record: Write,
  refuse: (message: string) => number,
): Promise<number> {
  const [run, attempt] = operands;
  if (operands.length !== 2 || !isId(run) || !isId(attempt))
    return refuse('usage: watch maintain <run> <attempt>');
  if (host === undefined) return refuse('MAINTAIN_HOST_UNAVAILABLE');

  const expected = { run, attempt };
  const observed = await host.snapshot({ ...expected });
  if (
    observed === undefined ||
    !['watch.yml', 'mutation-full.yml'].includes(observed.workflow) ||
    !matches(expected, observed.context)
  ) {
    record('record watch.yml provenance unavailable; no intent');
    return refuse('MAINTAIN_SNAPSHOT_UNAVAILABLE');
  }

  const day = observedDay(observed.observedUtcDay);
  if (day === undefined) record('record ' + observed.workflow + ' observation date unavailable; no intent');
  const source = observed.advisory;
  const fromAdvisories =
    source !== undefined &&
    source.workflow === observed.workflow &&
    source.job === 'advisories' &&
    matches(expected, source.context);
  if (observed.workflow === 'watch.yml' && !fromAdvisories)
    record('record advisories provenance unavailable; no intent');
  try {
    applyScheduledWatch(
      {
        context: expected,
        workflow: observed.workflow,
        mutation: day === undefined ? undefined : observed.mutation,
        jobs: observed.jobs,
        advisoryReceipt: fromAdvisories && day !== undefined ? source.receipt : undefined,
      },
      day ?? 'unknown',
      { ...host.ports, record },
    );
    return day === undefined ? refuse('MAINTAIN_DATE_UNAVAILABLE') : 0;
  } catch (error) {
    if (error instanceof MaintainRefusal) return refuse(error.message);
    throw error;
  }
}
