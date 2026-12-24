// @ts-check
// What the public log says of each pass of a hosted Build, and what a person downloads when none was accepted (journal
// 446). The log has numbers, identifiers and statuses the host validated; the texts are in an artifact, like those of a
// refused Spec or Plan (refused-stage.mjs, journal 411).
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findCredentialInBytes } from '@architect-os/sandbox';
import { findingLevels, ReviewVerdictSchema } from '../packages/sandbox/dist/src/review-verdict.js';
import { sessionIncident } from '../packages/sandbox/dist/src/specimen-tool.js';
import { packRefused } from './build-bundle.mjs';
import { keptOf, passFolder, unchanged, writePrivate } from './build-passes.mjs';

/** @typedef {import('./build-passes.mjs').Pass} Pass */
/** @typedef {import('./hosted-build.mjs').Admission} Admission */

/** The name a session is shown by: that of a scout or a review, the role of the one that builds. */
const shown = (/** @type {{ role: string, name?: string | undefined }} */ { role, name }) => name ?? role;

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
 * A pass for the public log: the checks that failed, the sessions that stopped short, and of each review its verdict, its
 * findings by level, and the status of each criterion and claim. No text of a session or of a command is in it.
 * @param {Pass} pass
 */
export function publicPass(pass) {
  const { outcome, sessions, checks, reviews, freshInputs } = pass.record;
  const kept = reviews.length === 0 ? [] : unchanged(pass, keptOf(pass));
  const stopped = sessions.filter(({ completed }) => !completed).map(shown);
  return {
    build_pass: pass.step,
    outcome,
    failed_checks: checks.filter(({ passed }) => !passed).map(({ name }) => name),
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
    const incident = sessionIncident(readFileSync(join(streams, file), 'utf8'));
    if (incident !== undefined) return { session: shown(session), incident };
  }
  return undefined;
}

/**
 * Keep what explains a Build that no pass ended: the commits of its passes, the verdicts, the check outputs and the claims
 * their records bind, and the lines of the public log. One credential shape withholds everything. The refusal stays the
 * cause the job reports: what cannot be kept is named, never thrown.
 * @param {Admission} first @param {readonly { pass: Pass, line: ReturnType<typeof publicPass> }[]} refused
 * @param {string} reason the code the job ends with @param {string} output a folder this call creates
 * @returns {string[] | 'withheld' | 'unavailable'}
 */
export function keepRefusedBuild({ base, parent, worktree }, refused, reason, output) {
  try {
    const passes = refused.map(({ pass }) => ({ pass, kept: keptOf(pass) }));
    const summary = { step: base, start: parent, reason, passes: refused.map(({ line }) => line) };
    const files = passes.map(({ pass, kept }) => ({ folder: passFolder(output, pass), kept }));
    files.unshift({
      folder: output,
      kept: [{ name: 'refusal.json', text: JSON.stringify(summary, null, 2) + '\n' }],
    });
    if (files.some(({ kept }) => kept.some(({ text }) => findCredentialInBytes(Buffer.from(text)))))
      return 'withheld';
    for (const { pass, kept } of passes) unchanged(pass, kept);
    for (const { folder, kept } of files) writePrivate(folder, kept);
    packRefused(worktree, join(output, 'work.bundle'), { step: base, parent });
    return [
      'work.bundle',
      ...files.flatMap(({ folder, kept }) =>
        kept.map(({ name }) => join(folder, name).slice(output.length + 1)),
      ),
    ];
  } catch {
    return 'unavailable';
  }
}
