import {
  debtEntries,
  debtIdentity,
  newSurvivors,
  realign,
  renderGenerated,
  renderRealigned,
  type DebtInput,
  type DebtRegistry,
} from '../domain/debt.js';
import { isProduction } from '../domain/layout.js';
import type { ReadFailure } from '../domain/violation.js';
import { z } from 'zod';
import { parseReplayRecord, type GateConfig } from './config.js';
import { canaryViolations } from '../domain/canary.js';
import { replayViolations } from '../domain/replay.js';
import { sha256 } from './replay.js';
import type { GitRepository } from './git.js';
import { jsonText, parseJson } from './json.js';
import { parseMutationReport } from './mutation-report.js';
import type { Workspace } from './workspace.js';

const Position = z.strictObject({
  line: z.number().int().positive(),
  column: z.number().int().nonnegative(),
});

/** Schema of the mutation debt registry (gate.json `debt`). */
export const DebtRegistrySchema = z.strictObject({
  survivors: z.array(
    z.strictObject({
      file: z.string().min(1),
      start: Position,
      end: Position,
      mutator: z.string().min(1),
      original: z.string(),
      replacement: z.string(),
    }),
  ),
});

export function parseDebtRegistry(text: string): DebtRegistry | ReadFailure {
  return parseJson(DebtRegistrySchema, text);
}

/** The text of the given files that exist in the working tree. */
function sourcesOf(files: Iterable<string>, workspace: Workspace): Map<string, string> {
  const sources = new Map<string, string>();
  for (const file of files) {
    const text = workspace.readSource(file);
    if (text !== null) sources.set(file, text);
  }
  return sources;
}

/** The registry of the working tree and of the first parent, and which of their files exist in the tree. */
export function readDebt(
  path: string,
  workspace: Workspace,
  repository: GitRepository,
  firstParent: string | null,
): DebtInput {
  const text = workspace.read(path);
  const current = text === null ? { failure: `${path} absent` } : parseDebtRegistry(text);
  const parent =
    firstParent === null || !repository.filesAt(firstParent).includes(path)
      ? null
      : parseDebtRegistry(repository.show(firstParent, path));
  const entries = [current, parent].flatMap((registry) =>
    registry === null || 'failure' in registry ? [] : registry.survivors,
  );
  const sources = sourcesOf(
    entries.map((entry) => entry.file),
    workspace,
  );
  return { path, current, parent, present: new Set(sources.keys()), sources };
}

/**
 * `test-gate debt`: writes the registry from the mutation report. The summary to print, or the reason the gate
 * refuses: the registry can only shrink, so it is never regenerated.
 */
export function generateDebt(config: GateConfig, workspace: Workspace): { summary: string } | ReadFailure {
  const computed = computeDebt(config, workspace);
  if ('failure' in computed) return computed;
  return { summary: computed.summary };
}

function computeDebt(config: GateConfig, workspace: Workspace) {
  if (workspace.exists(config.debt)) {
    return {
      failure: `le registre ne peut que rétrécir : on ne le régénère pas (${config.debt} existe déjà)`,
    };
  }
  const text = workspace.read(config.reports.mutation);
  const report = text === null ? { failure: `${config.reports.mutation} absent` } : parseMutationReport(text);
  if ('failure' in report) return { failure: `rapport de mutation illisible : ${report.failure}` };
  // Production files only: the canary of rule 7 is mutated in the same run and keeps its survivors on purpose.
  const survivors = debtEntries(report).filter((entry) => isProduction(config, entry.file));
  workspace.write(config.debt, jsonText({ survivors }));
  return { summary: renderGenerated(config.debt, survivors), report, source: text!, survivors };
}

const observationPath = 'reports/mutation-observation.json';

/** Compare the committed registry with the native report without changing the checkout. */
export function compareDebt(
  config: GateConfig,
  workspace: Workspace,
  git: GitRepository,
  env: Readonly<NodeJS.ProcessEnv> = {},
): ({ summary: string } | ReadFailure) & { observationUnavailable?: true } {
  const committed = 'reports/mutation-debt.committed.json';
  const computed = 'reports/mutation-debt.computed.json';
  workspace.remove(committed);
  workspace.remove(computed);
  const text = git.show('HEAD', config.debt);
  workspace.write(committed, text);
  const result = computeDebt({ ...config, debt: computed }, workspace);
  const different = !('failure' in result) && workspace.read(computed) !== text;
  const verdict =
    'failure' in result
      ? result
      : different
        ? { failure: 'registre de dette différent du rapport complet' }
        : { summary: result.summary };
  // Only the scheduled producer requests the side channel. Never replace the comparison's
  // result with a diagnostic about optional evidence. Discard a previous receipt before
  // qualifying the new one; no fingerprint is written if invalidation fails.
  if (env.AOS_FULL_REPLAY && env.GITHUB_JOB === 'mutation-full' && env.GITHUB_EVENT_NAME === 'schedule') {
    try {
      if (workspace.read(observationPath) !== null) workspace.remove(observationPath);
      if (different) observeFullComparison(config, workspace, git, env, text, result);
    } catch {
      return { ...verdict, observationUnavailable: true };
    }
  }
  return verdict;
}

