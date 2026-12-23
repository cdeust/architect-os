// The recurring scan of the codebase (journal, §421; the playbook, "Recurring codebase scans"). The repository is cut into
// areas, each read again after its own number of days. Which area is due is a function of the runs GitHub kept.
import { dayAfter, type BandIntent } from './bands.js';

export interface Area {
  readonly id: string;
  /** The committed files of the area, as an expression over their paths. */
  readonly files: string;
  readonly everyDays: number;
}

export interface Scans {
  readonly workflow: string;
  readonly repository: string;
  readonly branch: string;
  readonly events: readonly string[];
  /** Calls of the model over seven days, whatever the areas due. */
  readonly perWeek: number;
  /** The most exposed first: the order of the first pass, which is the baseline. */
  readonly areas: readonly Area[];
  /** The committed files no area reads: texts, scenarios, records. */
  readonly unscanned: string;
  readonly intent: Omit<BandIntent, 'answers'>;
}

/** The files of an area among the committed ones. */
export function filesOf({ files }: Area, unscanned: string, committed: readonly string[]): string[] {
  const [inside, outside] = [new RegExp(files), new RegExp(unscanned)];
  return committed.filter((path) => inside.test(path) && !outside.test(path));
}

/** One call of the model for an area, and whether its result reached the alerts of the repository. */
export interface ScanCall {
  readonly area: string;
  readonly day: string;
  readonly published: boolean;
}

export type ScanChoice =
  | { readonly kind: 'scan'; readonly area: Area }
  | { readonly kind: 'nothing-due' }
  | { readonly kind: 'budget-spent'; readonly area: Area };

/** The days a run looks back on: as many as the slowest area waits. */
export const lookBackOf = ({ areas }: Scans): number => Math.max(...areas.map(({ everyDays }) => everyDays));

/**
 * The due area whose last call is the oldest, one never called first. A call that failed counts as a call: an area
 * whose scan fails every time takes its turn after the others instead of keeping them out.
 */
export function nextArea({ areas, perWeek }: Scans, calls: readonly ScanCall[], today: string): ScanChoice {
  const lastCall = (id: string): string =>
    calls
      .filter(({ area }) => area === id)
      .map(({ day }) => day)
      .sort()
      .at(-1) ?? '';
  const fresh = ({ id, everyDays }: Area): boolean =>
    calls.some(({ area, published, day }) => area === id && published && dayAfter(day, everyDays) > today);
  const [area] = areas
    .filter((candidate) => !fresh(candidate))
    .sort((a, b) => lastCall(a.id).localeCompare(lastCall(b.id)));
  if (area === undefined) return { kind: 'nothing-due' };
  const recent = calls.filter(({ day }) => dayAfter(day, 7) > today);
  return { kind: recent.length < perWeek ? 'scan' : 'budget-spent', area };
}
