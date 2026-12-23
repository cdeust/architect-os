// The composition root of `npm run watch` (docs/design/anthropic-watch.md §3): the one place that builds objects. The
// entry `cli.ts` only hands it the process.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { check } from './application/check.js';
import { loadRegister } from './application/load.js';
import { loadTiers } from './application/maintain.js';
import { readSources } from './application/read.js';
import { BandsRefusal } from './domain/bands.js';
import type { Files } from './domain/ports.js';
import { defaultLimits, FetchSources, type Limits } from './infrastructure/fetch-sources.js';
import { FsFiles } from './infrastructure/fs-files.js';
import {
  bandsCommand,
  detectJob,
  holdJob,
  refusing,
  required,
  shippedCommand,
  triageCommand,
  type BandsHost,
  type Outputs,
} from './infrastructure/bands-command.js';
import { decisionsOf } from './infrastructure/decision-table.js';
import { GithubCi, type Waiting } from './infrastructure/github-ci.js';
import { maintainCommand, type ScheduledWatchHost } from './infrastructure/maintain-command.js';
import { watchNeeds } from './infrastructure/github-needs.js';
import { parseTiers } from './infrastructure/maintain-schema.js';
import { parseMaintainForm } from './infrastructure/maintain-form.js';
import { scheduledHostFromNeeds } from './infrastructure/scheduled-needs.js';
import { holdAlertsJob, selectJob } from './infrastructure/scan-command.js';
import { parseRegister } from './infrastructure/register-schema.js';

const USAGE = 'usage: watch check [--keep <dossier>] | watch read <id> [<id>...] [--keep <dossier>]';

/** What the command needs from its process; every one of them is injected. */
export interface WatchDependencies {
  /** The arguments after the script: the command and its operands. */
  readonly argv: readonly string[];
  readonly cwd: string;
  /** The root of the repository, where `tools/watch/watch.json` is. */
  readonly root: string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly fetch: typeof fetch;
  readonly clock: () => Date;
  /** Resolves once that many milliseconds are over. */
  readonly wait: (ms: number) => Promise<unknown>;
  /** The time and size limits per source; a scenario gives small ones. */
  readonly limits: Limits;
  readonly maintainHost?: ScheduledWatchHost;
  /** The token `watch bands` reads the runs of GitHub Actions with; no other command uses it. */
  readonly ciToken?: string;
}

/** The path made absolute, its deepest existing ancestor canonical (`/tmp` is a link on macOS). */
function canonical(path: string): string {
  const absolute = resolve(path);
  const missing: string[] = [];
  let ancestor = absolute;
  while (!existsSync(ancestor)) {
    missing.unshift(basename(ancestor));
    ancestor = dirname(ancestor);
  }
  return join(realpathSync(ancestor), ...missing);
}

/**
 * The command; its exit code is 0 (up to date, or read), 1 (a source is behind), 2 (a refusal, one line on stderr) or 3
 * (a source is unreadable, or an error nobody foresaw): a caller that reads the code alone tells them apart.
 */
export async function runWatch(deps: WatchDependencies): Promise<number> {
  try {
    return await command(deps);
  } catch {
    deps.stderr.write('architect-os watch: erreur inattendue\n');
    return 3;
  }
}

async function command(deps: WatchDependencies): Promise<number> {
  const refuse = (reason: string): number => {
    deps.stderr.write(`architect-os watch: ${reason}\n`);
    return 2;
  };
  const [name, ...operands] = deps.argv;
  if (name === 'maintain')
    return maintainCommand(operands, deps.maintainHost, (line) => deps.stdout.write(line + '\n'), refuse);
  if (name === 'bands' || name === 'triage' || name === 'shipped') return bands(deps, name, operands);
  if (name !== 'check' && name !== 'read') return refuse(USAGE);

  const ids: string[] = [];
  let keepArgument: string | undefined;
  for (let i = 0; i < operands.length; i++) {
    const operand = operands[i] as string;
    if (operand === '--keep') {
      i++;
      const folder = operands[i];
      if (folder === undefined || keepArgument !== undefined) return refuse(USAGE);
      keepArgument = folder;
    } else if (operand.startsWith('-') || name === 'check') {
      return refuse(USAGE);
    } else {
      ids.push(operand);
    }
  }

  const root = canonical(deps.root);
  let keep: Files | undefined;
  if (keepArgument !== undefined) {
    const folder = canonical(resolve(deps.cwd, keepArgument));
    // Outside the repository: the way from its root to the folder starts by going up. The repository itself is `''`.
    const way = relative(root, folder);
    if (way.split(sep)[0] !== '..') return refuse(`--keep ${keepArgument} est dans le dépôt`);
    keep = new FsFiles(folder);
  }

  const repository = new FsFiles(root);
  const loaded = loadRegister(repository, parseRegister);
  if (!loaded.ok) return refuse(loaded.reason);
  const sources = new FetchSources(deps.fetch, deps.limits);

  if (name === 'check') {
    const report = await check({ sources, repository, keep }, loaded.register);
    deps.stdout.write(`${report.lines.join('\n')}\n`);
    return report.code;
  }
  const today = deps.clock().toISOString().slice(0, 10);
  const outcome = await readSources({ sources, repository, keep, today }, loaded.register, ids);
  if ('refusal' in outcome) return refuse(outcome.refusal);
  deps.stdout.write(`${outcome.lines.join('\n')}\n`);
  return outcome.code;
}

