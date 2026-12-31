// @ts-check
// What the public log says of each pass of a hosted Build, and what a person downloads when none was accepted (journal
// 446). The log has numbers, identifiers and statuses the host validated; the texts are in an artifact, like those of a
// refused Spec or Plan (refused-stage.mjs, journal 411).
import './require-run.mjs';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { codexModelSchema } from '@architect-os/contracts';
import { findCredentialInBytes } from '@architect-os/sandbox';
import { findingLevels, ReviewVerdictSchema } from '../packages/sandbox/dist/src/review-verdict.js';
import { sessionIncident } from '../packages/sandbox/dist/src/specimen-tool.js';
import { diskName } from '../packages/sandbox/dist/src/step-outputs.js';
import { packRefused } from './build-bundle.mjs';
import { keptOf, passFolder, unchanged, writePrivate } from './build-passes.mjs';

/** @typedef {import('./build-passes.mjs').Pass} Pass */
/** @typedef {import('./hosted-build.mjs').Admission} Admission */

/** The name a session is shown by: that of a scout or a review, the role of the one that builds. */
const shown = (/** @type {{ role: string, name?: string | undefined }} */ { role, name }) => name ?? role;

/** A check that ended before it could judge the change. @param {Pass['record']['checks'][number]} check */
const unknown = ({ established }) => established === false;

/**
 * The check that could not judge the change of a pass, in words a person reads in the log of the job.
 * @param {Pass} pass
 */
export const stoppedCheck = ({ record }) => ({
  check_not_established: record.checks.find(unknown)?.name,
  meaning:
    'This check ended before it could judge the change: nothing says that the change is at fault. The pass is neither accepted nor refused, no other builder was started, and nothing is published.',
});

/**
 * The number of findings of each level. The record counts them all together for a review without a dimension, so they are
 * counted in the verdict the record binds. An invalid verdict has none.
 * @param {string} verdict
 */
function findingsByLevel(verdict) {
  const { findings } = ReviewVerdictSchema.parse(JSON.parse(verdict));
  return Object.fromEntries(
    findingLevels().map((level) => [level, findings.filter((finding) => finding.level === level).length]),
  );
}

/**
 * A pass for the public log: the checks that failed, apart from the one that could not judge the change, the sessions that
 * stopped short, and of each review its verdict, its findings by level, and the status of each criterion and claim. No text
 * of a session or of a command is in it.
 * @param {Pass} pass
 */
export function publicPass(pass) {
  const { outcome, sessions, checks, reviews, freshInputs } = pass.record;
  const kept = reviews.length === 0 ? [] : unchanged(pass, keptOf(pass));
  const stopped = sessions.filter(({ completed }) => !completed).map(shown);
  return {
    build_pass: pass.step,
    outcome,
    failed_checks: checks.filter((check) => !check.passed && !unknown(check)).map(({ name }) => name),
    ...(outcome === 'not_established' && {
      not_established_checks: checks.filter(unknown).map(({ name }) => name),
    }),
    ...(stopped.length > 0 && { stopped_short: stopped }),
    ...(freshInputs && freshInputs.reasons.length > 0 && { fresh_inputs: freshInputs.reasons }),
    reviews: reviews.map(({ name, verdict, criteria, claims }) => {
      const file = kept.find((entry) => entry.name === 'review.' + name + '.verdict.json');
      const findings = verdict !== 'invalid' && file && findingsByLevel(file.text);
      return { name, verdict, ...(findings && { findings }), criteria, claims };
    }),
  };
}

/**
 * The first session of a refused pass that no model served, with the class of the incident (`sessionIncident`). Such a
 * pass has nothing to correct: another one would meet the same account or the same outage. A scout is not one of them:
 * a pass goes on without its facts.
 * @param {Pass} pass
 */
export function unservedSession({ step, record }) {
  const streams = join(/** @type {string} */ (process.env.ARCHITECT_OS_RUN_DIR), 'tmp', 'steps', step);
  for (const session of record.sessions) {
    if (session.completed || session.role === 'scout') continue;
    const file = [session.role, session.name, 'stream.jsonl'].filter(Boolean).join('.');
    const incident = sessionIncident(readFileSync(join(streams, diskName(file)), 'utf8'));
    if (incident !== undefined) return { session: shown(session), incident };
  }
  return undefined;
}

