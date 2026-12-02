// Reads an operator-written delivery target description from the host filesystem: parsed with `parseDeliveryTarget`,
// whose schema refuses any `requires.gate` other than `"none"` (`TARGET_GATE_OUTSIDE_LAUNCHER`).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseDeliveryTarget } from '@architect-os/sandbox/delivery-target';
import type { LoadedTarget } from './launcher-target.js';

export function hostTarget(path: string): LoadedTarget {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    return { ok: false, reason: 'the target description cannot be read' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, reason: 'the target description cannot be read' };
  }
  const parsed = parseDeliveryTarget(raw);
  return parsed.ok
    ? { ok: true, target: parsed.target, sha256: createHash('sha256').update(bytes).digest('hex') }
    : { ok: false, reason: `the target description is refused: ${parsed.reason}` };
}