const bandsHost = (deps: WatchDependencies): BandsHost => ({
  repository: new FsFiles(deps.root),
  clock: deps.clock,
  write: (line) => deps.stdout.write(line),
  warn: (line) => deps.stderr.write(line),
});

const ciOf = ({ fetch: fetchFn, ciToken, limits }: WatchDependencies, waiting?: Waiting): GithubCi => {
  if (!ciToken) throw new BandsRefusal('METRIC_UNREAD', 'GH_TOKEN is not set');
  return new GithubCi(fetchFn, ciToken, limits.timeoutMs, waiting);
};

/** The commands of the control bands (journal, §406) a person runs. None of them asks a model. */
function bands(
  deps: WatchDependencies,
  name: 'bands' | 'triage' | 'shipped',
  operands: readonly string[],
): Promise<number> {
  const host = bandsHost(deps);
  return refusing(host, () => {
    switch (name) {
      case 'bands':
        return bandsCommand(operands, host, ciOf(deps));
      case 'triage':
        return triageCommand(operands, host, new FsFiles(deps.cwd));
      case 'shipped':
        return shippedCommand(operands, host);
    }
  });
}

/** Writes outputs in the form of several lines: the delimiter is new, so no value can close it. */
const githubOutputs =
  (file: string): Outputs =>
  (outputs) => {
    for (const [name, value] of Object.entries(outputs)) {
      const end = randomUUID();
      appendFileSync(file, `${name}<<${end}\n${value}\n${end}\n`);
    }
  };

/** What the process of a hosted job gives, once the host is known. */
interface HostedJob {
  readonly env: NodeJS.ProcessEnv;
  readonly host: BandsHost;
  readonly output: Outputs;
  /** A new folder of the admitted run, which owns it: a second use of it is refused by the system. */
  readonly folder: (name: string) => Files;
}
/** The queue of Maintain. */
const QUEUE = 'watch-intents';

const stateOf = (env: NodeJS.ProcessEnv): string => join(env.ARCHITECT_OS_RUN_DIR!, 'state');

/** Runs one job of a workflow file of the default branch of this repository, and none elsewhere. */
async function hosted(
  proc: WatchProcess & { readonly env: NodeJS.ProcessEnv },
  deps: WatchDependencies,
  workflow: string,
  jobs: Readonly<Record<string, (job: HostedJob) => Promise<number> | number>>,
): Promise<number> {
  const { env } = proc;
  const [name, ...rest] = deps.argv;
  const { GITHUB_OUTPUT } = env;
  const known =
    env.GITHUB_REPOSITORY === 'cdeust/architect-os' &&
    env.GITHUB_WORKFLOW_REF === `cdeust/architect-os/.github/workflows/${workflow}@refs/heads/main`;
  const job = Object.entries(jobs).find(([id]) => id === name)?.[1];
  if (!known || !GITHUB_OUTPUT || rest.length > 0 || job === undefined) {
    deps.stderr.write('architect-os watch: BANDS_HOST_UNAVAILABLE\n');
    return 2;
  }
  const host = bandsHost(deps);
  const folder = (name: string): Files => {
    const path = join(stateOf(env), name);
    mkdirSync(path, 0o700);
    return new FsFiles(path);
  };
  try {
    return await refusing(host, () => job({ env, host, output: githubOutputs(GITHUB_OUTPUT), folder }));
  } catch {
    // An error nobody foresaw must not expose host paths or contents in the job log.
    deps.stderr.write('architect-os watch: BANDS_HOST_ERROR\n');
    return 3;
  }
}

