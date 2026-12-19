import { parseArguments } from '../domain/arguments.js';
import type { BaseInput } from '../domain/count.js';
import {
  changedLines,
  parseRawDiff,
  requireSharedLineCoordinates,
  wholeFile,
  type ChangedFile,
} from '../domain/diff.js';
import {
  isJobFeature,
  isProduction,
  matchesAny,
  mayHoldProduction,
  type Job,
  type Layout,
} from '../domain/layout.js';
import { requireLiteralMutationPath } from '../domain/mutate-pattern.js';
import { retiredFiles } from '../domain/debt.js';
import { fullPerimeter, mutationFiles, perimeterOf } from '../domain/mutation.js';
import { baseOf, renderReport } from '../domain/report.js';
import type { StaticSet } from '../domain/run.js';
import { sealedViolations } from '../domain/sealed.js';
import type { ReadFailure } from '../domain/violation.js';
import { evaluate } from '../domain/verdict.js';
import {
  CONFIG_PATH,
  jobOf,
  parseGateBase,
  parseGateConfig,
  parseReplayRecord,
  type GateConfig,
} from './config.js';
import { parseCucumberReport, parseCucumberShards } from './cucumber-report.js';
import { compareDebt, generateDebt, readDebt, realignDebt } from './debt.js';
import type { ChangeScope, GateContext, Output } from './gate-context.js';
import { inventoryCommand, INVENTORY_PATH } from './gate-inventory.js';
import { replayCommand } from './gate-replay.js';
import { GitRepository } from './git.js';
import { compileFeature } from './gherkin.js';
import { jsonText } from './json.js';
import { parseMutationReport } from './mutation-report.js';
import { sha256 } from './replay.js';
import { literalStrykerPattern } from './stryker-pattern.js';
import { Workspace } from './workspace.js';

function staticSet(paths: readonly string[], read: (path: string) => string): StaticSet {
  const ids: string[] = [];
  const errors: string[] = [];
  for (const path of paths) {
    const compiled = compileFeature(path, read(path));
    if ('failure' in compiled) errors.push(compiled.failure);
    else ids.push(...compiled);
  }
  return { ids, errors };
}

/**
 * The production files of `layout` that changed: the diff against the first parent (every tracked file without one),
 * plus untracked files as whole additions. Each is read as a mutation source, refused when Stryker could not take it
 * literally or would not count its lines as git does.
 */
export function changedFiles(
  repository: GitRepository,
  workspace: Workspace,
  firstParent: string | null,
  layout: Layout,
): ChangedFile[] {
  const untracked = repository.untracked();
  const tracked = firstParent === null ? repository.tracked() : [];
  const changed = firstParent === null ? [] : parseRawDiff(repository.changedPaths(firstParent));
  const include = (path: string) => isProduction(layout, path);
  requireNoSourceLink(workspace, layout);
  const source = (path: string) => validateMutationSource(path, workspace.requireSource(path));
  return [
    ...tracked.filter(include).flatMap((path) => {
      // A file of the index that the checkout no longer holds is no addition of a root commit.
      const text = workspace.readSource(path);
      return text === null ? [] : [wholeFile(path, validateMutationSource(path, text))];
    }),
    ...changed
      .filter(({ path }) => include(path))
      .map(({ path, deleted }) => {
        if (!deleted) source(path);
        return {
          path,
          deleted,
          lines: deleted ? [] : changedLines(path, repository.patch(firstParent as string, path)),
        };
      }),
    ...untracked.filter(include).map((path) => wholeFile(path, source(path))),
  ];
}

/**
 * Git lists a link as one path, ignores some, and keeps the others of the first parent out of the diff: Node would load
 * through any of them sources no perimeter holds. The directories that can hold sources are walked on disk.
 */
function requireNoSourceLink(workspace: Workspace, layout: Layout): void {
  const [link] = workspace.linksWhere(
    (path) => isProduction(layout, path) || mayHoldProduction(layout, path),
  );
  if (link !== undefined) throw new Error('GATE_SOURCE_LINK : ' + link);
}

function validateMutationSource(path: string, source: string): string {
  requireLiteralMutationPath(path);
  requireSharedLineCoordinates(path, source);
  return source;
}

/** The mutation debt registry and the perimeter Stryker must mutate: rule 5's, plus the files of retired entries. */
export function mutationScope(
  config: GateConfig,
  changes: readonly ChangedFile[],
  workspace: Workspace,
  repository: GitRepository,
  firstParent: string | null,
) {
  const debt = readDebt(config.debt, workspace, repository, firstParent);
  const production = workspace.glob(config.production);
  return { debt, perimeter: perimeterOf(config, changes, retiredFiles(debt, production)) };
}

/**
 * The mutation debt registry and the perimeter of the full pass (docs/design/journal/268.md): every production file of
 * the judged commit `head`, mutated whole, whatever its diff. The checkout must be that commit on every production
 * path: a production file the working tree changed, deleted or added is refused, so that the lanes, which check out the
 * commit, and the judge mutate one perimeter, the one `debt compare` derives again from the commit.
 */
