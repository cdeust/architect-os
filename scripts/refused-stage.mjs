// @ts-check
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { specHostJournal } from '@architect-os/contracts';
import { findCredentialInBytes } from '@architect-os/sandbox';

/**
 * @typedef {{ status: string, action: { reason?: string, step?: string, outcome?: { reasons: string[] },
 *   define_refusal_v1?: unknown }, activity?: unknown }} RefusedStage
 */

/** What Spec exports for a reviewed text: `01-prd.md`, then `01-prd.rev1.md` for its first revision. @param {string} name */
const exported = (name) => /^[0-9]{2}(-[a-z]+)+(\.rev[1-9][0-9]*)?\.md$/.test(name);

/** @param {string} directory */
const documents = (directory) =>
  readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && exported(entry.name))
    .map(({ name }) => ({ name, bytes: readFileSync(join(directory, name)) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));

/**
 * Spec writes no document for a Plan. Its drafts and their reviews are the replies the host received, so they are read
 * from its journal, in order: `plan-1-draft.txt`, `plan-2-review.txt`. The batch names are Spec's (`plan-actions.ts`).
 * @param {string} directory
 */
function planReplies(directory) {
  const journal = join(directory, '.host.json');
  if (!existsSync(journal)) return [];
  const { history } = specHostJournal.parse(JSON.parse(readFileSync(journal, 'utf8')));
  return history
    .flatMap(({ action, receipts }) => {
      const role =
        action.kind === 'spawn_subagents' && /^spec_plan_(draft|review)_/.exec(action.batch_id)?.[1];
      return role ? receipts.flatMap((reply) => ('raw_text' in reply ? [{ role, ...reply }] : [])) : [];
    })
    .map(({ role, raw_text }, index) => ({
      name: 'plan-' + (index + 1) + '-' + role + '.txt',
      bytes: Buffer.from(raw_text),
    }));
}

/**
 * Keep what explains a refusal: the texts under review and the reasons of the last one (§411). They come from the
 * accepted intent and from this repository, which the readers of the run already read. The journal of the session, its
 * prompts and its accounts stay in the runner. One credential shape withholds everything.
 * The refusal stays the cause the job reports: a folder that cannot be written is named, never thrown.
 *
 * @param {() => string} session finds the private folder of the planning session, inside the guard
 * @param {RefusedStage} refusal
 * @param {string} output a folder this call creates
 * @returns {string[] | 'withheld' | 'unavailable'}
 */
export function keepRefusal(session, { status, action, activity }, output) {
  try {
    const directory = session();
    const { reason, step, outcome, define_refusal_v1 } = action;
    const reasons = outcome ? outcome.reasons : [reason];
    const summary = { status, step, reasons, define_refusal_v1, activity };
    const files = [...documents(directory), ...planReplies(directory)];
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

/**
 * Run one stage and hand over any end that is not a reviewed text, with the session that explains it. An error thrown
 * on the way (a lost connection, a refused turn) is kept as `stopped` with its code, then thrown again. Only a code of
 * the host is copied: another message can quote a provider or a model.
 *
 * @template {{ status: string }} T
 * @param {string} session
 * @param {(session: string, refusal: RefusedStage) => void} onRefusal
 * @param {() => Promise<T>} run
 * @param {string} reviewed the status of a reviewed text
 */
export async function explained(session, onRefusal, run, reviewed) {
  let result;
  try {
    result = await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const reason = /^[A-Z]+(_[A-Z0-9]+)+$/.test(message) ? message : 'UNNAMED_ERROR';
    onRefusal(session, { status: 'stopped', action: { reason } });
    throw error;
  }
  if (result.status !== reviewed) onRefusal(session, /** @type {any} */ (result));
  return result;
}