/** What says why the Build stopped, beside its evidence. */
const SUMMARY = 'refusal.json';

/** @param {unknown} summary */
const written = (summary) => JSON.stringify(summary, null, 2) + '\n';

// Only this projection can leave the host before Step has checked and sealed the pass.
// In particular no answer, provider error, credentials, response id or estimated cost.
const turn = z.strictObject({
  role: z.enum(['build', 'review']),
  model: codexModelSchema,
  status: z.enum([
    'served',
    'invalid',
    'rate_limited',
    'credit_exhausted',
    'budget_refused',
    'model_mismatch',
    'stopped',
    'unanswered',
    'interrupted',
  ]),
  usage: z
    .strictObject({ inputTokens: z.int().nonnegative(), outputTokens: z.int().nonnegative() })
    .nullable(),
});

/**
 * Persist each observation before any edits or subsequent call, even if Step cannot commit
 * this pass. A later refusal replaces the whole folder and takes these observations with it.
 * @param {Admission} first @param {string} output
 */
export function openaiTrace({ base, parent }, output) {
  /** @type {z.infer<typeof turn>[]} */
  const turns = [];
  /** @type {ReturnType<typeof publicPass>[]} */
  let passes = [];
  return {
    turns,
    /** @param {typeof passes} lines */
    retained(lines) {
      passes = lines;
    },
    /** @param {unknown} observation */
    record(observation) {
      turns.push(turn.parse(observation));
      const text = written({ step: base, start: parent, reason: 'BUILD_STOPPED', passes, openai: turns });
      if (findCredentialInBytes(Buffer.from(text))) throw Error('BUILD_TRACE_REFUSED');
      const name = SUMMARY + '.draft';
      writePrivate(output, [{ name, text }]);
      renameSync(join(output, name), join(output, SUMMARY));
    },
  };
}

/**
 * Keep what explains a Build no pass has ended yet: the commits of its refused passes, the verdicts, the check outputs and
 * the claims their records bind, and the lines of the public log. The folder is replaced whole at each refusal, and names
 * `BUILD_STOPPED` until the job says why it ends (`nameTheStop`): a job GitHub stops says nothing more. One credential
 * shape withholds everything, what an earlier refusal kept included. The refusal stays the cause the job reports: what
 * cannot be kept is named, never thrown, and what was kept before stays.
 * @param {Admission} first @param {readonly { pass: Pass, line: ReturnType<typeof publicPass> }[]} refused
 * @param {string} output
 * @param {ReturnType<typeof openaiTrace>} [trace]
 * @returns {string[] | 'withheld' | 'unavailable'}
 */
export function keepRefusedBuild({ base, parent, worktree }, refused, output, trace) {
  const draft = output + '.draft';
  try {
    const passes = refused.map(({ pass }) => ({ pass, kept: keptOf(pass) }));
    const lines = refused.map(({ line }) => line);
    const summary = written({
      step: base,
      start: parent,
      reason: 'BUILD_STOPPED',
      passes: lines,
      openai: trace?.turns,
    });
    const files = passes.map(({ pass, kept }) => ({ folder: passFolder(draft, pass), kept }));
    files.unshift({ folder: draft, kept: [{ name: SUMMARY, text: summary }] });
    if (files.some(({ kept }) => kept.some(({ text }) => findCredentialInBytes(Buffer.from(text))))) {
      trace?.retained([]);
      rmSync(output, { recursive: true, force: true });
      return 'withheld';
    }
    for (const { pass, kept } of passes) unchanged(pass, kept);
    rmSync(draft, { recursive: true, force: true });
    for (const { folder, kept } of files) writePrivate(folder, kept);
    packRefused(worktree, join(draft, 'work.bundle'), { step: base, parent });
    rmSync(output, { recursive: true, force: true });
    renameSync(draft, output);
    trace?.retained(lines);
    return [
      'work.bundle',
      ...files.flatMap(({ folder, kept }) =>
        kept.map(({ name }) => join(folder, diskName(name)).slice(draft.length + 1)),
      ),
    ];
  } catch {
    return 'unavailable';
  }
}

/** Write in the evidence, if there is any, the code the job ends with. @param {string} output @param {string} reason */
export function nameTheStop(output, reason) {
  const file = join(output, SUMMARY);
  if (existsSync(file)) writeFileSync(file, written({ ...JSON.parse(readFileSync(file, 'utf8')), reason }));
}
