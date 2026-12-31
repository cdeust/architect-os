// The sweep of a root at each admission (docs/design/orchestration-fable-5-2.md §14, « Au démarrage, l'hôte retire les
// exécutions dont le processus propriétaire n'existe plus », and the retention of `state` and `cache`), in this order:
//
// 1. A run `run/<id>` whose owner FIFO is released (its command and every process that inherited it have ended) may
//    still have a live guest, and directories only the account of that guest can empty. A session writes beforehand the
//    shell program that removes both, `run/<id>/removal/<name>`, and takes it away once its own cleanup is whole. A
//    released run that still holds such a program is named with it and left untouched; the program ends by removing
//    itself, and the next admission retires the run. Each other released run is measured,
//    the record of its end is written (`state/runs/<id>.json`: the bytes and entries it left, a lower bound of
//    its peak; `state/runs` is a shared directory, made by the admission that allocated the run, and a run is kept while
//    it is missing) and read back, and only then it is set aside by one rename (`state/runs/<id>.retired`) and removed. A
//    record that does not read back as one (an interrupted pass left it half written) goes, and the run stays for the
//    next admission. A run without an owner FIFO (one admitted before this sweep existed, or one whose entry died before
//    it made it) has no provenance and is kept, whatever its age.
// 2. The step state of a retired run (`state/steps/<id>`), what a removal that stopped left of the run set aside, and
//    the record of its end go once the policy's `stateSeconds` have passed since the recorded end: provenance is the
//    record, age only selects among recorded runs.
// 3. A cache `cache/<name>` goes once the policy's `cacheSeconds[name]` have passed since the creation the admission
//    recorded when it made it (`state/caches/<name>.json`, `recordCaches`), and only when no run is left under `run/`
//    that could be using it; it is first renamed aside, then removed, so that a command that starts meanwhile finds no
//    half-removed cache; the admission then makes it again. A cache made before this record existed is kept.
//
// The sweep removes only what these records designate, below the root whose identity the admission checked, never
// through a link, never on another device. What it could not remove is left as it is and named (`left`), but
// for a run whose end cannot be recorded yet, which waits whole for the next admission; two sweeps at once may each name
// what the other is removing. It never refuses an admission.
import type { RootJanitor } from '#runtime/domain/janitor.js';
import type { DirectoryIdentity } from '#runtime/domain/ports.js';
import type { Below } from '#runtime/domain/root.js';
import {
  admittedAtOf,
  CACHE_NAMES,
  CACHE_RECORD_SCHEMA,
  CACHE_RECORDS,
  cacheRecordText,
  expired,
  OWNER_NAME,
  RECEIPT_NAME,
  REMOVAL_NAME,
  RETIRED_SUFFIX,
  recordedInstant,
  RUN_NAME,
  RUN_RECORD_SCHEMA,
  runRecordText,
  RUNS_RECORDS,
  STEP_STATE,
  type CacheName,
  type Retention,
} from '#runtime/domain/retention.js';

export interface SweepDependencies {
  readonly janitor: RootJanitor;
  readonly retention: Retention;
  readonly clock: () => Date;
  /**
   * Told the absolute path of each run, step state or cache set aside that was to go and could not be removed; and of
   * `removal`, each shell program a session left to remove what remains of that run. A cache that cannot be set aside is
   * not named: it stays in its place, whole and in use.
   */
  readonly left: (path: string, removal?: string) => void;
}

/** What a sweep retired: runs, step states with their records, caches. */
export interface SweepReport {
  readonly runs: string[];
  readonly states: string[];
  readonly caches: string[];
}

const RECORD_SUFFIX = '.json';

