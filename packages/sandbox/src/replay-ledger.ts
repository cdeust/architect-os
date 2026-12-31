/** The private chain of the operator's replay decisions. Only the operator can open the next series: the name of a
 * decision is determined by the previous one. No caller-supplied counter, mutable pointer or selection of older grants. */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { exclusive } from './host-lock.js';
import { publishPrivate } from './private-publication.js';
import { readPrivateText } from './private-text.js';
import { codexModelSchema } from './step-file.js';
import { sha256 } from './step-record.js';

export const approvalRequired = 'NATIVE_SPECIMEN_APPROVAL_REQUIRED';
const decisionOn = (model: z.ZodType<string>) =>
  z
    .strictObject({
      previous: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .nullable(),
      launcher_commit: z.string().regex(/^[a-f0-9]{40}$/),
      host_policy_sha256: z.string().regex(/^[a-f0-9]{64}$/),
      build: model,
      review: model,
    })
    .refine((pair) => pair.build !== pair.review);
/** What the operator may decide now: only the models this version admits. */
export const replayDecision = () => decisionOn(codexModelSchema);
export type ReplayDecision = z.infer<ReturnType<typeof decisionOn>>;
/** What they decided once: a model that was admitted then and has left the list since keeps its place in the chain. */
const recordedDecision = () => decisionOn(z.string());
const successor = (previous: string | null) => (previous ?? 'first') + '.json';

/** The last decision of `ledger`, whose every file must be one link of the chain. */
export function lastDecision(ledger: string) {
  const entries = readdirSync(ledger);
  const files = new Set(entries);
  let latest: { digest: string; value: ReplayDecision } | undefined;
  let previous: string | null = null;
  for (const _ of entries) {
    const name = successor(previous);
    if (!files.delete(name)) throw Error(approvalRequired);
    const text = readPrivateText(join(ledger, name), process.getuid!(), approvalRequired);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw Error('OPENAI_INVALID_SETTING');
    }
    const { value, digest } = z.strictObject({ value: recordedDecision(), digest: z.string() }).parse(parsed);
    if (value.previous !== previous || digest !== sha256(JSON.stringify(value)))
      throw Error(approvalRequired);
    latest = { value, digest };
    previous = digest;
  }
  return latest;
}

/**
 * Runs `operation` while no other process of this host publishes a decision or reserves an observation. It covers local
 * reads and writes only, never the catalogue or a session. The lock is a sibling of the ledger, which holds decisions
 * alone.
 */
export const whileLedgerHolds = <T>(ledger: string, operation: () => T | Promise<T>): Promise<T> =>
  exclusive(ledger + '.lock', 'NATIVE_SPECIMEN_LOCK', operation);

/**
 * Publishes the decision of `propose` if it is still `approved`, the text the operator confirmed. It replaces nothing:
 * `propose` has just read, under the lock, a chain whose last decision has no successor.
 */
export const publishDecision = (ledger: string, approved: string, propose: () => ReplayDecision) =>
  whileLedgerHolds(ledger, () => {
    const value = propose();
    if (JSON.stringify(value) !== approved) throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
    const text = JSON.stringify({ value, digest: sha256(approved) }) + '\n';
    publishPrivate(join(ledger, successor(value.previous)), text, ledger + '.next');
  });
