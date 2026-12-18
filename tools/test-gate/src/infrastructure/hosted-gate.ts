import { z } from 'zod';

import { canaryViolations } from '../domain/canary.js';
import { admitFullPass, HOUR_MS, type Refusal } from '../domain/full-pass.js';
import { fullScopeOf, inPerimeter, type MutantRecord } from '../domain/mutation.js';
import { replayCases, replayViolations, type ReplayEntry } from '../domain/replay.js';
import { limitAlarm, runLimitMs } from '../domain/replay-limit.js';
import { jobOf, parseGateConfig, ReplayRecordSchema } from './config.js';
import { changedFiles, CONFIG_PATH, fullMutationScope, mutationScope, type Output } from './gate.js';
import { GitRepository } from './git.js';
import {
  FULL_THROUGHPUT,
  HOSTED_COSTS,
  HOSTED_LANES,
  parseLanePolicy,
  parseMutationCosts,
  parseThroughput,
  planFullSlices,
  planHostedSlices,
  sliceOf,
  type HostedSlice,
} from './hosted-lots.js';
import { jsonText, parseJson } from './json.js';
import { mutationLots } from './mutation-inventory.js';
import type { Lot } from './mutation-lot-proof.js';
import { requireNativeMutationReport } from './mutation-report.js';
import { combineHostedNative, projectNative } from './mutation-shards.js';
import { mutationCatalog, verifyMutationCatalog } from './mutation-catalog.js';
import { CucumberRunner, recordedRun, replayAll, sha256 } from './replay.js';
import { discardTimings, openTimingJournal } from './timing-journal.js';
import { parseReplayLimit, REPLAY_LIMIT } from './replay-limit.js';
import type { Workspace } from './workspace.js';

const MANIFEST = 'mutation-inventory.json';
/** The plan `lanes` derived, kept for `collect` in the same job: the judge derives its plan once (journal 272). */
const PLAN = 'reports/mutation-plan.json';
const NATIVE = 'mutation/native.json';
const LANE_COMMANDS: readonly (string | undefined)[] = ['inventory', 'verify', 'replay'];
const origin = (lane: number) => `reports/mutation-shards/${lane}`;
const receipt = (lane: number) => `reports/replay-shards/${lane}/replay.json`;
const timingReceipt = (lane: number) => `reports/replay-shards/${lane}/timings.json`;
const Receipt = z.strictObject({
  producer: z.string().regex(/^[a-f0-9]{64}$/),
  manifest: z.string().regex(/^[a-f0-9]{64}$/),
  record: ReplayRecordSchema,
});

/**
 * `hosted-gate lanes`, `inventory|verify|replay <lot>`, `collect <plan annoncé>` or `refused`, run in `root`. A job
 * derives the whole plan at most once, from the checkout it runs in (the judged commit, its first parent, the
 * descriptive files of the tree, and the scope `AOS_MUTATION_SCOPE` of `env`, which every job of a campaign receives
 * alike), and trusts no plan of another job (journal 272):
 * - `lanes`, in the plan job and in the judge, derives it, announces its lanes and keeps it in `mutation-plan.json`;
 * - `inventory`, in the native job of a lane, derives it and writes the manifest of its lane;
 * - `verify`, in that job, reads that manifest, bound to this checkout;
 * - `replay`, in the replay job of a lane, inventories again the files of the manifest the producer uploaded, and only
 *   those, forms the slice again from its patterns and requires the same manifest, byte for byte;
 * - `collect`, the judge, reads the plan its own `lanes` kept, bound to this checkout, and requires the receipts of
 *   exactly its lanes, each manifest equal to its own. What the plan job announced starts the lanes and is compared
 *   with that plan; it is never read as one.
 *
 * The scope `diff` (or none) is the gate of a change: the perimeter of rule 5, the canary and the perimeter replayed.
 * The scope `full` is the full pass (docs/design/journal/268.md): every production file of the commit mutated whole,
 * in the lanes its measured throughput admits within the hour (or refused by that estimate), every verdict replayed,
 * and the scope written in each manifest, so that a lot of one scope is never taken for a lot of the other.
 *
 * `env` is the environment of the job, which every caller gives: the entry `hosted.ts` its own, a scenario the one it
 * plays. Nothing here reads `process.env`, so a suite that runs this command inside a job of the full pass still plays
 * the gate of a change unless it says otherwise. The candidates a lane starts (Stryker's runs, the replay's runs of
 * cucumber-js) never receive the scope: it is an input of these commands, not of the suite (`CucumberRunner`,
 * `with-tree-lock.py candidate`).
 */
