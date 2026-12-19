import { maintain, type MaintainRun } from '../application/maintain.js';
import { parseAdvisoryReceipt, type AuditRun } from '../application/advisory-observation.js';
import {
  RESULTS,
  type Result,
  type DetectorFinding,
  type MutationEvidence,
  MaintainRefusal,
} from '../domain/maintain.js';

export interface ScheduledWatch {
  readonly workflow?: string;
  readonly mutation?: MutationEvidence;
  /** Run and attempt supplied by the already scoped host, not by product stdout. */
  readonly context: AuditRun;
  /** Actual result of each job declared as a dependency in watch.yml. */
  readonly jobs: ReadonlyMap<string, unknown>;
  /** Only the compact, unmodified output of that run's advisory job. */
  readonly advisoryReceipt: string | undefined;
}
export type MaintainPorts = Pick<MaintainRun, 'repository' | 'queue' | 'tiers' | 'parseForm' | 'record'>;

/**
 * The finding of the advisories of Watch, from the receipt of its run: held for `id` when confirmed, recorded when
 * unavailable, nothing otherwise.
 */
function holdAdvisoryFinding(
  snapshot: ScheduledWatch,
  ports: MaintainPorts,
  id: string,
  findings: Map<string, DetectorFinding>,
): void {
  const finding = parseAdvisoryReceipt(snapshot.advisoryReceipt, snapshot.context);
  switch (finding) {
    case 'unavailable':
      ports.record('finding advisories unavailable; no intent');
      break;
    case 'confirmed':
      findings.set(id, finding);
      break;
  }
}

/**
 * Data-only boundary behind the host's watch maintain command. The caller owns a valid output folder and run date.
 * An unconfigured job, or another workflow with a homonymous job, cannot supply product evidence here.
 * No process, filesystem, network or PR access is acquired by this adapter.
 */
export function applyScheduledWatch(snapshot: ScheduledWatch, day: string, ports: MaintainPorts): void {
  const { run, attempt } = snapshot.context;
  const results = new Map<string, Result>();
  const findings = new Map<string, DetectorFinding>();
  const workflow = snapshot.workflow ?? 'watch.yml';
  const detectors = ports.tiers.detectors.filter((d) => d.workflow === workflow);
  if (!detectors.length) throw new MaintainRefusal('MAINTAIN_DETECTOR_MISSING', workflow);
  const mutation = workflow === 'mutation-full.yml' ? snapshot.mutation : undefined;
  for (const detector of detectors) {
    const observed = snapshot.jobs.get(detector.job);
    const result = RESULTS.find((known) => known === observed);
    if (result !== undefined) results.set(detector.id, result);
    // Each claim of the judge confirms the one detector of its kind. A refusal by estimate is held once per change
    // of what decides it: an unchanged refusal was held by the scheduled pass that first saw it.
    if (
      mutation &&
      detector.failure === 'queue' &&
      detector.job === 'mutation-full' &&
      detector.finding === mutation.kind
    ) {
      findings.set(
        detector.id,
        mutation.kind === 'refused-by-estimate' && !mutation.standing ? 'held' : 'confirmed',
      );
    }
    if (workflow === 'watch.yml' && detector.failure === 'queue' && detector.job === 'advisories') {
      holdAdvisoryFinding(snapshot, ports, detector.id, findings);
    }
  }
  maintain({ ...ports, tiers: { detectors }, results, findings, facts: { run, day, attempt, mutation } });
}
