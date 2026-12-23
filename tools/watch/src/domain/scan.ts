// The recurring scan of the codebase (journal, §421; the playbook, "Recurring codebase scans"). The repository is
// cut into areas, each read again after its own number of days, and an area into parts, as many as its size asks for:
// one part is what one session reads. Which parts are due is a function of the runs GitHub kept.
import { dayAfter, type BandIntent } from './bands.js';
import type { Decide } from './decision.js';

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
  /** What one session is given to read. It divides the work and refuses none: a larger file is a part of its own. */
  readonly sessionBytes: number;
  /** The most exposed first: the order of the first pass, which is the baseline. */
  readonly areas: readonly Area[];
  /** The committed files no area reads: texts, scenarios, records. */
  readonly unscanned: string;
  readonly intent: Omit<BandIntent, 'answers'>;
}

export interface CommittedFile {
  readonly path: string;
  readonly bytes: number;
}

/** The files of an area among the committed ones. */
export function filesOf<File extends { readonly path: string }>(
  { files }: Area,
  unscanned: string,
  committed: readonly File[],
): File[] {
  const [inside, outside] = [new RegExp(files), new RegExp(unscanned)];
  return committed.filter(({ path }) => inside.test(path) && !outside.test(path));
}

/**
 * What one session reads: some files of one area. Its name is the one its jobs carry, by which it is counted: the area and
 * a rank, without how many parts there are, so that an area that grows by one part does not have all the others read again.
 */
export interface Part {
  readonly name: string;
  readonly area: Area;
  readonly files: readonly string[];
}

/** The parts of an area: its files in the order of the commit, a new part when the next one is over the size. */
export function partsOf(area: Area, scans: Scans, committed: readonly CommittedFile[]): Part[] {
  const parts: string[][] = [];
  let held = Infinity;
  for (const { path, bytes } of filesOf(area, scans.unscanned, committed)) {
    if (held + bytes > scans.sessionBytes) {
      parts.push([]);
      held = 0;
    }
    parts.at(-1)!.push(path);
    held += bytes;
  }
  return parts.map((files, index) => ({ name: `${area.id} ${index + 1}`, area, files }));
}

/** One call of the model for a part, and whether it left nothing to look for again. */
export interface ScanCall {
  readonly part: string;
  /** When its job started, as GitHub writes it: text whose order is the order of time. A run can be started again. */
  readonly at: string;
  /** Its result reached the alerts of the repository, it brought no new one, and nothing it found was left out. */
  readonly finished: boolean;
}

export const dayOf = ({ at }: Pick<ScanCall, 'at'>): string => at.slice(0, 10);

/** The days a run looks back on: as many as the slowest area waits. */
export const lookBackOf = ({ areas }: Scans): number => Math.max(...areas.map(({ everyDays }) => everyDays));

/**
 * The parts to read now, the one whose last call is the oldest first, one never called before them all. A part waits
 * its number of days once a pass over it found nothing new; until then it is due at the next run. This ends: a pass
 * asks for another one by a new alert, which is a line of a file and a category, and both are finite.
 */
export function dueParts(
  decide: Decide,
  parts: readonly Part[],
  calls: readonly ScanCall[],
  today: string,
): Part[] {
  const lastCall = ({ name }: Part): ScanCall | undefined =>
    calls
      .filter(({ part }) => part === name)
      .sort((a, b) => a.at.localeCompare(b.at))
      .at(-1);
  const waits = (part: Part): boolean => {
    const last = lastCall(part);
    const facts = {
      ended: last?.finished === true,
      days_over: last !== undefined && dayAfter(dayOf(last), part.area.everyDays) <= today,
    };
    return decide('turn', facts) === 'waits';
  };
  const since = (part: Part): string => lastCall(part)?.at ?? '';
  return parts.filter((part) => !waits(part)).sort((a, b) => since(a).localeCompare(since(b)));
}