/** The lanes of a change, from the measured costs of its mutants and the lane policy of the gate. */
function changeSlices(lots: readonly Lot[], canary: string, read: (path: string) => string, root: string) {
  const timing = parseMutationCosts(read(HOSTED_COSTS));
  if ('failure' in timing) throw new Error(HOSTED_COSTS + ' : ' + timing.failure);
  const policy = parseLanePolicy(read(HOSTED_LANES));
  if ('failure' in policy) throw new Error(HOSTED_LANES + ' : ' + policy.failure);
  return planHostedSlices(lots, canary, read, timing, policy, root);
}

/**
 * The lanes of the full pass, from its measured throughput, only when their plan is estimated to end within the hour
 * (domain/full-pass.ts); otherwise the refusal by its estimate, with the digest of the throughput that decided it. A
 * run of the whole suite is estimated on the scenarios of the mutation profile of the checkout.
 */
async function fullSlices(
  lots: readonly Lot[],
  canary: string,
  read: (path: string) => string,
  root: string,
): Promise<{ readonly slices: HostedSlice[] } | (Refusal & { readonly throughput: string })> {
  const text = read(FULL_THROUGHPUT);
  const throughput = parseThroughput(text);
  if ('failure' in throughput) throw new Error(FULL_THROUGHPUT + ' : ' + throughput.failure);
  const scenarios = (await mutationCatalog(root)).size;
  const { slices, loads } = planFullSlices(lots, canary, throughput, scenarios, root);
  const admitted = admitFullPass(throughput, scenarios, loads);
  return 'failure' in admitted ? { ...admitted, throughput: sha256(text) } : { slices };
}

/** What `lanes` of the full pass leaves when its estimate refuses it: the named outcome the judge reads. */
const REFUSAL = 'reports/mutation-full-refusal.json';
const RefusalRecord = z.strictObject({
  reason: z.string().min(1),
  lanes: z.number().int().positive(),
  estimateMs: z.number().int().positive(),
  hourMs: z.literal(HOUR_MS),
  lowerBounds: z.array(z.string().regex(/^[a-z][A-Za-z]*$/)),
  throughput: z.string().regex(/^[a-f0-9]{64}$/),
});
/**
 * A refused pass is held for the operator once per change of what decides it, never every week: its intent stands
 * when the throughput or the estimate changed since the scheduled pass before, which runs every seven days
 * (.github/workflows/mutation-full.yml, its cron, held by features/descriptive/workflows.feature).
 */
const DECIDES = [FULL_THROUGHPUT, 'tools/test-gate/src/domain/full-pass.ts'];
const WEEK_S = 7 * 24 * 60 * 60;
const OBSERVATION = 'reports/mutation-observation.json';

/**
 * `hosted-gate refused`, in the judge after it derived the plan again: nothing when its plan was admitted; when its
 * estimate refused it, the refusal by name and red, and, on the scheduled pass of main alone, the dated claim
 * Maintain reads (tools/watch/src/infrastructure/scheduled-needs.ts), written before the judge's report is exported.
 */
function refusedCommand(
  root: string,
  out: Output,
  workspace: Workspace,
  env: Readonly<NodeJS.ProcessEnv>,
  now: Date,
) {
  workspace.remove(OBSERVATION);
  const text = workspace.read(REFUSAL);
  if (text === null) {
    out.write('plan du passage complet admis : aucun refus par son estimation\n');
    return 0;
  }
  const refusal = parseJson(RefusalRecord, text);
  if ('failure' in refusal) throw new Error(REFUSAL + ' : ' + refusal.failure);
  const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: commit, GITHUB_OUTPUT: output } = env;
  const repository = new GitRepository(root);
  if (
    output !== undefined &&
    env.GITHUB_ACTIONS === 'true' &&
    env.GITHUB_JOB === 'mutation-full' &&
    env.GITHUB_EVENT_NAME === 'schedule' &&
    env.GITHUB_WORKFLOW_REF === 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main' &&
    /^[1-9][0-9]{0,31}$/.test(String(run)) &&
    /^[1-9][0-9]{0,31}$/.test(String(attempt)) &&
    commit === repository.commits().head
  ) {
    const changed = repository.lastChanged(DECIDES);
    const body =
      JSON.stringify({
        version: 1,
        workflow: 'mutation-full.yml',
        job: 'mutation-full',
        run,
        attempt,
        commit,
        kind: 'refused-by-estimate',
        observedUtcDay: now.toISOString().slice(0, 10),
        lanes: refusal.lanes,
        estimateMs: refusal.estimateMs,
        hourMs: refusal.hourMs,
        lowerBounds: refusal.lowerBounds,
        throughput: refusal.throughput,
        standing: changed > now.getTime() / 1000 - WEEK_S,
      }) + '\n';
    workspace.append(output, 'mutation_observation_sha256=' + sha256(body) + '\n');
    workspace.replace(OBSERVATION, body);
  }
  out.write(`porte de test hébergée : ${refusal.reason}\n`);
  return 1;
}

