import { dirname, join } from 'node:path';

import { canaryViolations } from '../domain/canary.js';
import { inPerimeter, type MutantRecord, type MutationReport } from '../domain/mutation.js';
import { replayCases, type ReplayEntry } from '../domain/replay.js';
import { limitAlarm, runLimitMs, type ReplayLimit } from '../domain/replay-limit.js';
import { CONFIG_PATH, type GateConfig } from './config.js';
import type { GateContext } from './gate-context.js';
import { jsonText } from './json.js';
import { parseMutationReport } from './mutation-report.js';
import { CucumberRunner, recordedRun, replayAll, sha256 } from './replay.js';
import { parseReplayLimit, REPLAY_LIMIT } from './replay-limit.js';
import { discardTimings, openTimingJournal, type FreshReceipt } from './timing-journal.js';

type Settings = NonNullable<GateConfig['replay']>;

/** The mutation report replayed, its bytes, and the bound of a run of the suite it counts. */
interface Replayed {
  readonly settings: Settings;
  readonly report: MutationReport;
  readonly text: string;
  readonly limit: ReplayLimit;
}

/**
 * `test-gate replay`: replays the verdicts of the mutation report in the perimeter of rule 5 and the canary, writes the
 * record `check` reads, and returns 1 when a verdict or the canary is contradicted.
 */
export async function replayCommand(context: GateContext): Promise<number> {
  const { config, workspace, refuse } = context;
  const settings = config.replay;
  if (settings === undefined) return refuse(`${CONFIG_PATH} ne déclare pas de rejeu`);
  workspace.remove(settings.record);
  // Not `timings.json`: a lane of the hosted gate writes that name, with another shape, beside its own receipt.
  const fresh = discardTimings(workspace, join(dirname(settings.record), 'replay-runs.json'));
  const replayed = admitted(context, settings);
  if ('failure' in replayed) return refuse(replayed.failure);
  const mutants = await replayDue(context, replayed, fresh);
  workspace.write(settings.record, jsonText({ report: sha256(replayed.text), mutants }));
  return summarize(context, mutants, replayed);
}

/**
 * The mutation report, readable, and the bound of a run: the suite must still fit the ceiling of a run with the margin
 * the file states, before any run is started.
 */
function admitted(context: GateContext, settings: Settings): Replayed | { readonly failure: string } {
  const { config, workspace } = context;
  const bytes = workspace.readBytes(config.reports.mutation);
  const text =
    bytes === null ? null : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const report = text === null ? { failure: `${config.reports.mutation} absent` } : parseMutationReport(text);
  if ('failure' in report) return { failure: `rapport de mutation illisible : ${report.failure}` };
  const limit = parseReplayLimit(workspace.read(REPLAY_LIMIT), settings.limitMs);
  if ('failure' in limit) return { failure: `${REPLAY_LIMIT} : ${limit.failure}` };
  const alarm = limitAlarm(limit, report.tests.size, REPLAY_LIMIT);
  if (alarm !== null) return { failure: alarm };
  return { settings, report, text: text as string, limit };
}

/**
 * The verdicts of the canary and of the perimeter of the change, replayed in the work directory. The duration of each
 * run is appended to the journal beside the record as it ends; the receipt of runs is formed from it once the replay
 * ended or threw (timing-journal.ts): recorded, never judged.
 */
async function replayDue(
  context: GateContext,
  replayed: Replayed,
  fresh: FreshReceipt,
): Promise<ReplayEntry[]> {
  const { config, workspace, root } = context;
  const { settings, report, limit } = replayed;
  const canary = config.canary;
  const { perimeter } = context.scope();
  const selected = (file: string, mutant: MutantRecord) =>
    file === canary?.file || inPerimeter(perimeter, file, mutant);
  const due = replayCases(report, selected);
  workspace.remove(settings.work);
  const runner = new CucumberRunner(root, settings.profile, workspace.path(settings.work));
  const journal = openTimingJournal(workspace, fresh, { report: sha256(replayed.text) }, ['runs']);
  try {
    // The bound of a run follows the scenarios of the report, under the ceiling the gate states.
    return await replayAll(due, workspace, runner, runLimitMs(limit, report.tests.size), {
      onRun: (run) => journal.record('runs', recordedRun(run)),
    });
  } finally {
    journal.close();
  }
}

/** The record's summary: each divergence and each refusal of the canary, red when there is any. */
function summarize(context: GateContext, mutants: readonly ReplayEntry[], replayed: Replayed): number {
  const { config } = context;
  const { settings, report } = replayed;
  const divergent = mutants.filter((entry) => entry.divergence !== null);
  const wrongCanary = config.canary === undefined ? [] : canaryViolations(config.canary, report);
  context.out.write(
    [
      `rejeu : ${mutants.length} mutant(s), ${divergent.length} divergence(s) -> ${settings.record}`,
      ...divergent.map((entry) => `- ${entry.file} #${entry.id} ${entry.status} : ${entry.divergence}`),
      ...wrongCanary.map((violation) => `- ${violation.text}`),
      '',
    ].join('\n'),
  );
  return divergent.length === 0 && wrongCanary.length === 0 ? 0 : 1;
}