export function fullMutationScope(
  config: GateConfig,
  workspace: Workspace,
  repository: GitRepository,
  head: string,
  firstParent: string | null,
) {
  requireNoSourceLink(workspace, config);
  const [changed] = [
    ...parseRawDiff(repository.changedPaths(head)).map(({ path }) => path),
    ...repository.untracked(),
  ].filter((path) => isProduction(config, path));
  if (changed !== undefined) throw new Error('GATE_FULL_TREE_CHANGED : ' + changed);
  const debt = readDebt(config.debt, workspace, repository, firstParent);
  return { debt, perimeter: fullPerimeter(config, repository.filesAt(head)) };
}

type MutationScope = ReturnType<typeof mutationScope>;

/** The inputs of rule 7, null when gate.json declares neither a canary nor a replay. */
function controlOf(config: GateConfig, workspace: Workspace, mutationText: string | null) {
  if (config.canary === undefined && config.replay === undefined) return null;
  const record = config.replay === undefined ? null : workspace.read(config.replay.record);
  return {
    canary: config.canary ?? null,
    replay:
      config.replay === undefined ? null : { record: record === null ? null : parseReplayRecord(record) },
    reportHash: mutationText === null ? null : sha256(mutationText),
  };
}

/** The mutation report of a job with mutation, checked against the lots of its perimeter, and the controls of rule 7. */
async function mutationEvidence(
  config: GateConfig,
  root: string,
  workspace: Workspace,
  scope: MutationScope,
) {
  const path = config.reports.mutation;
  const text = workspace.read(path);
  const parsed = text === null ? { failure: `${path} absent` } : parseMutationReport(text);
  const report =
    'failure' in parsed
      ? parsed
      : await (
          await import('./local-mutation-proof.js')
        ).verifyVerdictInventory(root, scope.perimeter, parsed, (file) => workspace.readSource(file));
  return { ...scope, report, control: controlOf(config, workspace, text) };
}

/** A production checkout lease can revoke or publish the checked Linux result. */
export interface GateReceiptAuthority {
  discard(): void;
  publish(config: GateConfig, workspace: Workspace): void;
}

async function gate(
  config: GateConfig,
  job: Job,
  command: 'plan' | 'check',
  root: string,
  env: NodeJS.ProcessEnv,
  out: Output,
  workspace: Workspace,
  receipt?: GateReceiptAuthority,
) {
  const repository = new GitRepository(root);
  const { head, firstParent, destination } = repository.judged(config.destination);
  let scope: MutationScope | null = null;
  // A job with mutation refuses a nested repository when it lists its untracked changes; a job without, here.
  if (job.mutation)
    scope = mutationScope(
      config,
      changedFiles(repository, workspace, firstParent, config),
      workspace,
      repository,
      firstParent,
    );
  else repository.requireNoNested();
  const reports = config.reports;
  if (command === 'plan') {
    // The canary is mutated whole in every run with mutation: rule 7 reads it before any verdict on the code.
    const canary = config.canary === undefined ? [] : [config.canary.file];
    const mutate =
      scope === null
        ? []
        : mutationFiles(scope.perimeter, canary).map((file) => literalStrykerPattern(root, file));
    workspace.write(reports.plan, jsonText({ job: job.name, head, firstParent, destination, mutate }));
    out.write(`plan ${job.name} : ${mutate.length} motif(s) à muter -> ${reports.plan}\n`);
    return 0;
  }
  // Rule 8: what the working tree did to the sealed files the first parent records (a root commit has none).
  const sealed =
    firstParent === null
      ? []
      : sealedViolations(config.sealed, parseRawDiff(repository.changedPaths(firstParent)));
  const inJob = (path: string) => isJobFeature(config, job, path);
  const staticNow = staticSet(
    workspace.glob(config.features).filter(inJob),
    (path) => workspace.read(path) as string,
  );
  const staticParent =
    firstParent === null
      ? []
      : staticSet(repository.filesAt(firstParent).filter(inJob), (path) => repository.show(firstParent, path))
          .ids;
  const shards = env['AOS_CUCUMBER_SHARDS'];
  const inScope = (uri: string) => matchesAny(uri, job.features);
  const run = (() => {
    if (shards !== undefined) {
      // GitHub Actions limits a job matrix to 256 jobs (docs.github.com/en/actions/reference/limits).
      if (!/^[1-9]\d*$/.test(shards) || Number(shards) > 256)
        return { failure: 'nombre de lots Cucumber invalide' };
      const reports = Array.from({ length: Number(shards) }, (_, i) =>
        workspace.read(`reports/cucumber-shards/${i + 1}/cucumber.ndjson`),
      );
      return parseCucumberShards(reports, inScope);
    }
    const cucumber = workspace.read(reports.cucumber);
    return cucumber === null
      ? { failure: `${reports.cucumber} absent` }
      : parseCucumberReport(cucumber, inScope);
  })();
  const baseText = workspace.read(reports.base);
  const base: BaseInput = baseText === null ? null : parseGateBase(baseText);
  const verdict = evaluate({
    job: job.name,
    head,
    firstParent,
    destination,
    staticNow,
    staticParent,
    run,
    base,
    sealed,
    // A job without mutation reads no mutation report.
    mutation: scope === null ? null : await mutationEvidence(config, root, workspace, scope),
  });
  const report = renderReport(verdict);
  workspace.write(reports.report, report);
  const summary = env['GITHUB_STEP_SUMMARY'];
  if (summary !== undefined && summary !== '') workspace.append(summary, report);
  if (verdict.green) workspace.write(reports.baseOut, jsonText(baseOf(verdict)));
  else workspace.remove(reports.baseOut);
  out.write(report);
  if (verdict.green && job.name === 'linux') receipt?.publish(config, workspace);
  return verdict.green ? 0 : 1;
}

