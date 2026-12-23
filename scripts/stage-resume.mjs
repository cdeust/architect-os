// @ts-check
// A hosted stage that stopped before its end goes on in a later attempt of its run (journal 426). GitHub keeps the outputs
// of the jobs that succeeded, so the reservation of the accepted merge stays the one of its first attempt.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { findCredentialInBytes } from '@architect-os/sandbox';

const pausedSchema = z.strictObject({
  /** The attempt that stopped. */
  attempt: z.int().positive(),
  /** The name of the session it kept. */
  session: z.string(),
});
// source: https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
const jobsSchema = z.object({
  jobs: z.array(
    z.object({
      name: z.string(),
      run_attempt: z.int().positive(),
      completed_at: z.string().nullable(),
      steps: z.array(z.object({ name: z.string(), conclusion: z.string().nullable() })).default([]),
    }),
  ),
});
const NUMBER = /^[1-9][0-9]*$/;

/** @typedef {{ job: string, step: string }} PaidStep the step of a job that starts the sessions */
/** @typedef {Record<string, string | undefined>} Environment */

/**
 * Every job of every attempt of the run, page after page.
 * @param {Environment} env @param {typeof fetch} transport
 */
async function jobsOf(env, transport) {
  const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run, GITHUB_TOKEN: token } = env;
  const url = `https://api.github.com/repos/${repository}/actions/runs/${run}/jobs?filter=all&per_page=100`;
  const jobs = [];
  for (let page = 1; ; page++) {
    const response = await transport(`${url}&page=${page}`, {
      redirect: 'error',
      headers: { accept: 'application/vnd.github+json', authorization: 'Bearer ' + token },
    });
    if (!response.ok) throw Error('STAGE_HISTORY_UNREAD');
    jobs.push(...jobsSchema.parse(await response.json()).jobs);
    if (!response.headers.get('link')?.includes('rel="next"')) return jobs;
  }
}

/**
 * The last attempt before this one whose paid step started, or none. A step GitHub skipped never started: the network or
 * the runner failed before it, and nothing was paid. An attempt also lists the jobs it did not run, each a copy that has
 * the number of that attempt and the end of the original (run 51194495549, read on 23 December 2026): a job counts for
 * the first attempt that lists its end.
 * @param {Environment} env @param {PaidStep} paid @param {number} from @param {number} before
 * @param {typeof fetch} transport
 */
async function lastStart(env, { job, step }, from, before, transport) {
  if (from === before) return undefined;
  /** @type {Map<string | null, number>} */
  const firsts = new Map();
  for (const { name, run_attempt, completed_at, steps } of await jobsOf(env, transport)) {
    const started = steps.some((entry) => entry.name === step && entry.conclusion !== 'skipped');
    if (name !== job || !started || run_attempt >= before) continue;
    firsts.set(completed_at, Math.min(run_attempt, firsts.get(completed_at) ?? run_attempt));
  }
  const last = Math.max(...firsts.values());
  return last >= from ? last : undefined;
}

/** @param {string} folder what an earlier attempt kept, as its artifact was downloaded */
function readPaused(folder) {
  try {
    return pausedSchema.parse(JSON.parse(readFileSync(join(folder, 'paused.json'), 'utf8')));
  } catch {
    return undefined;
  }
}

/**
 * What an attempt does with the merge its run reserved, from yes and no alone (journal 427).
 * @param {{ paid: boolean, kept: boolean, person: boolean }} facts an earlier attempt started the paid sessions; what it
 * kept is here; a person asked for this attempt, not a program
 */
export function takeUpOf({ paid, kept, person }) {
  if (!paid) return 'start';
  if (kept) return 'resume';
  return person ? 'start' : 'refuse';
}

/**
 * What this attempt does with the merge its run reserved: `start` when no attempt spent anything on it; the session to
 * resume when the last that did kept one. When neither holds, the sessions of that attempt are lost. A person who asks
 * GitHub to run it again decides to pay for it again; no program does.
 * @param {Environment} env @param {PaidStep} paid @param {string} folder @param {typeof fetch} [transport]
 * @returns {Promise<{ mode: 'start' } | { mode: 'resume', session: string }>}
 */
export async function takeUp(env, paid, folder, transport = fetch) {
  const { STAGE_ATTEMPT: reserved, GITHUB_RUN_ATTEMPT: attempt, GITHUB_TRIGGERING_ACTOR: actor } = env;
  if (!reserved || !attempt || !NUMBER.test(reserved) || !NUMBER.test(attempt) || +reserved > +attempt)
    throw Error('SPEC_ATTEMPT_MISMATCH');
  const spent = await lastStart(env, paid, +reserved, +attempt, transport);
  const paused = readPaused(folder);
  const mode = takeUpOf({
    paid: spent !== undefined,
    kept: paused !== undefined && paused.attempt === spent,
    person: actor !== undefined && actor !== '' && !actor.endsWith('[bot]'),
  });
  if (mode === 'refuse') throw Error('SPEC_ATTEMPT_MISMATCH');
  return mode === 'resume'
    ? { mode, session: /** @type {{ session: string }} */ (paused).session }
    : { mode };
}

/** @param {string} directory @returns {{ path: string, bytes: Buffer }[]} every file under it, none through a link */
function filesOf(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true }).flatMap((entry) => {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory()) return [];
    if (!entry.isFile()) throw Error('STAGE_SESSION_UNSAFE');
    return [{ path: path.slice(directory.length + 1), bytes: readFileSync(path) }];
  });
}

/** @param {string} directory @param {{ path: string, bytes: Uint8Array }[]} files */
function writeFiles(directory, files) {
  for (const { path, bytes } of files) {
    mkdirSync(dirname(join(directory, path)), { recursive: true, mode: 0o700 });
    writeFileSync(join(directory, path), bytes, { flag: 'wx', mode: 0o600 });
  }
}

/**
 * Keep the whole folder of a session that waits for the model, so that a later attempt goes on from it on another runner.
 * The repository and its intents are public, and so is what their prompts quote; one credential shape withholds all of it.
 * @param {{ attempt: number, session: string }} paused @param {string} directory the private folder of the session
 * @param {string} output a folder this call creates
 */
export function keepPaused(paused, directory, output) {
  const files = filesOf(directory);
  if (files.some(({ bytes }) => findCredentialInBytes(bytes))) throw Error('STAGE_SESSION_WITHHELD');
  mkdirSync(output, { mode: 0o700 });
  writeFiles(join(output, 'session'), files);
  writeFiles(output, [{ path: 'paused.json', bytes: Buffer.from(JSON.stringify(paused) + '\n') }]);
}

/** @param {string} folder what `keepPaused` wrote @param {string} directory the private folder of the session */
export function restorePaused(folder, directory) {
  writeFiles(directory, filesOf(join(folder, 'session')));
}
