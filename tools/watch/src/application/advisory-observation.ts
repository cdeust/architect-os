import { advisoryFinding } from '../domain/advisory-finding.ts';
import type { Finding } from '../domain/maintain.js';

/** Both fields must be collected from one completed invocation by the existing host, never from a job summary. */
export type AuditCapture = { kind: 'exited'; status: number; report: unknown } | { kind: 'unavailable' };
export interface AuditSource {
  observeOnce(): Promise<AuditCapture>;
}
export interface AuditRun {
  readonly run: string;
  readonly attempt: string;
}
const digitId = (value: string): boolean => typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
const validRun = (r: AuditRun): boolean => digitId(r.run) && digitId(r.attempt);
const isExitCode = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 255;

/** Canonical transport: only the specified completed process, run and attempt, exit status, and one of the findings. */
const wire = (context: AuditRun, status: number | null, finding: Finding) =>
  JSON.stringify({
    version: 1,
    detector: 'advisories',
    run: context.run,
    attempt: context.attempt,
    exitCode: status,
    finding,
  });

export async function collectAdvisoryReceipt(
  source: AuditSource,
  { run, attempt }: AuditRun,
): Promise<string> {
  const context = { run, attempt };
  if (!validRun(context)) throw Error('MAINTAIN_AUDIT_CONTEXT_REFUSED');
  let capture: AuditCapture;
  try {
    capture = await source.observeOnce();
  } catch {
    return wire(context, null, 'unavailable');
  }
  if (capture.kind !== 'exited') return wire(context, null, 'unavailable');
  const status = isExitCode(capture.status) ? capture.status : null;
  return wire(context, status, advisoryFinding(status, capture.report));
}

/** An unavailable finding is valid evidence of a scoped attempt; undefined means no usable receipt. */
export function parseAdvisoryReceipt(
  input: string | undefined,
  { run, attempt }: AuditRun,
): Finding | undefined {
  const context = { run, attempt };
  if (!validRun(context)) return undefined;
  if (input === wire(context, 1, 'confirmed')) return 'confirmed';
  if (input === wire(context, 0, 'clear')) return 'clear';

  let document: { exitCode?: unknown };
  try {
    // An absent receipt is the text "undefined", which is not JSON.
    document = JSON.parse(String(input)) ?? {};
  } catch {
    return undefined;
  }
  const status = document.exitCode;
  if (status !== null && !isExitCode(status)) return undefined;
  return input === wire(context, status, 'unavailable') ? 'unavailable' : undefined;
}

/** Preserve the decision interface: neither a valid unavailable nor an invalid receipt can queue. */
export function readAdvisoryReceipt(input: string | undefined, context: AuditRun): Finding {
  return parseAdvisoryReceipt(input, context) ?? 'unavailable';
}
