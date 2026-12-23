// The two jobs of `codebase-scan.yml` that hold no model (journal, §421): the choice of the area, and the intent of its
// new alerts. Exit codes, as for the control bands: 0 done, 2 a refusal by name.
import { chooseArea, holdAlerts } from '../application/scan.js';
import { loadForm } from '../application/maintain.js';
import { BandsRefusal } from '../domain/bands.js';
import type { CiRuns, Files } from '../domain/ports.js';
import { filesOf } from '../domain/scan.js';
import { logOf, required, today, type BandsHost, type Outputs } from './bands-command.js';
import { parseMaintainForm } from './maintain-form.js';
import { parseAlerts, parseScans } from './scan-schema.js';

export const SCANS = 'tools/watch/scans.json';

/** The job `select`: the area that is due, and its files among the committed ones, one path a line. */
export async function selectJob(
  host: BandsHost,
  ci: CiRuns,
  committed: string,
  output: Outputs,
): Promise<number> {
  const scans = parseScans(required(host.repository, SCANS));
  const choice = await chooseArea({ ci, scans, today: today(host), log: logOf(host) });
  if (choice.kind !== 'scan') return 0;
  const files = filesOf(choice.area, scans.unscanned, committed.split('\n'));
  if (files.length === 0) throw new BandsRefusal('SCAN_AREA_EMPTY', choice.area.id);
  output({ area: choice.area.id, files: JSON.stringify(files) });
  return 0;
}

export interface AlertsInput {
  readonly area: string;
  readonly alerts: string;
  readonly run: string;
  readonly attempt: string;
  readonly sha: string;
}

/** The job `hold`: new alerts become one intent of the queue. The workflow starts it for at least one. */
export function holdAlertsJob(host: BandsHost, queue: Files, input: AlertsInput): number {
  const scans = parseScans(required(host.repository, SCANS));
  if (!scans.areas.some(({ id }) => id === input.area)) throw new BandsRefusal('SCAN_AREA_UNKNOWN');
  holdAlerts({
    queue,
    scans,
    form: loadForm(host.repository, parseMaintainForm),
    found: { ...input, alerts: parseAlerts(input.alerts) },
    log: logOf(host),
  });
  return 0;
}
