import { maintain, type MaintainRun } from '../application/maintain.js';
import { parseAdvisoryReceipt, type AuditRun } from '../application/advisory-observation.js';
import { RESULTS, type Result, type Finding } from '../domain/maintain.js';

export interface ScheduledWatch {
  /** Run and attempt supplied by the already scoped host, not by product stdout. */
  readonly context: AuditRun;
  /** Actual result of each job declared as a dependency in watch.yml. */
  readonly jobs: ReadonlyMap<string, unknown>;
  /** Only the compact, unmodified output of that run's advisory job. */
  readonly advisoryReceipt: string | undefined;
}
export type MaintainPorts = Pick<MaintainRun, 'repository' | 'queue' | 'tiers' | 'parseForm' | 'record'>;

/**
 * Data-only boundary behind the host's watch maintain command. The caller owns a valid output folder and run date.
 * An unconfigured job, or another workflow with a homonymous job, cannot supply product evidence here.
 * No process, filesystem, network or PR access is acquired by this adapter.
 */
export function applyScheduledWatch(snapshot: ScheduledWatch, day: string, ports: MaintainPorts): void {
  const { run, attempt } = snapshot.context;
  const results = new Map<string, Result>();
  const findings = new Map<string, Finding>();
  for (const detector of ports.tiers.detectors) {
    if (detector.workflow !== 'watch.yml') continue;
    const job = snapshot.jobs.get(detector.job);
    if (typeof job === 'string' && RESULTS.some((result) => result === job)) {
      results.set(detector.id, job as Result);
    }
    if (detector.failure === 'queue' && detector.job === 'advisories') {
      const finding = parseAdvisoryReceipt(snapshot.advisoryReceipt, { run, attempt });
      findings.set(detector.id, finding ?? 'unavailable');
      if (finding === 'unavailable') ports.record('finding advisories unavailable; no intent');
    }
  }
  maintain({ ...ports, results, findings, facts: { run, day, attempt } });
}
