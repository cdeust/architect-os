import type { Finding } from './maintain.js';

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Interpret only the version, severity fields, aggregate counts and exit status from one completed npm audit --json
 * --audit-level=moderate process. Job conclusion/exit 1 alone is never a finding.
 * No names, descriptions, URLs, or raw output flow to the intent.
 */
export function advisoryFinding(status: number | null, report: unknown): Finding {
  if (
    (status !== 0 && status !== 1) ||
    !record(report) ||
    report.auditReportVersion !== 2 ||
    Object.hasOwn(report, 'error') ||
    !record(report.metadata) ||
    !record(report.metadata.vulnerabilities) ||
    !record(report.vulnerabilities)
  )
    return 'unavailable';
  const counts = report.metadata.vulnerabilities;
  const levels = ['info', 'low', 'moderate', 'high', 'critical'] as const;
  const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  const tally = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  for (const entry of Object.values(report.vulnerabilities)) {
    if (!record(entry) || typeof entry.severity !== 'string' || !Object.hasOwn(tally, entry.severity))
      return 'unavailable';
    tally[entry.severity as keyof typeof tally]++;
  }
  let sum = 0,
    qualified = false;
  for (const level of levels) {
    const n = counts[level];
    if (!count(n) || tally[level] !== n) return 'unavailable';
    sum += n;
    if ((level === 'moderate' || level === 'high' || level === 'critical') && n > 0) qualified = true;
  }
  if (!count(counts.total) || counts.total !== sum) return 'unavailable';
  if (!qualified && status === 0) return 'clear';
  return qualified && status === 1 ? 'confirmed' : 'unavailable';
}
