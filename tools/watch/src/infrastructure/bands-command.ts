// The commands of the control bands (journal, §406): the detection, replayed by anyone or run by `bands.yml`; the
// job that holds the intent; and the record of the owner's triage. Exit codes: 0 done, 1 the owner must look (the rate
// left a flat baseline), 2 a refusal by name.
import { alertOf, holdDiagnosis, proposalBody } from '../application/diagnosis.js';
import {
  decide,
  detect,
  readingFacts,
  type DetectRun,
  type Detection,
  type Log,
} from '../application/detect.js';
import { loadForm } from '../application/maintain.js';
import { BandsRefusal } from '../domain/bands.js';
import { MaintainRefusal } from '../domain/maintain.js';
import type { CiRuns, Files } from '../domain/ports.js';
import { checkSpecimens, decided, DECISIONS, shippedFix, type Triage } from '../domain/triage.js';
import {
  ledgerText,
  parseAlert,
  parseBands,
  parseDiagnosis,
  parseFinding,
  parseLedger,
  parseMetric,
  parseSpecimens,
} from './bands-schema.js';
import { decisionsOf } from './decision-table.js';
import { parseMaintainForm } from './maintain-form.js';

export const BANDS = 'tools/watch/bands.yaml';
export const METRIC = 'tools/watch/ci-test-failure-rate.json';
export const LEDGER = 'tools/watch/triage.json';
export const SPECIMENS = 'packages/sandbox/specimens/specimens.json';
export const BANDS_USAGE =
  'usage: watch bands [--as-of <day>] | watch triage <finding.json> fix|schedule|dismiss <reason> | ' +
  'watch shipped <breach> <pull request> <specimen>';

export interface BandsHost {
  readonly repository: Files;
  readonly clock: () => Date;
  /** Receives one JSON line per fact. */
  readonly write: (line: string) => unknown;
  /** Receives what a person must read. */
  readonly warn: (line: string) => unknown;
}

export function required(files: Files, path: string): string {
  const text = files.read(path);
  if (text === undefined) throw new BandsRefusal('BANDS_FILE_MISSING', path);
  return text;
}

export const logOf =
  ({ clock, write }: BandsHost): Log =>
  (event, facts) =>
    void write(`${JSON.stringify({ at: clock().toISOString(), event, ...facts })}\n`);

/** A refusal is said by its name and exits 2. Any other error is a defect, left to the caller. */
export async function refusing(host: BandsHost, act: () => Promise<number> | number): Promise<number> {
  try {
    return await act();
  } catch (error) {
    if (!(error instanceof BandsRefusal) && !(error instanceof MaintainRefusal)) throw error;
    host.warn(`architect-os watch: ${error.message}\n`);
    return 2;
  }
}

const loadLedger = (files: Files): Triage[] => {
  const ledger = parseLedger(required(files, LEDGER));
  checkSpecimens(ledger, parseSpecimens(required(files, SPECIMENS)));
  return ledger;
};

const detection = (host: BandsHost, ci: CiRuns, today: string): DetectRun => ({
  ci,
  bands: parseBands(required(host.repository, BANDS)),
  metric: parseMetric(required(host.repository, METRIC)),
  today,
  log: logOf(host),
  decide: decisionsOf(host.repository, 'scan_rhythm'),
});

/** What the last complete day asks of a person, beyond its breaches. */
function codeOf(host: BandsHost, { latest }: Detection): number {
  if (latest?.kind === 'insufficient-history')
    host.warn(
      `::warning title=Control bands::insufficient history: ${latest.baselinePoints} measured days\n`,
    );
  if (latest?.kind !== 'flat-baseline' || !latest.departed) return 0;
  host.warn(
    '::error title=Control bands::the rate left a baseline that never moved; no distance can be measured\n',
  );
  return 1;
}

export const today = (host: BandsHost): string => host.clock().toISOString().slice(0, 10);

/** `watch bands`: the detection alone. It asks no model and changes nothing. */
export async function bandsCommand(
  operands: readonly string[],
  host: BandsHost,
  ci: CiRuns,
): Promise<number> {
  const [option, day, ...rest] = operands;
  if (option !== undefined && (option !== '--as-of' || !isDay(day) || rest.length > 0))
    throw new BandsRefusal(BANDS_USAGE);
  return codeOf(host, await detect(detection(host, ci, day ?? today(host))));
}