// An observation is possible only on the already red branch. Record the very bytes compared,
// never a reparsed log or the PR Gate's projected report. The later consumer still needs the
// terminal job result and the artifact uploaded after this step.
function observeFullComparison(
  config: GateConfig,
  workspace: Workspace,
  git: GitRepository,
  env: Readonly<NodeJS.ProcessEnv>,
  registry: string,
  comparison: Extract<ReturnType<typeof computeDebt>, { summary: string }>,
): void {
  const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: commit, GITHUB_OUTPUT: output } = env;
  const runNumber = z.string().regex(/^[1-9][0-9]{0,31}$/);
  const revision = z.string().regex(/^[0-9a-f]{40}$/);
  if (
    env.AOS_FULL_REPLAY !== 'success' ||
    !output ||
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_REPOSITORY !== 'cdeust/architect-os' ||
    env.GITHUB_WORKFLOW_REF !== 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main' ||
    !runNumber.safeParse(run).success ||
    !runNumber.safeParse(attempt).success ||
    !revision.safeParse(commit).success ||
    commit !== git.commits().head
  )
    return;
  const { report, source, survivors } = comparison;
  const { canary, replay, production } = config;
  if (
    !canary ||
    !replay ||
    !Object.keys(canary.functions).length ||
    report.gateNativeScope ||
    isProduction(config, canary.file) ||
    canaryViolations(canary, report).length
  )
    return;
  const full = [...production.include, canary.file, ...production.exclude.map((glob) => '!' + glob)];
  if (JSON.stringify(report.mutate) !== JSON.stringify(full)) return;
  const prior = parseDebtRegistry(registry);
  if (
    'failure' in prior ||
    git.show(commit, config.debt) !== registry ||
    workspace.read('reports/mutation-debt.computed.json') !== jsonText({ survivors })
  )
    return;
  const added = newSurvivors(report, prior, survivors);
  if (!added.length) return;
  const bytes = workspace.read(replay.record);
  if (!bytes) return;
  const all = [...report.files].flatMap(([file, row]) => row.mutants.map((mutant) => ({ file, mutant })));
  const digest = sha256(source);
  if (
    all.some(({ mutant }) => mutant.status === 'Pending' || mutant.status === 'CompileError') ||
    replayViolations(all, parseReplayRecord(bytes), digest).length
  )
    return;
  for (const path of new Set([canary.file, ...added.map((entry) => entry.file)]))
    if (git.show(commit, path) !== report.files.get(path)!.source) return;
  const observation = JSON.stringify({
    version: 1,
    workflow: 'mutation-full.yml',
    job: 'mutation-full',
    run,
    attempt,
    commit,
    kind: 'new-replayed-survivors',
    observedUtcDay: new Date().toISOString().slice(0, 10),
    report: digest,
    registry: sha256(registry),
    replay: sha256(bytes),
    added: added.length,
    fingerprint: sha256(JSON.stringify(added.map(debtIdentity).sort())),
  });
  // No usable receipt until both writes succeed. An output alone contains no observation;
  // the export needs the atomically committed bytes and all three matching inputs.
  const body = observation + '\n';
  workspace.append(output, 'mutation_observation_sha256=' + sha256(body) + '\n');
  workspace.replace(observationPath, body);
}

/**
 * `test-gate debt realign`: puts the entries of the registry back on their text and writes it when one moved. The
 * summary to print and whether every entry points at its text afterwards, or the reason the gate refuses.
 */
export function realignDebt(
  config: GateConfig,
  workspace: Workspace,
): { summary: string; aligned: boolean } | ReadFailure {
  const text = workspace.read(config.debt);
  const registry = text === null ? { failure: `${config.debt} absent` } : parseDebtRegistry(text);
  if ('failure' in registry) return { failure: `registre de dette illisible : ${registry.failure}` };
  const result = realign(
    registry.survivors,
    sourcesOf(
      registry.survivors.map((entry) => entry.file),
      workspace,
    ),
  );
  if (result.moved > 0) workspace.write(config.debt, jsonText({ survivors: result.survivors }));
  return {
    summary: renderRealigned(config.debt, result.moved, result.stuck),
    aligned: result.stuck.length === 0,
  };
}