/** What an earlier job handed over as a file; undefined when it handed nothing, which every reader refuses by name. */
const handedOver = (file: string): string | undefined =>
  existsSync(file) ? String(readFileSync(file)) : undefined;

/** The two jobs of `bands.yml` that run this tool. */
export const runBandsJob = (
  proc: WatchProcess & { readonly env: NodeJS.ProcessEnv },
  deps: WatchDependencies = watchDependencies(proc),
): Promise<number> =>
  hosted(proc, deps, 'bands.yml', {
    detect: ({ host, output, folder }) => detectJob(host, ciOf(deps), () => folder('bands-alert'), output),
    hold: async ({ env, host, output, folder }) => {
      const { findCredential } = await import('@architect-os/sandbox');
      const input = {
        alert: handedOver(env.ALERT!),
        diagnosis: handedOver(env.ANSWER!),
        run: env.GITHUB_RUN_ID!,
        attempt: env.GITHUB_RUN_ATTEMPT!,
        credential: (text: string) => findCredential(text),
      };
      return holdJob(host, folder(QUEUE), input, output);
    },
  });

/** The two jobs of `codebase-scan.yml` that run this tool. The first reads the committed files its step listed. */
export const runScanJob = (
  proc: WatchProcess & { readonly env: NodeJS.ProcessEnv },
  deps: WatchDependencies = watchDependencies(proc),
): Promise<number> =>
  hosted(proc, deps, 'codebase-scan.yml', {
    // Its time limit is longer than a limit of GitHub: a day whose parts nobody chose is a day nothing is read.
    select: ({ env, host, output }) => {
      const { clock, wait } = deps;
      const ci = ciOf(deps, { clock, wait, decide: decisionsOf(host.repository, 'github_wait') });
      return selectJob(host, ci, new FsFiles(stateOf(env)), output);
    },
    hold: ({ env, host, folder }) =>
      holdAlertsJob(host, folder(QUEUE), {
        part: env.PART!,
        alerts: env.ALERTS!,
        run: env.GITHUB_RUN_ID!,
        attempt: env.GITHUB_RUN_ATTEMPT!,
        sha: env.GITHUB_SHA!,
      }),
  });

/** The process, as far as the command reads it. */
export interface WatchProcess {
  readonly env?: NodeJS.ProcessEnv;
  readonly argv: readonly string[];
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  cwd(): string;
}

/** The real dependencies: the streams of the process, `fetch`, the clock, the repository this module sits in. */
export function watchDependencies(proc: WatchProcess): WatchDependencies {
  return {
    argv: proc.argv.slice(2),
    cwd: proc.cwd(),
    root: fileURLToPath(new URL('../../../', import.meta.url)),
    stdout: proc.stdout,
    stderr: proc.stderr,
    fetch,
    clock: () => new Date(),
    wait: setTimeout,
    limits: defaultLimits(),
    ciToken: proc.env?.GH_TOKEN,
  };
}

/** Only the admitted scheduled runner supplies a queue. The public CLI has no host, even with these labels. */
export async function runScheduledWatch(
  proc: WatchProcess & { readonly env: NodeJS.ProcessEnv },
): Promise<number> {
  const deps = watchDependencies(proc);
  const { env } = proc;
  const scheduler = watchNeeds(env);
  if (!scheduler || deps.argv.length !== 0) {
    deps.stderr.write('architect-os watch: MAINTAIN_HOST_UNAVAILABLE\n');
    return 2;
  }
  try {
    // The admitted run owns the fresh state directory. A second invocation cannot reuse its queue.
    const folder = join(env.ARCHITECT_OS_RUN_DIR!, 'state', 'watch-intents');
    const repository = new FsFiles(deps.root);
    const { findCredential } = await import('@architect-os/sandbox');
    const tiers = loadTiers(repository, parseTiers, findCredential);
    mkdirSync(folder, 0o700);
    const maintainHost = scheduledHostFromNeeds(scheduler, {
      repository,
      queue: new FsFiles(folder),
      tiers,
      parseForm: parseMaintainForm,
    });
    return await runWatch({
      ...deps,
      argv: ['maintain', env.GITHUB_RUN_ID!, env.GITHUB_RUN_ATTEMPT!],
      maintainHost,
    });
  } catch {
    // A configuration or queue failure must not expose host paths or contents in the job log.
    deps.stderr.write('architect-os watch: MAINTAIN_HOST_ERROR\n');
    return 3;
  }
}
