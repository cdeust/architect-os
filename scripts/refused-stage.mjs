// @ts-check
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findCredentialInBytes } from '@architect-os/sandbox';

/**
 * @typedef {{ status: string, action: { reason?: string, step?: string, outcome?: { reasons: string[] },
 *   define_refusal_v1?: unknown }, activity?: unknown }} RefusedStage
 */

/** What Spec exports for a reviewed text: `01-prd.md`, then `01-prd.rev1.md` for its first revision. @param {string} name */
const exported = (name) => /^[0-9]{2}(-[a-z]+)+(\.rev[1-9][0-9]*)?\.md$/.test(name);

/**
 * Keep what explains a refusal: the documents Spec wrote for its reviews and the reasons of the last one (§411).
 * They come from the accepted intent and from this repository, which the readers of the run already read. The journal
 * of the session, its prompts and its accounts stay in the runner. One credential shape withholds everything.
 * The refusal stays the cause the job reports: a folder that cannot be written is named, never thrown.
 *
 * @param {string} directory the private folder of the planning session
 * @param {RefusedStage} refusal
 * @param {string} output a folder this call creates
 * @returns {string[] | 'withheld' | 'unavailable'}
 */
export function keepRefusal(directory, { status, action, activity }, output) {
  try {
    const { reason, step, outcome, define_refusal_v1 } = action;
    const reasons = outcome ? outcome.reasons : [reason];
    const summary = { status, step, reasons, define_refusal_v1, activity };
    const files = readdirSync(directory)
      .filter(exported)
      .sort()
      .map((name) => ({ name, bytes: readFileSync(join(directory, name)) }));
    files.push({ name: 'refusal.json', bytes: Buffer.from(JSON.stringify(summary, null, 2) + '\n') });
    if (files.some(({ bytes }) => findCredentialInBytes(bytes))) return 'withheld';
    mkdirSync(output, { mode: 0o700 });
    for (const { name, bytes } of files)
      writeFileSync(join(output, name), bytes, { flag: 'wx', mode: 0o600 });
    return files.map(({ name }) => name);
  } catch {
    return 'unavailable';
  }
}