export function sweep(deps: SweepDependencies, root: string, identity: DirectoryIdentity): SweepReport {
  const report: SweepReport = { runs: [], states: [], caches: [] };
  const { janitor } = deps;
  const device = identity.device;
  // Read when a record is written or judged, never otherwise.
  const now = (): Date => deps.clock();
  /** The names of a directory, none when it is absent. */
  const listed = (below: Below): readonly string[] => janitor.names(root, device, below) ?? [];
  const recordOf = (path: Below): Date | undefined =>
    recordedInstant(janitor.read(root, device, path), RUN_RECORD_SCHEMA, 'endedAt');

  const absolute = (below: Below): string => [root, ...below].join('/');
  const left = (below: Below): void => deps.left(absolute(below));
  /** Removes what is at `below`; when it cannot, names it. */
  const removed = (below: Below): boolean => {
    if (janitor.remove(root, identity, below)) return true;
    left(below);
    return false;
  };
  const released = (run: Below): boolean => janitor.owner(root, device, [...run, OWNER_NAME]) === 'released';
  /** Names a run that stays in run/; one that another admission has just taken is no longer there to be named. */
  const stays = (run: Below): void => {
    if (released(run)) left(run);
  };

  for (const name of listed(['run'])) {
    if (!RUN_NAME.test(name)) continue;
    const run = ['run', name];
    if (!released(run)) continue;
    const removals = listed([...run, REMOVAL_NAME]);
    for (const removal of removals) deps.left(absolute(run), absolute([...run, REMOVAL_NAME, removal]));
    if (removals.length > 0) continue;
    const size = janitor.size(root, device, run);
    // A run that cannot be measured whole (a directory of another device or account in it, or one the account cannot
    // read) is not removed either.
    if (size === undefined) {
      stays(run);
      continue;
    }
    const recordPath = [...RUNS_RECORDS, `${name}${RECORD_SUFFIX}`];
    const receipt = janitor.read(root, device, [...run, RECEIPT_NAME]);
    const record = runRecordText({
      run: name,
      admittedAt: admittedAtOf(receipt),
      endedAt: now(),
      bytes: size.bytes,
      entries: size.entries,
    });
    // The end of a run is recorded before it goes; a whole record an interrupted pass made is kept as it is.
    janitor.create(root, device, recordPath, record);
    if (recordOf(recordPath) === undefined) {
      janitor.remove(root, identity, recordPath);
      continue;
    }
    // One rename takes the run out of run/: a removal that stops leaves it aside, under its record, never half in run/.
    const aside = [...RUNS_RECORDS, `${name}${RETIRED_SUFFIX}`];
    if (!janitor.rename(root, identity, run, aside)) stays(run);
    else if (removed(aside)) report.runs.push(name);
  }

  for (const file of listed(RUNS_RECORDS)) {
    const name = file.slice(0, -RECORD_SUFFIX.length);
    if (!file.endsWith(RECORD_SUFFIX) || !RUN_NAME.test(name)) continue;
    const recordPath = [...RUNS_RECORDS, file];
    const ended = recordOf(recordPath);
    if (ended === undefined || !expired(ended, now(), deps.retention.stateSeconds)) continue;
    // The step state and what is left aside first, the record last: an interrupted pass finds the record again.
    if (
      removed([...STEP_STATE, name]) &&
      removed([...RUNS_RECORDS, `${name}${RETIRED_SUFFIX}`]) &&
      janitor.remove(root, identity, recordPath)
    )
      report.states.push(name);
  }

  const live = listed(['run']).some((name) => RUN_NAME.test(name));
  for (const cache of CACHE_NAMES) {
    const recordPath = [...CACHE_RECORDS, `${cache}${RECORD_SUFFIX}`];
    const aside = [...CACHE_RECORDS, `${cache}${RETIRED_SUFFIX}`];
    // A cache an interrupted pass set aside goes first.
    if (!removed(aside) || live) continue;
    const created = recordedInstant(janitor.read(root, device, recordPath), CACHE_RECORD_SCHEMA, 'createdAt');
    if (created === undefined || !expired(created, now(), deps.retention.cacheSeconds[cache])) continue;
    // Set aside, removed, then its record: the admission makes the cache again, and records that creation.
    if (
      janitor.rename(root, identity, ['cache', cache], aside) &&
      removed(aside) &&
      janitor.remove(root, identity, recordPath)
    )
      report.caches.push(cache);
  }
  return report;
}

/** The caches absent before the admission makes the shared directories: those whose creation it records. */
export function absentCaches(janitor: RootJanitor, root: string, device: bigint): CacheName[] {
  return CACHE_NAMES.filter((cache) => janitor.names(root, device, ['cache', cache]) === undefined);
}

/**
 * Records the creation of each cache the admission has just made (`absentCaches` before it made them), in place of a
 * stale record. A record that cannot be written leaves the cache without provenance: kept, never retired.
 */
export function recordCaches(
  deps: Pick<SweepDependencies, 'janitor' | 'clock'>,
  root: string,
  identity: DirectoryIdentity,
  made: readonly CacheName[],
): void {
  for (const cache of made) {
    const recordPath = [...CACHE_RECORDS, `${cache}${RECORD_SUFFIX}`];
    if (deps.janitor.remove(root, identity, recordPath))
      deps.janitor.create(root, identity.device, recordPath, cacheRecordText(cache, deps.clock()));
  }
}
