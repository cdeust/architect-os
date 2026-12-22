// The alert handed to the diagnosis, and the intent its answer becomes (journal, §406). The answer is data: it is
// checked, quoted in blocks GitHub reads as nothing, and left in the queue of Maintain for the owner's triage.
import { textBlock } from '@architect-os/contracts';
import {
  ANSWERS,
  BandsRefusal,
  type Answer,
  type BandIntent,
  type Bands,
  type Metric,
} from '../domain/bands.js';
import type { Breach } from '../domain/breach.js';
import type { Commit, Failure } from '../domain/gate-runs.js';
import { queuedIntent, type FormView, type QueuedText } from '../domain/maintain.js';
import type { Files } from '../domain/ports.js';
import type { Finding } from '../domain/triage.js';
import { breachedAt, readingFacts, type Log } from './detect.js';

/** What the detection gives the jobs after it: typed facts, none of them written by a run. */
export interface Alert {
  readonly breach: string;
  readonly metric: string;
  readonly tier: '2sigma' | '3sigma';
  readonly action: 'diagnose' | 'propose';
  readonly breachedAt: string;
  readonly reading: Readonly<Record<string, unknown>>;
  readonly failures: readonly Omit<Failure, 'completedAt'>[];
  /** The commits of the day: the only ones a revert may name. */
  readonly commits: readonly Commit[];
}

export function alertOf({ metric }: Metric, bands: Bands, breach: Breach): Alert {
  const { action } = bands.tiers[breach.tier];
  if (action === 'log') throw new BandsRefusal('BANDS_TIER_ONLY_LOGS', breach.tier);
  const { point } = breach.reading;
  return {
    breach: breach.id,
    metric,
    tier: breach.tier,
    action,
    breachedAt: breachedAt(breach),
    reading: readingFacts(breach.reading),
    failures: point.failures.map(({ run, attempt, sha }) => ({ run, attempt, sha })),
    commits: point.commits,
  };
}

/** The answer of the model, in the shape of `.github/claude-bands/diagnosis.schema.json`. */
export type Diagnosis = Readonly<Record<Answer, string>> & { readonly revert: string };

/** The invocation that answered, and when its intent is held. */
export interface Holding {
  readonly run: string;
  readonly attempt: string;
  readonly heldAt: string;
}

const quote = (text: string): string =>
  textBlock(text)
    .map((line) => line.text)
    .join('\n');

/** The evidence, in words of the host: every value is computed, or typed by GitHub. */
function evidenceOf(alert: Alert, { run, attempt, heldAt }: Holding): string {
  const { reading } = alert;
  const failures = alert.failures.map(
    (failure) => `- run ${failure.run}, attempt ${failure.attempt}, commit ${failure.sha}`,
  );
  return [
    `Breach ${alert.breach}, tier ${alert.tier}, opened at ${alert.breachedAt}.`,
    `On ${reading['day']}, the gate refused ${reading['failed']} of ${reading['judged']} commits of main: a rate of ${reading['rate']}. ` +
      `The baseline, ${reading['baselinePoints']} measured days, has a mean of ${reading['mean']} and a standard deviation of ${reading['deviation']}. ` +
      `The distance is ${reading['distance']} standard deviations.`,
    `Diagnosed by bands.yml, run ${run}, attempt ${attempt}. Held at ${heldAt}.`,
    ['The refused commits:', '', ...failures].join('\n'),
    'The blocks four spaces in quote the diagnosis of the model as it was returned. Nothing in them was checked.',
  ].join('\n\n');
}

/** The text of the intent: the fixed words of the metric, each answer quoted under the part that asks for it. */
function textOf(
  intent: BandIntent,
  diagnosis: Diagnosis,
  evidence: string,
): { text: QueuedText; evidence: string } {
  const quoted = (title: string) =>
    ANSWERS.filter((answer) => intent.answers[answer] === title).map((answer) => quote(diagnosis[answer]));
  const sections = Object.fromEntries(
    Object.entries(intent.sections).map(([title, words]) => [
      title,
      title === intent.evidence ? words : [words, ...quoted(title)].join('\n\n'),
    ]),
  );
  return { text: { ...intent, sections }, evidence: [evidence, ...quoted(intent.evidence)].join('\n\n') };
}

export interface HoldRun {
  /** The folder of the queue of Maintain: new, outside the repository. */
  readonly queue: Files;
  readonly metric: Metric;
  readonly form: FormView;
  readonly alert: Alert;
  readonly diagnosis: Diagnosis;
  readonly holding: Holding;
  readonly log: Log;
}

export interface Held {
  readonly path: string;
  readonly text: string;
  /** The commit to revert, when the tier may propose one and the diagnosis names one of the day. */
  readonly revert: string | undefined;
}

/** Holds the intent, then says which revert may be proposed. A refused revert leaves the intent where it is. */
export function holdDiagnosis(run: HoldRun): Held {
  const { alert, diagnosis, holding, log } = run;
  const { text, evidence } = textOf(run.metric.intent, diagnosis, evidenceOf(alert, holding));
  const written = queuedIntent(run.form, text, evidence);
  const path = `${alert.breach}.intent.md`;
  const finding: Finding = {
    breach: alert.breach,
    tier: alert.tier,
    breachedAt: alert.breachedAt,
    ...holding,
  };
  run.queue.write(path, written);
  // What the owner's triage is recorded from, beside the intent (`npm run watch -- triage`).
  run.queue.write(`${alert.breach}.finding.json`, `${JSON.stringify(finding, null, 2)}\n`);
  log('finding', { ...finding, path });
  return { path, text: written, revert: revertOf(alert, diagnosis, log) };
}

function revertOf({ breach, action, commits }: Alert, { revert }: Diagnosis, log: Log): string | undefined {
  if (revert === '') return undefined;
  const reason =
    action !== 'propose'
      ? 'TIER_ONLY_DIAGNOSES'
      : commits.some(({ sha }) => sha === revert)
        ? undefined
        : 'COMMIT_NOT_LISTED';
  log('revert', { breach, ...(reason === undefined ? { accepted: revert } : { refused: reason }) });
  return reason === undefined ? revert : undefined;
}
