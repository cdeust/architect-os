// Reads an operator-written delivery target description from the host filesystem: parsed with `parseDeliveryTarget`,
// whose schema refuses any `requires.gate` other than `"none"` (`TARGET_GATE_OUTSIDE_LAUNCHER`).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseDeliveryTarget } from '@architect-os/sandbox/delivery-target';
import type { LoadedTarget } from './launcher-target.js';

export function hostTarget(path: string): LoadedTarget {
  let read: { bytes: Buffer; raw: unknown } | undefined;
  try {
    const bytes = readFileSync(path);
    read = { bytes, raw: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    // Unreadable, non-UTF-8, or non-JSON target file.
  }
  if (!read) return { ok: false, reason: 'the target description cannot be read' };
  const parsed = parseDeliveryTarget(read.raw);
  return parsed.ok
    ? { ok: true, target: parsed.target, sha256: createHash('sha256').update(read.bytes).digest('hex') }
    : { ok: false, reason: `the target description is refused: ${parsed.reason}` };
}
