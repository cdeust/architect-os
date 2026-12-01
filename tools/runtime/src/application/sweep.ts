// The sweep of a root at each admission (docs/design/orchestration-fable-5-2.md §14, « Au démarrage, l'hôte retire les
// exécutions dont le processus propriétaire n'existe plus », and the retention of `state` and `cache`), in this order:
//
// 1. Each run `run/<id>` whose owner FIFO is released (its command and every process that inherited it have ended) is
//    measured, the record of its end is written (`state/runs/<id>.json`: the bytes and entries it left, a lower bound of
//    its peak), and only then it is removed, its owner and receipt last. A run without an owner FIFO (one admitted before
//    this sweep existed, or one whose entry died before it made it) has no provenance and is kept, whatever its age.
// 2. The step state of a retired run (`state/steps/<id>`) and the record of its end go once the policy's `stateSeconds`
//    have passed since the recorded end: provenance is the record, age only selects among recorded runs.
// 3. A cache `cache/<name>` goes once the policy's `cacheSeconds[name]` have passed since the creation the admission
//    recorded when it made it (`state/caches/<name>.json`, `recordCaches`), and only when no run is left under `run/`
//    that could be using it; it is first renamed aside, then removed, so that a command that starts meanwhile finds no
//    half-removed cache; the admission then makes it again. A cache made before this record existed is kept.
//
// The sweep removes only what these records designate, below the root whose identity the admission checked, never
// through a link, never on another device; what it cannot remove is left as it is. It never refuses an admission.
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
  RECORD_MAX_BYTES,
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
  /** Makes a private directory below the root when it is missing (the admission's `ensureDirectory`); true when it is there. */
  readonly ensure: (below: Below) => boolean;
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
  const ensureRecords = (below: Below): boolean => deps.ensure(['state']) && deps.ensure(below);

  for (const name of janitor.names(root, device, ['run']) ?? []) {
    if (!RUN_NAME.test(name)) continue;
    const run = ['run', name];
    if (janitor.owner(root, device, [...run, OWNER_NAME]) !== 'released') continue;
    const size = janitor.size(root, device, run);
    // A run that cannot be measured whole (a directory of another device in it) is not removed either.
    if (size === undefined || !ensureRecords(RUNS_RECORDS)) continue;
    const receipt = janitor.read(root, device, [...run, RECEIPT_NAME], RECORD_MAX_BYTES);
    const record = runRecordText({
      run: name,
      admittedAt: admittedAtOf(receipt),
      endedAt: now(),
      bytes: size.bytes,
      entries: size.entries,
    });
    // The end of a run is recorded before it goes; a record an interrupted sweep made is kept as it is.
    if (janitor.create(root, device, [...RUNS_RECORDS, `${name}${RECORD_SUFFIX}`], record) === 'failed')
      continue;
    if (janitor.remove(root, identity, run, [OWNER_NAME, RECEIPT_NAME])) report.runs.push(name);
  }

  for (const file of janitor.names(root, device, RUNS_RECORDS) ?? []) {
    const name = file.slice(0, -RECORD_SUFFIX.length);
    if (!file.endsWith(RECORD_SUFFIX) || !RUN_NAME.test(name)) continue;
    const recordPath = [...RUNS_RECORDS, file];
    const ended = recordedInstant(
      janitor.read(root, device, recordPath, RECORD_MAX_BYTES),
      RUN_RECORD_SCHEMA,
      'endedAt',
    );
    if (ended === undefined || !expired(ended, now(), deps.retention.stateSeconds)) continue;
    // The step state first, the record last: an interrupted pass finds the record again.
    if (
      janitor.remove(root, identity, [...STEP_STATE, name], []) &&
      janitor.remove(root, identity, recordPath, [])
    )
      report.states.push(name);
  }

  const live = (janitor.names(root, device, ['run']) ?? []).some((name) => RUN_NAME.test(name));
  for (const cache of CACHE_NAMES) {
    const recordPath = [...CACHE_RECORDS, `${cache}${RECORD_SUFFIX}`];
    const aside = [...CACHE_RECORDS, `${cache}.retired`];
    // A cache an interrupted pass set aside goes first.
    if (!janitor.remove(root, identity, aside, []) || live) continue;
    const created = recordedInstant(
      janitor.read(root, device, recordPath, RECORD_MAX_BYTES),
      CACHE_RECORD_SCHEMA,
      'createdAt',
    );
    if (created === undefined || !expired(created, now(), deps.retention.cacheSeconds[cache])) continue;
    // Set aside, removed, then its record: the admission makes the cache again, and records that creation.
    if (
      janitor.rename(root, identity, ['cache', cache], aside) &&
      janitor.remove(root, identity, aside, []) &&
      janitor.remove(root, identity, recordPath, [])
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
    if (deps.janitor.remove(root, identity, recordPath, []))
      deps.janitor.create(root, identity.device, recordPath, cacheRecordText(cache, deps.clock()));
  }
}
