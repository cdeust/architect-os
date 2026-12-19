import { z } from 'zod';

import { canaryViolations } from '../domain/canary.js';
import { replayCases, type ReplayCase } from '../domain/replay.js';
import { runLimitMs } from '../domain/replay-limit.js';
import { MANIFEST, NATIVE, origin, receipt, type Derivation } from './hosted-job.js';
import { sliceOf, type HostedSlice } from './hosted-lots.js';
import { jsonText, parseJson } from './json.js';
import { verifyMutationCatalog } from './mutation-catalog.js';
import { requireNativeMutationReport } from './mutation-report.js';
import { projectNative } from './mutation-shards.js';
import { CucumberRunner, recordedRun, replayAll, sha256 } from './replay.js';
import { openTimingJournal, type FreshReceipt } from './timing-journal.js';

/** The manifest of a lane as a job reads it: its lane, the directory of its native report, its slice and its bytes. */
export interface LaneManifest {
  readonly number: number;
  readonly directory: string;
  readonly slice: HostedSlice;
  readonly text: string;
}

/** Loose: every field of a lot is kept, so that the manifest formed again from it is compared whole. */
function sliceSchema() {
  return z.object({
    lots: z.array(z.looseObject({ file: z.string() })),
    patterns: z.array(z.string()),
  });
}

/** The slice a manifest gives, refused unless its own bytes are the manifest of lane `number` of this checkout. */
function bound(derivation: Derivation, text: string, number: number): HostedSlice {
  const given = parseJson(sliceSchema(), text);
  if ('failure' in given || derivation.manifestText(number, given as unknown as HostedSlice) !== text)
    throw new Error('inventaire différent du périmètre courant pour le lot ' + number);
  return given as unknown as HostedSlice;
}

/**
 * The slice a manifest assigns to lane `number`, from another job: the files it names, and those alone, are
 * inventoried again in this checkout, the slice is formed again from its patterns (`sliceOf`), and its manifest
 * must be the given one, byte for byte: every identity and every digest of a source, the bindings included.
 */
async function assigned(derivation: Derivation, text: string, number: number): Promise<HostedSlice> {
  const { job, perimeter } = derivation;
  const given = bound(derivation, text, number);
  const files = new Set(given.lots.map(({ file }) => file));
  const own = (list: readonly string[]) => list.filter((file) => files.has(file));
  const lots = await job.inventory(
    job.root,
    {
      ...perimeter,
      judged: own(perimeter.judged),
      files: own(perimeter.files),
      retired: own(perimeter.retired),
    },
    derivation.canary.file,
    derivation.readSource,
  );
  const slice = sliceOf(given.patterns, lots, job.root);
  if (slice === null || derivation.manifestText(number, slice) !== text)
    throw new Error('inventaire différent du périmètre courant pour le lot ' + number);
  return slice;
}

/**
 * The native report of a lane projected on its slice, with the cases it replays: the projection must carry its static
 * marks before any of its verdicts, the canary's included, is read.
 */
export function proved(derivation: Derivation, manifest: LaneManifest) {
  const { number, directory, slice, text } = manifest;
  const native = derivation.read(directory + '/' + NATIVE);
  const proof = projectNative(native, slice.lots, slice.patterns);
  const projected = requireNativeMutationReport(jsonText(proof.raw));
  if (canaryViolations(derivation.canary, projected).length !== 0)
    throw new Error('canari de mutation refusé dans le lot ' + number);
  return {
    proof,
    cases: replayCases(projected, derivation.replayed),
    tests: projected.tests,
    nativeHash: sha256(native),
    manifestHash: sha256(text),
  };
}

/** `verify <lot>`: the manifest `inventory` wrote in this job, before Stryker, bound to this checkout, never derived again. */
export async function verifyLane(derivation: Derivation, lane: number): Promise<number> {
  const text = derivation.read('reports/' + MANIFEST);
  const { tests } = proved(derivation, {
    number: lane,
    directory: 'reports',
    slice: bound(derivation, text, lane),
    text,
  });
  await verifyMutationCatalog(derivation.job.root, tests);
  derivation.job.out.write(`lot natif ${lane} vérifié\n`);
  return 0;
}

/**
 * `replay <lot>`: the manifest the producer of this lane downloaded with its report, its slice alone inventoried again
 * here, and each of its verdicts replayed, with the timings of each mutant and each run journaled in `fresh`.
 */
export async function replayLane(derivation: Derivation, lane: number, fresh: FreshReceipt): Promise<number> {
  const { job, read } = derivation;
  const directory = origin(lane);
  const text = read(directory + '/' + MANIFEST);
  const slice = await assigned(derivation, text, lane);
  const { cases, nativeHash, manifestHash, tests } = proved(derivation, {
    number: lane,
    directory,
    slice,
    text,
  });
  await verifyMutationCatalog(job.root, tests);
  const producer = sha256(read(directory + '/producer'));
  const header = { producer, manifest: manifestHash, report: nativeHash };
  const entries = await replayJournaled(derivation, { cases, scenarios: tests.size }, header, fresh);
  job.workspace.write(
    receipt(lane),
    jsonText({ producer, manifest: manifestHash, record: { report: nativeHash, mutants: entries } }),
  );
  job.out.write(
    `lot de rejeu ${lane} : ${entries.length} mutant(s), ${entries.filter(({ divergence }) => divergence !== null).length} divergence(s)\n`,
  );
  return 0;
}

/**
 * The cases replayed in the work directory of the replay. Each mutant and each run, as it ends, is one line appended
 * to the journal of timings; the receipt of timings is formed from it once the replay ended or threw
 * (timing-journal.ts). A lane killed leaves its journal and no receipt; that the upload of a job stopped at its timeout
 * carries it is unobserved. Recorded, never judged.
 */
async function replayJournaled(
  derivation: Derivation,
  lot: { readonly cases: ReplayCase[]; readonly scenarios: number },
  header: Readonly<Record<string, string>>,
  fresh: FreshReceipt,
) {
  const { job, replay, limit } = derivation;
  const work = job.workspace.path(replay.work);
  job.workspace.remove(work);
  const timings = openTimingJournal(job.workspace, fresh, header, ['mutants', 'runs']);
  try {
    return await replayAll(
      lot.cases,
      job.workspace,
      new CucumberRunner(job.root, replay.profile, work),
      // The bound of a run follows the scenarios of the lot's report, the count its judge reads, under the ceiling.
      runLimitMs(limit, lot.scenarios),
      {
        discoverRuntimeErrors: true,
        onTiming: ({ file, id, status }, elapsedMs) =>
          timings.record('mutants', { file, id, status, elapsedMs: Math.round(elapsedMs) }),
        onRun: (run) => timings.record('runs', recordedRun(run)),
      },
    );
  } finally {
    timings.close();
  }
}
