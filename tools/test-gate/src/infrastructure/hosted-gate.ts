import { z } from 'zod';

import { canaryViolations } from '../domain/canary.js';
import { admitFullPass } from '../domain/full-pass.js';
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
  type HostedSlice,
} from './hosted-lots.js';
import { jsonText, parseJson } from './json.js';
import { mutationLots } from './mutation-inventory.js';
import type { Lot } from './mutation-lot-proof.js';
import { requireNativeMutationReport } from './mutation-report.js';
import { combineHostedNative, projectNative } from './mutation-shards.js';
import { verifyMutationCatalog } from './mutation-catalog.js';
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
 * `hosted-gate lanes`, `inventory|verify|replay <lot>` or `collect <plan annoncé>`, run in `root`. Every command
 * derives the plan again from the checkout it runs in (the judged commit, its first parent, the descriptive files of
 * the tree, and the scope `AOS_MUTATION_SCOPE` of `env`, which every job of a campaign receives alike): a lane takes
 * its slice from it, and `collect`, the judge, requires the receipts of exactly its lanes. What the plan job announced
 * starts the lanes and is compared with the plan of the judge; it is never read as one.
 *
 * The scope `diff` (or none) is the gate of a change: the perimeter of rule 5, the canary and the perimeter replayed.
 * The scope `full` is the full pass (docs/design/journal/268.md): every production file of the commit mutated whole,
 * under the lane policy of the full pass, every verdict replayed, and the scope written in each manifest, so that a lot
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
 * (domain/full-pass.ts): otherwise every command refuses it by name, the plan announces no lane, and no lane, replay
 * or judge has anything to run.
 */
function fullSlices(lots: readonly Lot[], canary: string, read: (path: string) => string, root: string) {
  const throughput = parseThroughput(read(FULL_THROUGHPUT));
  if ('failure' in throughput) throw new Error(FULL_THROUGHPUT + ' : ' + throughput.failure);
  const { slices, loads } = planFullSlices(lots, canary, throughput, root);
  const admitted = admitFullPass(throughput, loads);
  if ('failure' in admitted) throw new Error(admitted.failure);
  return slices;
}

export async function runHostedGate(
  args: readonly string[],
  root: string,
  out: Output,
  workspace: Workspace,
  env: Readonly<NodeJS.ProcessEnv>,
): Promise<number> {
  const [command, selected] = args;
  const lane = Number(selected);
  // A matrix of GitHub Actions holds at most 256 jobs: three digits name any lane a plan can open.
  const validLane = args.length === 2 && /^[1-9][0-9]{0,2}$/.test(String(selected));
  const planning = command === 'lanes' && args.length === 1;
  const collecting = command === 'collect' && args.length === 2;
  // The lanes of the plan, as `lanes` leaves them for the job that starts them and for the download of the judge.
  const announcement = 'reports/mutation-lanes.json';
  try {
    if (!planning && !collecting && (!validLane || !LANE_COMMANDS.includes(command)))
      throw new Error('usage : hosted-gate lanes | inventory|verify|replay <lot> | collect <plan annoncé>');
    if (planning) workspace.remove(announcement);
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
    const slices = fullPass
      ? fullSlices(full, canary.file, read, root)
      : changeSlices(full, canary.file, read, root);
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
