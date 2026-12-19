// The target description the admission receipt of a Step binds, read again by the Step at its path: the receipt holds
// its path, its SHA-256, its repository and its destination, never the rest of it. Two readers take what they need of
// it: the destination tree, for its remote and its skills (git-destination-tree.ts), and the report of the step, for
// what the description asks of the delivery (journal, §287). Neither reads a gate command.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseTargetDemands, type DeliveryDemands } from './delivery-target.js';
import type { AdmittedTarget } from './step-admission.js';

function bytesAt(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch {
    // Absente ou illisible.
  }
  return undefined;
}

function jsonOf(bytes: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    // Des octets qui ne sont pas de l'UTF-8, ou un texte qui n'est pas du JSON.
  }
  return undefined;
}

/**
 * The JSON of the description at the path the receipt binds, when its bytes are still those of the receipt; `undefined`
 * when it is gone, changed, not strict UTF-8 or not JSON. Its schema is the reader's to apply.
 */
export function admittedDescription(target: AdmittedTarget): unknown {
  const bytes = bytesAt(target.path);
  if (bytes === undefined || createHash('sha256').update(bytes).digest('hex') !== target.sha256)
    return undefined;
  return jsonOf(bytes);
}

/** What the admitted description asks of the delivery, or `undefined` when it is no longer the admitted one. */
export function admittedDemands(target: AdmittedTarget): DeliveryDemands | undefined {
  const parsed = parseTargetDemands(admittedDescription(target));
  return parsed.ok ? parsed.demands : undefined;
}
