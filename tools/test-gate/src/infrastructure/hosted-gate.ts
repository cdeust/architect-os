import { z } from 'zod';

import { canaryViolations } from '../domain/canary.js';
import { admitFullPass, HOUR_MS, type Refusal } from '../domain/full-pass.js';
import { fullScopeOf, inPerimeter, type MutantRecord } from '../domain/mutation.js';
import { replayCases, replayViolations, type ReplayEntry } from '../domain/replay.js';
import { limitAlarm, projectedRunMs, runLimitMs, type ReplayLimit } from '../domain/replay-limit.js';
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
  type HostedSlice,
} from './hosted-lots.js';
import { jsonText, parseJson } from './json.js';
import { mutationLots } from './mutation-inventory.js';
import type { Lot } from './mutation-lot-proof.js';
import { requireNativeMutationReport } from './mutation-report.js';
import { combineHostedNative, projectNative } from './mutation-shards.js';
import { mutationCatalog, verifyMutationCatalog } from './mutation-catalog.js';
import { CucumberRunner, replayAll, runRecorder, sha256 } from './replay.js';
import { parseReplayLimit, REPLAY_LIMIT } from './replay-limit.js';
import type { Workspace } from './workspace.js';

const MANIFEST = 'mutation-inventory.json';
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
 * `hosted-gate lanes`, `inventory|verify|replay <lot>`, `collect <plan annoncé>` or `refused`, run in `root`. Every command
 * derives the plan again from the checkout it runs in (the judged commit, its first parent, the descriptive files of
 * the tree, and the scope `AOS_MUTATION_SCOPE` of `env`, which every job of a campaign receives alike): a lane takes
 * its slice from it, and `collect`, the judge, requires the receipts of exactly its lanes. What the plan job announced
 * starts the lanes and is compared with the plan of the judge; it is never read as one.
 *
 * The scope `diff` (or none) is the gate of a change: the perimeter of rule 5, the canary and the perimeter replayed.
 * The scope `full` is the full pass (docs/design/journal/268.md): every production file of the commit mutated whole,
 * in the lanes its measured throughput admits within the hour (or refused by that estimate), every verdict replayed, and the scope written in each manifest, so that a lot
 * of one scope is never taken for a lot of the other.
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
 * (domain/full-pass.ts); otherwise the refusal by its estimate, with the digest of the throughput that decided it. The
 * replay of the whole suite is projected from tools/test-gate/replay-limit.json on the scenarios of the checkout.
 */
async function fullSlices(
  lots: readonly Lot[],
  canary: string,
  read: (path: string) => string,
  root: string,
  limit: ReplayLimit,
): Promise<{ readonly slices: HostedSlice[] } | (Refusal & { readonly throughput: string })> {
  const text = read(FULL_THROUGHPUT);
  const throughput = parseThroughput(text);
  if ('failure' in throughput) throw new Error(FULL_THROUGHPUT + ' : ' + throughput.failure);
  const scenarios = (await mutationCatalog(root)).size;
  const suite = { scenarios, replaySuiteMs: projectedRunMs(limit, scenarios) };
  const { slices, loads } = planFullSlices(lots, canary, throughput, suite, root);
  const admitted = admitFullPass(throughput, suite, loads);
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
    }
    if (command === 'inventory') workspace.remove('reports/' + MANIFEST);
    if (command === 'replay') {
      workspace.remove(receipt(lane));
      workspace.remove(timingReceipt(lane));
    }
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
    const full = await mutationLots(root, perimeter, canary.file, (file) => workspace.readSource(file));
    const limit = parseReplayLimit(read(REPLAY_LIMIT), replay.limitMs);
    if ('failure' in limit) throw new Error(REPLAY_LIMIT + ' : ' + limit.failure);
    const plan = fullPass
      ? await fullSlices(full, canary.file, read, root, limit)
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
    const planned = slices.map((_, index) => String(index + 1));
    const lanes = `[${planned.join(',')}]`;
    if (LANE_COMMANDS.includes(command) && lane > slices.length)
      throw new Error(`lot ${lane} hors du plan re-dérivé (${slices.length} lot(s))`);
    const manifest = (number: number) => {
      // The admitted lane indexes the dense result of planHostedSlices. Read both fields before writing.
      const { lots, patterns } = slices[number - 1] as HostedSlice;
      return {
        lots,
        patterns,
        // The manifest of the gate of a change keeps its bytes; that of the full pass names its scope.
        text: jsonText({
          head,
          firstParent,
          destination,
          ...(fullPass ? { scope: 'full' } : {}),
          lane: number,
          lots,
          patterns,
        }),
      };
    };
    const proved = (number: number, directory: string) => {
      const { lots, patterns, text } = manifest(number);
      if (!workspace.readBytes(directory + '/' + MANIFEST)?.equals(Buffer.from(text)))
        throw new Error('inventaire différent du périmètre courant pour le lot ' + number);
      const native = read(directory + '/' + NATIVE);
      const proof = projectNative(native, lots, patterns);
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
    if (planning) {
      workspace.write(announcement, lanes + '\n');
      out.write(`plan hébergé : ${slices.length} lot(s) -> ${announcement}\n`);
    } else if (command === 'inventory') {
      const slice = manifest(lane);
      workspace.write('reports/' + MANIFEST, slice.text);
      out.write(`lot ${lane} : ${slice.lots.length} fichier(s), ${slice.patterns.length} plage(s)\n`);
    } else if (command === 'verify') {
      const { tests } = proved(lane, 'reports');
      await verifyMutationCatalog(root, tests);
      out.write(`lot natif ${lane} vérifié\n`);
    } else if (command === 'replay') {
      const directory = origin(lane);
      const { cases, nativeHash, manifestHash, tests } = proved(lane, directory);
      await verifyMutationCatalog(root, tests);
      const producer = sha256(read(directory + '/producer'));
      const work = workspace.path(replay.work);
      workspace.remove(work);
      const timings: { file: string; id: string; status: string; elapsedMs: number }[] = [];
      // The receipt of timings is replaced atomically as each mutant and each run ends (a rename over the old one: a
      // kill leaves the old receipt or the new, never a part). A lane that throws, or is killed, leaves on disk what it
      // measured; that the upload of a job stopped at its timeout carries it is unobserved. Recorded, never judged.
      const save = (runs: readonly object[]) =>
        workspace.replace(
          timingReceipt(lane),
          jsonText({ producer, manifest: manifestHash, report: nativeHash, mutants: timings, runs }),
        );
      const recorder = runRecorder(save);
      save(recorder.runs);
      const entries = await replayAll(
        cases,
        workspace,
        new CucumberRunner(root, replay.profile, work),
        // The bound of a run follows the scenarios of the lot's report, the count its judge reads, under the ceiling.
        runLimitMs(limit, tests.size),
        {
          discoverRuntimeErrors: true,
          onTiming: ({ file, id, status }, elapsedMs) => {
            timings.push({ file, id, status, elapsedMs: Math.round(elapsedMs) });
            save(recorder.runs);
          },
          onRun: recorder.onRun,
        },
      );
      workspace.write(
        receipt(lane),
        jsonText({ producer, manifest: manifestHash, record: { report: nativeHash, mutants: entries } }),
      );
      out.write(
        `lot de rejeu ${lane} : ${entries.length} mutant(s), ${entries.filter(({ divergence }) => divergence !== null).length} divergence(s)\n`,
      );
    } else {
      // The announced plan is given by a job that runs the code it plans for: compared, never echoed nor read.
      if (selected !== lanes)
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
        const { proof, cases, nativeHash, manifestHash, tests } = proved(number, directory);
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
