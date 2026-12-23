// The two jobs of `codebase-scan.yml` that hold no model (journal, §421): the choice of the parts, and the intent of their
// new alerts. Exit codes, as for the control bands: 0 done, 2 a refusal by name.
import { chooseParts, holdAlerts } from '../application/scan.js';
import { loadForm } from '../application/maintain.js';
import type { CiRuns, Files } from '../domain/ports.js';
import { logOf, required, today, type BandsHost, type Outputs } from './bands-command.js';
import { decisionsOf } from './decision-table.js';
import { parseMaintainForm } from './maintain-form.js';
import { parseAlerts, parseCommitted, parsePart, parseScans } from './scan-schema.js';

export const SCANS = 'tools/watch/scans.json';
/** In the state of the run: what the step before listed, and what the jobs of a part read. */
export const COMMITTED = 'committed.txt';
export const PARTS = 'scan-parts.json';

/**
 * The job `select`: the parts that are due, by name, for the matrix; and in a file, the paths of each area and part, and
 * the second of the choice. The paths are those of a public repository, and as many as they are: no variable and no
 * output has to hold them.
 */
export async function selectJob(host: BandsHost, ci: CiRuns, state: Files, output: Outputs): Promise<number> {
  const scans = parseScans(required(host.repository, SCANS));
  const committed = parseCommitted(required(state, COMMITTED));
  // Before the runs are read: what starts from here on is not in the choice, and a job started again looks for it
  // (`report.py admit`). GitHub writes its times by the second.
  const at = `${host.clock().toISOString().slice(0, 19)}Z`;
  const decide = decisionsOf(host.repository, 'scan_rhythm');
  const run = { ci, scans, committed, today: today(host), log: logOf(host), decide };
  const { areas, parts } = await chooseParts(run);
  const files = Object.fromEntries(parts.map((part) => [part.name, part.files]));
  state.write(PARTS, `${JSON.stringify({ at, areas, parts: files })}\n`);
  output({ parts: JSON.stringify(parts.map(({ name, area }) => ({ name, area: area.id }))) });
  return 0;
}

export interface AlertsInput {
  readonly part: string;
  readonly alerts: string;
  readonly run: string;
  readonly attempt: string;
  readonly sha: string;
}

/** The job `hold`: new alerts become one intent of the queue. The workflow starts it for at least one. */
export function holdAlertsJob(host: BandsHost, queue: Files, input: AlertsInput): number {
  const scans = parseScans(required(host.repository, SCANS));
  holdAlerts({
    queue,
    scans,
    form: loadForm(host.repository, parseMaintainForm),
    found: { ...input, part: parsePart(input.part, scans), alerts: parseAlerts(input.alerts) },
    log: logOf(host),
  });
  return 0;
}