export async function runHostedGate(
  args: readonly string[],
  root: string,
  out: Output,
  workspace: Workspace,
  env: Readonly<NodeJS.ProcessEnv>,
  // The clock of the claim of a refused pass: its day, and whether what decided it changed within the week.
  now = new Date(),
  // The inventory of a perimeter by the instrumenter, given by a scenario that counts what each command inventories.
  inventory = mutationLots,
): Promise<number> {
  const [command, selected] = args;
  const lane = Number(selected);
  // A matrix of GitHub Actions holds at most 256 jobs: three digits name any lane a plan can open.
  const validLane = args.length === 2 && /^[1-9][0-9]{0,2}$/.test(String(selected));
  const planning = command === 'lanes' && args.length === 1;
  const collecting = command === 'collect' && args.length === 2;
  const refusing = command === 'refused' && args.length === 1;
  // The lanes of the plan, as `lanes` leaves them for the job that starts them and for the download of the judge.
  const announcement = 'reports/mutation-lanes.json';
  try {
    if (refusing) return refusedCommand(root, out, workspace, env, now);
    if (!planning && !collecting && (!validLane || !LANE_COMMANDS.includes(command)))
      throw new Error(
        'usage : hosted-gate lanes | inventory|verify|replay <lot> | collect <plan annoncé> | refused',
      );
    if (planning) {
      workspace.remove(announcement);
      workspace.remove(REFUSAL);
      workspace.remove(PLAN);
    }
    if (command === 'inventory') workspace.remove('reports/' + MANIFEST);
    if (command === 'replay') workspace.remove(receipt(lane));
    // The timings of an earlier replay of this lane, discarded before anything here can refuse.
    const freshTimings = command === 'replay' ? discardTimings(workspace, timingReceipt(lane)) : null;
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const read = (path: string) => {
      const bytes = workspace.readBytes(path);
      if (bytes === null) throw new Error(path + ' absent');
      return decoder.decode(bytes);
    };
    const config = parseGateConfig(read(CONFIG_PATH));
    if ('failure' in config) throw new Error(config.failure);
    const { canary, replay } = config;
    if (collecting) {
      workspace.remove(config.reports.mutation);
      if (replay !== undefined) workspace.remove(replay.record);
    }
    // After every removal above: a refused scope leaves no plan, manifest, receipt or verdict of an earlier command.
    const fullPass = fullScopeOf(env['AOS_MUTATION_SCOPE']);
    if (typeof fullPass !== 'boolean') throw new Error(fullPass.failure);
    if (canary === undefined || replay === undefined || jobOf(config, 'linux')?.mutation !== true)
      throw new Error('configuration Linux sans canari, mutation ou rejeu');
    const repository = new GitRepository(root);
    const { head, firstParent, destination } = repository.judged(config.destination);
    const { debt, perimeter } = fullPass
      ? fullMutationScope(config, workspace, repository, head, firstParent)
      : mutationScope(
          config,
          changedFiles(repository, workspace, firstParent, config),
          workspace,
          repository,
          firstParent,
        );
    // The gate of a change replays the canary and its perimeter; the full pass replays every verdict (rule 7).
    const replayed = (file: string, mutant: MutantRecord) =>
      fullPass || file === canary.file || inPerimeter(perimeter, file, mutant);
    if ('failure' in debt.current || (debt.parent !== null && 'failure' in debt.parent))
      throw new Error('registre de dette illisible');
    const readSource = (file: string) => workspace.readSource(file);
    const limit = parseReplayLimit(read(REPLAY_LIMIT), replay.limitMs);
    if ('failure' in limit) throw new Error(REPLAY_LIMIT + ' : ' + limit.failure);
    // What every manifest and the persisted plan are bound to: the judged commit, its first parent and destination,
    // and the scope. The manifest of the gate of a change keeps its bytes; that of the full pass names its scope.
    const binding = { head, firstParent, destination, ...(fullPass ? { scope: 'full' } : {}) };
    const manifestText = (number: number, { lots, patterns }: HostedSlice) =>
      jsonText({ ...binding, lane: number, lots, patterns });
    if (planning || command === 'inventory') {
      // The one derivation of the whole plan in a job: the inventory of the perimeter, then its lanes.
      const full = await inventory(root, perimeter, canary.file, readSource);
      const plan = fullPass
        ? await fullSlices(full, canary.file, read, root)
        : { slices: changeSlices(full, canary.file, read, root) };
      if ('failure' in plan) {
        // Only the plan names the refusal and leaves it for the judge; every other command refuses the pass by name.
        if (!planning) throw new Error(plan.failure);
        const { failure, lanes: refused, estimateMs, lowerBounds, throughput } = plan;
        workspace.write(
          REFUSAL,
          jsonText({ reason: failure, lanes: refused, estimateMs, hourMs: HOUR_MS, lowerBounds, throughput }),
        );
        workspace.write(announcement, '[]\n');
        out.write(`${failure} -> ${REFUSAL}\n`);
        return 0;
      }
      const { slices } = plan;
      if (planning) {
        // The plan, for the judge of this job alone: `collect` reads it, bound to this checkout, and derives none.
        workspace.write(PLAN, jsonText({ ...binding, full, slices }));
        workspace.write(announcement, `[${slices.map((_, index) => index + 1).join(',')}]\n`);
        out.write(`plan hébergé : ${slices.length} lot(s) -> ${announcement}\n`);
      } else {
        const slice = slices[lane - 1];
        if (slice === undefined)
          throw new Error(`lot ${lane} hors du plan re-dérivé (${slices.length} lot(s))`);
        workspace.write('reports/' + MANIFEST, manifestText(lane, slice));
        out.write(`lot ${lane} : ${slice.lots.length} fichier(s), ${slice.patterns.length} plage(s)\n`);
      }
      return 0;
    }
    // Loose: every field of a lot is kept, so that the manifest formed again from it is compared whole.
    const Slice = z.object({
      lots: z.array(z.looseObject({ file: z.string() })),
      patterns: z.array(z.string()),
    });
    /** The slice a manifest gives, refused unless its own bytes are the manifest of lane `number` of this checkout. */
    const bound = (text: string, number: number) => {
      const given = parseJson(Slice, text);
      if ('failure' in given || manifestText(number, given as unknown as HostedSlice) !== text)
        throw new Error('inventaire différent du périmètre courant pour le lot ' + number);
      return given as unknown as HostedSlice;
    };
    /**
     * The slice a manifest assigns to lane `number`, from another job: the files it names, and those alone, are
     * inventoried again in this checkout, the slice is formed again from its patterns (`sliceOf`), and its manifest
     * must be the given one, byte for byte: every identity and every digest of a source, the bindings included.
     */
    const assigned = async (text: string, number: number) => {
      const given = bound(text, number);
      const files = new Set(given.lots.map(({ file }) => file));
      const own = (list: readonly string[]) => list.filter((file) => files.has(file));
      const lots = await inventory(
        root,
        {
          ...perimeter,
          judged: own(perimeter.judged),
          files: own(perimeter.files),
          retired: own(perimeter.retired),
        },
        canary.file,
        readSource,
      );
      const slice = sliceOf(given.patterns, lots, root);
      if (slice === null || manifestText(number, slice) !== text)
        throw new Error('inventaire différent du périmètre courant pour le lot ' + number);
      return slice;
    };
    const proved = (number: number, directory: string, slice: HostedSlice, text: string) => {
      const native = read(directory + '/' + NATIVE);
      const proof = projectNative(native, slice.lots, slice.patterns);
      // The projection must carry its static marks before any of its verdicts, the canary's included, is read.
      const projected = requireNativeMutationReport(jsonText(proof.raw));
      if (canaryViolations(canary, projected).length !== 0)
        throw new Error('canari de mutation refusé dans le lot ' + number);
      return {
        proof,
        cases: replayCases(projected, replayed),
        tests: projected.tests,
        nativeHash: sha256(native),
        manifestHash: sha256(text),
      };
    };
    if (command === 'verify') {
      // The manifest `inventory` wrote in this job, before Stryker: bound to this checkout, never derived again.
      const text = read('reports/' + MANIFEST);
      const { tests } = proved(lane, 'reports', bound(text, lane), text);
      await verifyMutationCatalog(root, tests);
      out.write(`lot natif ${lane} vérifié\n`);
    } else if (command === 'replay') {
      const directory = origin(lane);
      // The manifest the producer of this lane downloaded with its report: its slice alone is inventoried again here.
      const text = read(directory + '/' + MANIFEST);
      const { cases, nativeHash, manifestHash, tests } = proved(
        lane,
        directory,
        await assigned(text, lane),
        text,
      );
      await verifyMutationCatalog(root, tests);
      const producer = sha256(read(directory + '/producer'));
      const work = workspace.path(replay.work);
      workspace.remove(work);
      // Each mutant and each run, as it ends, is one line appended to the journal of timings; the receipt of timings
      // is formed from it once the replay ended or threw (timing-journal.ts). A lane killed leaves its journal and no
      // receipt; that the upload of a job stopped at its timeout carries it is unobserved. Recorded, never judged.
      const timings = openTimingJournal(
        workspace,
        freshTimings!,
        { producer, manifest: manifestHash, report: nativeHash },
        ['mutants', 'runs'],
      );
      let entries: Awaited<ReturnType<typeof replayAll>>;
      try {
        entries = await replayAll(
          cases,
          workspace,
          new CucumberRunner(root, replay.profile, work),
          // The bound of a run follows the scenarios of the lot's report, the count its judge reads, under the ceiling.
          runLimitMs(limit, tests.size),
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
      workspace.write(
        receipt(lane),
        jsonText({ producer, manifest: manifestHash, record: { report: nativeHash, mutants: entries } }),
      );
      out.write(
        `lot de rejeu ${lane} : ${entries.length} mutant(s), ${entries.filter(({ divergence }) => divergence !== null).length} divergence(s)\n`,
      );
    } else {
      // The plan `lanes` persisted in this job from this checkout, before the downloads: bound to it, never derived again.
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
      if (jsonText({ ...binding, full, slices }) !== read(PLAN))
        throw new Error(PLAN + ' : plan persisté pour un autre commit, périmètre ou scope');
      const planned = slices.map((_, index) => String(index + 1));
      // The announced plan is given by a job that runs the code it plans for: compared, never echoed nor read.
      if (selected !== `[${planned.join(',')}]`)
        throw new Error(`plan annoncé différent du plan re-dérivé (${slices.length} lot(s))`);
      for (const directory of ['reports/mutation-shards', 'reports/replay-shards']) {
        if (workspace.list(directory).some((name) => !planned.includes(name)))
          throw new Error('reçu hors du plan re-dérivé dans ' + directory);
      }
      const producers = [];
      const receipts: ReplayEntry[] = [];
      const errors: string[] = [];
      for (let number = 1; number <= slices.length; number++) {
        const directory = origin(number);
        const text = manifestText(number, slices[number - 1] as HostedSlice);
        if (!workspace.readBytes(directory + '/' + MANIFEST)?.equals(Buffer.from(text)))
          throw new Error('inventaire différent du périmètre courant pour le lot ' + number);
        const { proof, cases, nativeHash, manifestHash, tests } = proved(
          number,
          directory,
          slices[number - 1] as HostedSlice,
          text,
        );
        producers.push(proof);
        const received = parseJson(Receipt, read(receipt(number)));
        if ('failure' in received) throw new Error(received.failure);
        if (received.manifest !== manifestHash || received.producer !== sha256(read(directory + '/producer')))
          throw new Error('provenance du rejeu différente pour le lot ' + number);
        const issues = replayViolations(cases, received.record, nativeHash);
        errors.push(...issues.map(({ text }) => `lot ${number} : ${text}`));
        const alarm = limitAlarm(limit, tests.size, REPLAY_LIMIT);
        if (alarm !== null) errors.push(`lot ${number} : ${alarm}`);
        receipts.push(...received.record.mutants.map((entry) => ({ ...entry, id: number + '/' + entry.id })));
      }
      const combined = await combineHostedNative(root, producers, full, canary.file, slices.length);
      // Keep the exact native results available to diagnose the whole campaign if replay refuses it.
      workspace.write(config.reports.mutation, combined);
      if (errors.length !== 0) throw new Error(errors.join('\n'));
      workspace.write(replay.record, jsonText({ report: sha256(combined), mutants: receipts }));
      out.write(
        `plan re-dérivé : ${slices.length} producteur(s) vérifié(s), ${receipts.length} verdict(s) rejoué(s)\n`,
      );
    }
    return 0;
  } catch (error) {
    out.write(`porte de test hébergée : ${(error as Error).message}\n`);
    return 1;
  }
}