/** Whether the calendar holds the day: `2026-02-30` is not one, though a date can be made of it. */
const isDay = (day: string | undefined): boolean => {
  const read = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(read.getTime()) && read.toISOString().slice(0, 10) === day;
};

/** What a job of `bands.yml` gives the next, by the name of the output. */
export type Outputs = (outputs: Readonly<Record<string, string>>) => void;

/** What the thread of the incident is told of a day the gate judged nothing. */
const NO_READING = { kind: 'no-measure' };

/** The name of the file that carries the alert to the jobs after the detection. */
export const ALERT_FILE = 'alert.json';

/**
 * The job `detect`: the detection, then the choice of the one breach the model may be asked about. The alert lists every
 * commit of the day, so it travels as a file: one variable of a step holds 128 KiB, about 1,300 commits. One value a
 * line, since the session reads it with a tool that cuts a long line.
 */
export async function detectJob(
  host: BandsHost,
  ci: CiRuns,
  handed: () => Files,
  output: Outputs,
): Promise<number> {
  const run = detection(host, ci, today(host));
  const ledger = loadLedger(host.repository);
  const found = await detect(run);
  const { latest } = found;
  output({ reading: JSON.stringify(latest === undefined ? NO_READING : readingFacts(latest)) });
  const code = codeOf(host, found);
  const choice = await decide(run, found.breaches, ledger);
  if (choice.kind === 'nothing-due') return code;
  const alert = alertOf(run.metric, choice.band, choice.breach);
  handed().write(ALERT_FILE, `${JSON.stringify(alert, null, 1)}\n`);
  output({ breach: alert.breach, tools: choice.band.tools });
  return code;
}

export interface HoldInput {
  readonly alert: string | undefined;
  readonly diagnosis: string | undefined;
  readonly run: string;
  readonly attempt: string;
  readonly credential: (text: string) => string | undefined;
}

/** The job `hold`: the answer of the model becomes an intent of the queue, or a refusal by name. */
export function holdJob(host: BandsHost, queue: Files, input: HoldInput, output: Outputs): number {
  const holding = { run: input.run, attempt: input.attempt, heldAt: host.clock().toISOString() };
  const held = holdDiagnosis({
    queue,
    metric: parseMetric(required(host.repository, METRIC)),
    form: loadForm(host.repository, parseMaintainForm),
    alert: parseAlert(input.alert),
    diagnosis: parseDiagnosis(input.diagnosis, input.credential),
    holding,
    log: logOf(host),
  });
  output({
    body: proposalBody(held.text, holding),
    revert: held.revert ?? '',
    rollback: held.rollback ?? '',
  });
  return 0;
}

const areThree = (operands: readonly string[]): operands is readonly [string, string, string] =>
  operands.length === 3;

/** The operands of a command that takes three, no fewer and no more. */
function three(operands: readonly string[]): readonly [string, string, string] {
  if (!areThree(operands)) throw new BandsRefusal(BANDS_USAGE);
  return operands;
}

/** `watch triage`: records the owner's decision on a finding, at the time it is recorded. */
export function triageCommand(operands: readonly string[], host: BandsHost, files: Files): number {
  const [path, name, reason] = three(operands);
  const decision = DECISIONS.find((candidate) => candidate === name);
  if (decision === undefined) throw new BandsRefusal(BANDS_USAGE);
  const finding = parseFinding(required(files, path));
  const decidedAt = host.clock().toISOString();
  const ledger = decided(loadLedger(host.repository), finding, { decision, reason, decidedAt });
  host.repository.write(LEDGER, ledgerText(ledger));
  logOf(host)('triage', { breach: finding.breach, decision });
  return 0;
}

/** `watch shipped`: links a merged fix to the specimen that replays its incident. */
export function shippedCommand(operands: readonly string[], host: BandsHost): number {
  const [breach, pullRequest, specimen] = three(operands);
  const shipped = { pullRequest: Number(pullRequest), specimen, recordedAt: host.clock().toISOString() };
  const specimens = parseSpecimens(required(host.repository, SPECIMENS));
  const ledger = shippedFix(loadLedger(host.repository), breach, shipped, specimens);
  host.repository.write(LEDGER, ledgerText(ledger));
  logOf(host)('shipped', { breach, pullRequest: shipped.pullRequest, specimen });
  return 0;
}
