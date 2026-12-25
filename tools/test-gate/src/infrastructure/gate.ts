import { parseArguments } from '../domain/arguments.js';
import type { BaseInput } from '../domain/count.js';
import { parseRawDiff } from '../domain/diff.js';
import { isJobFeature, matchesAny, type Job } from '../domain/layout.js';
import { mutationFiles } from '../domain/mutation.js';
import { baseOf, renderReport } from '../domain/report.js';
import type { StaticSet } from '../domain/run.js';
import { sealedViolations } from '../domain/sealed.js';
import type { ReadFailure } from '../domain/violation.js';
import { evaluate } from '../domain/verdict.js';
import { countedIn, numbered } from '../domain/work.js';
import { CONFIG_PATH, jobOf, parseGateBase, parseGateConfig, type GateConfig } from './config.js';
import { parseCucumberReport, parseCucumberShards } from './cucumber-report.js';
import { generateDebt, realignDebt } from './debt.js';
import type { GateContext, Output } from './gate-context.js';
import { GitRepository } from './git.js';
import { compileFeature } from './gherkin.js';
import { jsonText } from './json.js';
import { parseMutationReport } from './mutation-report.js';
import { changedFiles, mutationScope, type MutationScope } from './mutation-scope.js';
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

/** The mutation report of a job with mutation, checked against the lots of its perimeter, and the canary of rule 7. */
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
  return { ...scope, report, canary: config.canary ?? null };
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
      const jobs = countedIn(shards);
      if (jobs === undefined) return { failure: 'liste des lots Cucumber invalide' };
      const reports = numbered(jobs).map((job) =>
        workspace.read(`reports/cucumber-shards/${job}/cucumber.ndjson`),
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
 * `test-gate plan|check [--job <name>]`, `test-gate first-run`, `test-gate mutants` or `test-gate debt [realign]` run in
 * `run.root`, the process argv as given by Node.
 * Returns the exit code: 0 green (or a file written), 1 red or unusable input. Never throws on a bad input: it is
 * reported and red.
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
  const config = readConfig(workspace);
  if ('failure' in config) return refuse(config.failure);
  const context: GateContext = { workspace, config, out, refuse };
  try {
    if (command.name === 'realign' || command.name === 'debt') return debtCommand(context, command.name);
    if (command.name === 'first-run' || command.name === 'mutants') {
      const { runLocalMutants } = await import('./local-mutants.js');
      return await runLocalMutants(command.name, { root, out, workspace });
    }
    const job = jobOf(config, command.job);
    if (job === null) return refuse(`job inconnu : ${command.job}`);
    return await gate(config, job, command.name, root, env, out, workspace, receipt);
  } catch (error) {
    return refuse((error as Error).message);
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

/** `test-gate debt` or `debt realign`: the registry written or realigned. */
function debtCommand(context: GateContext, name: 'realign' | 'debt'): number {
  const { config, workspace, out } = context;
  if (name === 'realign') {
    const result = realignDebt(config, workspace);
    if ('failure' in result) return context.refuse(result.failure);
    out.write(result.summary);
    return result.aligned ? 0 : 1;
  }
  const result = generateDebt(config, workspace);
  if ('failure' in result) return context.refuse(result.failure);
  out.write(result.summary);
  return 0;
}