/** How a run of `test-gate` is given its checkout, environment, output and files, and the lease of the Linux result. */
export interface GateRun {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly out: Output;
  readonly workspace?: Workspace;
  readonly receipt?: GateReceiptAuthority;
}

/**
 * `test-gate plan|check [--job <name>]`, `test-gate debt [realign|compare]` or `test-gate replay` run in `run.root`, the process argv as given by Node.
 * Returns the exit code: 0 green (or plan or debt registry written), 1 red or unusable input. Never throws on a bad input: it is reported and red.
 */
export async function runGate(argv: readonly string[], run: GateRun): Promise<number> {
  const { root, env, out, workspace = new Workspace(root), receipt } = run;
  const refuse = (failure: string) => {
    out.write(`porte de test : ${failure}\n`);
    return 1;
  };
  const [, , ...args] = argv;
  const command = parseArguments(args);
  if ('failure' in command) return refuse(command.failure);
  if (command.name === 'check' && command.job === 'linux') receipt?.discard();
  if (command.name === 'inventory') workspace.remove(INVENTORY_PATH);
  const config = readConfig(workspace);
  if ('failure' in config) return refuse(config.failure);
  const context: GateContext = {
    root,
    env,
    out,
    workspace,
    config,
    refuse,
    scope: () => changeScope(root, workspace, config),
  };
  const name = command.name;
  if (name === 'realign' || name === 'compare' || name === 'debt')
    return refused(context, async () => debtCommand(context, name));
  if (command.name === 'replay') return refused(context, () => replayCommand(context));
  const job = jobOf(config, command.job);
  if (job === null) return refuse(`job inconnu : ${command.job}`);
  if (
    command.name === 'inventory' ||
    command.name === 'inventory-check' ||
    command.name === 'inventory-project'
  )
    return inventoryCommand(context, command.name, job);
  const judged = command.name;
  return refused(context, () => gate(config, job, judged, root, env, out, workspace, receipt));
}

/** The exit code of `command`, or the refusal of what it threw. */
async function refused(context: GateContext, command: () => Promise<number>): Promise<number> {
  try {
    return await command();
  } catch (error) {
    return context.refuse((error as Error).message);
  }
}

/** The configuration of the gate, or why it cannot be read. */
function readConfig(workspace: Workspace): GateConfig | ReadFailure {
  let text;
  try {
    text = workspace.read(CONFIG_PATH);
  } catch (error) {
    return { failure: (error as Error).message };
  }
  if (text === null) return { failure: `${CONFIG_PATH} absent` };
  const config = parseGateConfig(text);
  return 'failure' in config ? { failure: `${CONFIG_PATH} : ${config.failure}` } : config;
}

/** The scope of the change the working tree holds against the first parent of the judged commit. */
function changeScope(root: string, workspace: Workspace, config: GateConfig): ChangeScope {
  const repository = new GitRepository(root);
  const { head, firstParent, destination } = repository.judged(config.destination);
  const changes = changedFiles(repository, workspace, firstParent, config);
  return {
    judged: { head, firstParent, destination },
    ...mutationScope(config, changes, workspace, repository, firstParent),
  };
}

/** `test-gate debt`, `debt realign` or `debt compare`: the registry written, realigned or compared. */
function debtCommand(context: GateContext, name: 'realign' | 'compare' | 'debt'): number {
  const { config, workspace, out } = context;
  if (name === 'realign') {
    const result = realignDebt(config, workspace);
    if ('failure' in result) return context.refuse(result.failure);
    out.write(result.summary);
    return result.aligned ? 0 : 1;
  }
  const result =
    name === 'compare'
      ? compareDebt(config, workspace, new GitRepository(context.root), context.env)
      : generateDebt(config, workspace);
  const failed = 'failure' in result;
  if (failed) context.refuse(result.failure);
  else out.write(result.summary);
  if ('observationUnavailable' in result)
    out.write('mutation-full : constat de comparaison indisponible pour Maintain\n');
  return failed ? 1 : 0;
}
