/** The slots of a native replay as its producer sees them: the recorded prefix of each role, then the next one. This
 * reader does not invoke a model or reserve anything. */
import {
  nativeSpecimenBinding,
  nativeSpecimenFile,
  verifiedNativeSlots,
  type NativeSpecimenBackend,
  type ReplayHostContext,
  type ReplayRoute,
  type ReplaySources,
} from './native-specimen-evidence.js';
import type { Cohort } from './openai-qualification.js';
import type { Specimen, SpecimenInputs } from './specimen-tool.js';

/** A producer checks its recorded prefix. Only admission can report a held Responses proof. */
export function checkRecordedReplays(
  specimen: Specimen,
  inputs: SpecimenInputs,
  sources: ReplaySources,
  route: ReplayRoute,
  backend: NativeSpecimenBackend,
  recording?: Cohort,
) {
  verifiedNativeSlots(
    specimen,
    inputs,
    sources,
    route,
    backend,
    specimen.threshold.replays,
    undefined,
    recording,
  );
}

/** A prefix, including a complete series, must pass the same checks as at admission. On an engine of this host, it was
 * observed in the present context `host`. */
function recordedPrefix(
  specimen: Specimen,
  inputs: SpecimenInputs,
  sources: ReplaySources,
  route: ReplayRoute,
  backend: NativeSpecimenBackend,
  recording?: Cohort,
  host?: ReplayHostContext,
) {
  const bound = nativeSpecimenBinding(specimen, inputs, sources.readLauncher, route.model, backend);
  let count = 0,
    gap = false;
  for (let i = 1; i <= specimen.threshold.replays; i++) {
    const file = nativeSpecimenFile(
      specimen.id,
      route.model,
      backend,
      bound.binding_sha256,
      i,
      recording?.run_id,
      sources.approvedPair?.host_policy_sha256,
    );
    const present = sources.readEvidence(file) !== undefined;
    if (!present) gap = true;
    else if (gap) throw Error('NATIVE_SPECIMEN_SLOT_GAP');
    else count++;
  }
  const { runs, context } = verifiedNativeSlots(
    specimen,
    inputs,
    sources,
    route,
    backend,
    count,
    undefined,
    recording,
  );
  if (context && JSON.stringify(context) !== JSON.stringify(host))
    throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
  return { count, bound, runs };
}

/** The two distinct execution models are fixed by the subscription contract. Check the
 * other role even when the current one is about to reserve its very first observation. */
export function includePeerReplays(
  specimens: readonly Specimen[],
  sources: ReplaySources,
  route: ReplayRoute,
  host: ReplayHostContext,
  runs: Set<string>,
  backend: NativeSpecimenBackend,
) {
  const tool = route.tool === 'code.json' ? 'review.json' : 'code.json';
  const peers = specimens.filter((s) => s.tool === tool && s.retired === undefined);
  if (!peers.length) throw Error('NATIVE_SPECIMEN_UNAVAILABLE');
  const model = tool === 'review.json' ? sources.approvedPair!.review : sources.approvedPair!.build;
  for (const peer of peers) {
    const inputs = {
      brief: sources.readInput(peer.brief),
      patch: peer.patch === undefined ? undefined : sources.readInput(peer.patch),
    };
    const { prompt_sha256 } = nativeSpecimenBinding(peer, inputs, sources.readLauncher, model, backend);
    const prefix = recordedPrefix(
      peer,
      inputs,
      sources,
      { tool, provider: 'openai', model, prompt_sha256 },
      backend,
      undefined,
      host,
    );
    for (const run of prefix.runs) {
      if (runs.has(run)) throw Error('NATIVE_SPECIMEN_DUPLICATE_RUN');
      runs.add(run);
    }
  }
}

/** Only the producer sees the next slot. A failed earlier slot or a hole refuses before another model call. */
export function nextNativeSpecimenAttempt(
  specimen: Specimen,
  inputs: SpecimenInputs,
  sources: ReplaySources,
  route: ReplayRoute,
  backend: NativeSpecimenBackend,
  recording?: Cohort,
  host?: ReplayHostContext,
) {
  const { count, bound, runs } = recordedPrefix(specimen, inputs, sources, route, backend, recording, host);
  if (count === specimen.threshold.replays) throw Error('NATIVE_SPECIMEN_ALREADY_HELD');
  return {
    attempt: count + 1,
    runs,
    bound,
    filename: nativeSpecimenFile(
      specimen.id,
      route.model,
      backend,
      bound.binding_sha256,
      count + 1,
      recording?.run_id,
      sources.approvedPair?.host_policy_sha256,
    ),
  };
}
