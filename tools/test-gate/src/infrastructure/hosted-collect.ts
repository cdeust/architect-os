import { z } from 'zod';

import { replayViolations, type ReplayEntry } from '../domain/replay.js';
import { limitAlarm } from '../domain/replay-limit.js';
import { ReplayRecordSchema } from './config.js';
import { MANIFEST, origin, PLAN, receipt, type Derivation } from './hosted-job.js';
import { proved } from './hosted-lane.js';
import type { HostedSlice } from './hosted-lots.js';
import { jsonText, parseJson } from './json.js';
import type { Lot } from './mutation-lot-proof.js';
import type { NativeProof } from './mutation-shards.js';
import { combineHostedNative } from './mutation-shards.js';
import { sha256 } from './replay.js';
import { REPLAY_LIMIT } from './replay-limit.js';

const Receipt = z.strictObject({
  producer: z.string().regex(/^[a-f0-9]{64}$/),
  manifest: z.string().regex(/^[a-f0-9]{64}$/),
  record: ReplayRecordSchema,
});

/** What the lanes of a plan gave the judge: the proof of each producer, every verdict replayed, and what refuses them. */
interface Collected {
  readonly producers: NativeProof[];
  readonly receipts: ReplayEntry[];
  readonly errors: string[];
}

/** The plan `lanes` persisted in this job from this checkout, before the downloads: bound to it, never derived again. */
function persistedPlan(derivation: Derivation): { readonly full: Lot[]; readonly slices: HostedSlice[] } {
  const { read } = derivation;
  const persisted = parseJson(
    z.object({
      full: z.array(z.unknown()),
      slices: z.array(z.object({ lots: z.array(z.unknown()), patterns: z.array(z.string()) })),
    }),
    read(PLAN),
  );
  if ('failure' in persisted) throw new Error(PLAN + ' : ' + persisted.failure);
  const full = persisted.full as Lot[];
  const slices = persisted.slices as HostedSlice[];
  if (jsonText({ ...derivation.binding, full, slices }) !== read(PLAN))
    throw new Error(PLAN + ' : plan persisté pour un autre commit, périmètre ou scope');
  return { full, slices };
}

/**
 * `collect <plan annoncé>`, the judge: the plan its own `lanes` kept, bound to this checkout, and the receipts of
 * exactly its lanes, each manifest equal to its own. The announced plan is given by a job that runs the code it plans
 * for: compared, never echoed nor read.
 */
export async function collectCommand(derivation: Derivation, announced: string | undefined): Promise<number> {
  const { job, config, replay } = derivation;
  const { full, slices } = persistedPlan(derivation);
  const planned = slices.map((_, index) => String(index + 1));
  if (announced !== `[${planned.join(',')}]`)
    throw new Error(`plan annoncé différent du plan re-dérivé (${slices.length} lot(s))`);
  for (const directory of ['reports/mutation-shards', 'reports/replay-shards']) {
    if (job.workspace.list(directory).some((name) => !planned.includes(name)))
      throw new Error('reçu hors du plan re-dérivé dans ' + directory);
  }
  const collected: Collected = { producers: [], receipts: [], errors: [] };
  for (let number = 1; number <= slices.length; number++)
    collectLane(derivation, { number, slice: slices[number - 1] as HostedSlice }, collected);
  const plan = { lots: full, canary: derivation.canary.file, lanes: slices.length };
  const combined = await combineHostedNative(job.root, collected.producers, plan);
  // Keep the exact native results available to diagnose the whole campaign if replay refuses it.
  job.workspace.write(config.reports.mutation, combined);
  if (collected.errors.length !== 0) throw new Error(collected.errors.join('\n'));
  job.workspace.write(replay.record, jsonText({ report: sha256(combined), mutants: collected.receipts }));
  job.out.write(
    `plan re-dérivé : ${slices.length} producteur(s) vérifié(s), ${collected.receipts.length} verdict(s) rejoué(s)\n`,
  );
  return 0;
}

/** The producer and the receipt of lane `number`, bound to its slice of the plan, added to what the judge collected. */
function collectLane(
  derivation: Derivation,
  lane: { readonly number: number; readonly slice: HostedSlice },
  collected: Collected,
): void {
  const { job, read } = derivation;
  const { number, slice } = lane;
  const directory = origin(number);
  const text = derivation.manifestText(number, slice);
  if (!job.workspace.readBytes(directory + '/' + MANIFEST)?.equals(Buffer.from(text)))
    throw new Error('inventaire différent du périmètre courant pour le lot ' + number);
  const { proof, cases, nativeHash, manifestHash, tests } = proved(derivation, {
    number,
    directory,
    slice,
    text,
  });
  collected.producers.push(proof);
  const received = parseJson(Receipt, read(receipt(number)));
  if ('failure' in received) throw new Error(received.failure);
  if (received.manifest !== manifestHash || received.producer !== sha256(read(directory + '/producer')))
    throw new Error('provenance du rejeu différente pour le lot ' + number);
  const issues = replayViolations(cases, received.record, nativeHash);
  collected.errors.push(...issues.map(({ text: issue }) => `lot ${number} : ${issue}`));
  const alarm = limitAlarm(derivation.limit, tests.size, REPLAY_LIMIT);
  if (alarm !== null) collected.errors.push(`lot ${number} : ${alarm}`);
  collected.receipts.push(
    ...received.record.mutants.map((entry) => ({ ...entry, id: number + '/' + entry.id })),
  );
}
