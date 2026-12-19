import { readBoundedFile } from '@architect-os/sandbox/private-text';

/** The largest expected snapshot or Spec projection `plan prepare-impact` reads. */
const IMPACT_FILE_BYTES = 64 * 1024;
/** A path that names no regular file of `IMPACT_FILE_BYTES` at most: missing, a link, a FIFO, a folder, too large. */
const UNREADABLE = 'PLAN_IMPACT_CONTEXT_UNREADABLE';

/** A document the operator kept, read as JSON, or the refusal that names why it was not. */
export type ImpactJson = { readonly json: unknown } | { readonly refused: string };

/**
 * An expected snapshot or a Spec impact projection the operator kept (journal §294), read through the host's one
 * reader of a named file (no final link followed, a regular file of 64 KiB at most), then as strict UTF-8 JSON.
 */
export function readImpactJson(path: string): ImpactJson {
  let bytes: Buffer;
  try {
    bytes = readBoundedFile(path, IMPACT_FILE_BYTES, UNREADABLE, () => true);
  } catch {
    return { refused: UNREADABLE };
  }
  try {
    return { json: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    return { refused: 'PLAN_IMPACT_CONTEXT_INVALID' };
  }
}
