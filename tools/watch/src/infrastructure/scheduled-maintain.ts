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
 * The finding of the advisories of Watch, from the receipt of its run: held for `id` when confirmed, recorded when
 * unavailable, nothing otherwise.
 */
function holdAdvisoryFinding(
  snapshot: ScheduledWatch,
  ports: MaintainPorts,
  id: string,
  findings: Map<string, Finding>,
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
  const findings = new Map<string, Finding>();
  for (const detector of ports.tiers.detectors) {
    if (detector.workflow !== 'watch.yml') continue;
    const observed = snapshot.jobs.get(detector.job);
    const result = RESULTS.find((known) => known === observed);
    if (result !== undefined) results.set(detector.id, result);
    if (detector.failure === 'queue' && detector.job === 'advisories') {
      holdAdvisoryFinding(snapshot, ports, detector.id, findings);
    }
  }
  maintain({ ...ports, results, findings, facts: { run, day, attempt } });
}
