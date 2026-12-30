// The composition root of `npm run deliver` (docs/design/orchestration-fable-5-2.md §14): the one place that builds
// objects. The entry `cli.ts` only hands it the process. Every dependency of the process is injected.
import { readFileSync, realpathSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { parseIntent, IntentRefusal } from '@architect-os/contracts';
import { isStepName, readIntentFile, loadIntentForm, IntentFileRefusal } from '@architect-os/sandbox';
import { hasAdmittedRun } from '@architect-os/sandbox/runtime-context';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { targetCheckPlayer, type PlayTargetCheck } from '@architect-os/sandbox/target-checks';
import { proposeIntent } from './application/propose-intent.js';
import { fileURLToPath } from 'node:url';
import { deliver, type Delivery } from './application/deliver.js';
import { accessRefusal, deliverFromFork, type ForkTarget } from './application/deliver-from-fork.js';
import type { Refusal } from './application/options.js';
import type { DeliverConfig } from './domain/config.js';
import type { Reason } from './domain/ports.js';
import { httpsAddress } from './domain/requirements.js';
import type { GateRequirement, Target } from './domain/target.js';
import { parseDeliverConfig } from './infrastructure/deliver-schema.js';
import { FileAdmissions } from './infrastructure/file-admissions.js';
import { FileLog } from './infrastructure/file-log.js';
import { GhForge } from './infrastructure/gh-forge.js';
import { GitAssembly } from './infrastructure/git-assembly.js';
import { GitHead } from './infrastructure/git-head.js';
import { closedGit, forgeToken, GitRepository } from './infrastructure/git-repository.js';
import {
  BuildDeliveryRefusal,
  buildAttempt,
  requireBuildTarget,
  HostedRepository,
  type RestoredBuild,
} from './infrastructure/hosted-delivery.js';
import { hostTarget } from './infrastructure/host-target.js';
import type { HostEnvironment } from './infrastructure/host-process.js';
import { launcherTarget, type Launcher } from './infrastructure/launcher-target.js';
import { ProcessGate } from './infrastructure/process-gate.js';
import { committedOrigin } from './infrastructure/step-origin.js';
import { parseStepRecord } from './infrastructure/step-record.js';
import { StreamProgress } from './infrastructure/stream-progress.js';
import { isTerminal, TerminalOperator, type Terminal } from './infrastructure/terminal-operator.js';
import { operatorText } from './infrastructure/text-file.js';
import { TimerClock } from './infrastructure/timer-clock.js';
import { WorktreeReplay, type Interruptions } from './infrastructure/worktree-replay.js';

function usage(): string {
  return 'usage: deliver <name> [--until ci | --draft] [--text <file>]';
}

/** What the command needs from its process; every one of them is injected. */
export interface DeliverDependencies {
  /** The arguments after the script. */
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Where the operator types the word that publishes from a fork. */
  readonly stdin: Terminal['stdin'];
  readonly stdout: { write(text: string): unknown };
  readonly stderr: Terminal['stderr'];
  /** The interruptions that end a check replayed on a published commit. */
  readonly signals: Interruptions;
  /** Plays, in a worktree, a check of the target on a published commit: under the sandbox of the steps. */
  readonly player: (worktree: string) => PlayTargetCheck;
  /** The program that runs git. */
  readonly git: string;
  /** The program that runs the GitHub client, and what goes before `api` in its argv. */
  readonly gh: { readonly program: string; readonly prefix: readonly string[] };
  readonly setTimer: (handler: () => void, milliseconds: number) => unknown;
  /** The descriptive file `deliver.json`: how the command works on this host. */
  readonly config: string;
  /**
   * The checkout this command runs from, and the path, in it, of the description of the one target it delivers: the
   * repository of that checkout (journal §152). It is the checkout that holds this file: started as
   * `"$LAUNCHER/aos" -- npm --prefix "$LAUNCHER" run deliver`, the launcher apart from the worktree to deliver; typed
   * in that worktree, the worktree itself, whose commit then gives both this code and the description. Nothing here
   * can tell the two apart for the second: the boundary is which checkout starts the command.
   */
  readonly launcher: Launcher;
  /** Optional override for the host step-admission authority directory (defaults to `stepAdmissionAuthority()`). */
  readonly authorityRoot?: string;
}

export interface Arguments {
  name: string;
  until: 'end' | 'ci';
  draft?: true;
  /** The file of the text for the maintainer: given for a target that names a fork, and only then. */
  text?: string;
}

/** One name, optional `--until ci` or `--draft` once, and `--text <file>`. A draft is an entire delivery. */
export function parseArguments(argv: readonly string[]): Arguments | undefined {
  const rest = [...argv];
  const at = rest.indexOf('--until');
  let until: Arguments['until'] = 'end';
  if (at !== -1) {
    if (rest[at + 1] !== 'ci') return undefined;
    rest.splice(at, 2);
    until = 'ci';
  }
  const draftAt = rest.indexOf('--draft');
  if (draftAt !== -1) {
    if (until === 'ci') return undefined;
    rest.splice(draftAt, 1);
  }
  const textAt = rest.indexOf('--text');
  const text = textAt === -1 ? undefined : rest.splice(textAt, 2)[1];
  if (textAt !== -1 && text === undefined) return undefined;
  const [name, ...others] = rest;
  if (name === undefined || others.length > 0 || name.startsWith('-')) return undefined;
  return { name, until, ...(draftAt === -1 ? {} : { draft: true }), ...(text === undefined ? {} : { text }) };
}

/**
 * The variable by which the shell entry `./aos` hands over the XDG_CONFIG_HOME of its caller, `set:<value>` or `unset`,
 * before it gives its command the one of the run it admitted (docs/design/orchestration-fable-5-2.md §14, « Un seul
 * lieu d'écriture »): the identity of git and of the client of the forge is configured in the caller's.
 */
export const HANDED_XDG_CONFIG_HOME = 'ARCHITECT_OS_HOST_XDG_CONFIG_HOME';

/**
 * The environment from which git and the client of the forge take the names of the list: the one of the process when
 * nothing is handed over (a delivery started without `./aos`); else the same, with the XDG_CONFIG_HOME the caller of
 * `./aos` had, set, empty or absent as it was. None when what is handed over has neither form. The nested Gate separately receives its admitted paths and no forge identity.
 */
export function hostEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string | undefined>> | undefined {
  const handed = env[HANDED_XDG_CONFIG_HOME];
  if (handed === undefined) return env;
  const given: Record<string, string | undefined> = { ...env };
  delete given['XDG_CONFIG_HOME'];
  if (handed === 'unset') return given;
  if (!handed.startsWith('set:')) return undefined;
  return { ...given, XDG_CONFIG_HOME: handed.slice('set:'.length) };
}

function loadConfig(path: string): { ok: true; config: DeliverConfig } | { ok: false; reason: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(String(readFileSync(path)));
  } catch {
    return { ok: false, reason: 'the descriptive file cannot be read' };
  }
  return parseDeliverConfig(raw);
}

function isLauncherTargetPath(launcher: Launcher, targetPath: string): boolean {
  try {
    return join(realpathSync(launcher.root), launcher.target) === targetPath;
  } catch {
    // Missing launcher root cannot match any target path.
  }
  return false;
}

/** Internal composition for the protected job after restoreHostedBuild. No CLI switch chooses this authority. */
export async function runHostedDelivery(deps: DeliverDependencies, restored: RestoredBuild): Promise<number> {
  const { env, launcher, gh } = deps;
  const refuse = (code: string) => {
    deps.stderr.write(code + '\n');
    return 1;
  };
  try {
    const loaded = loadConfig(deps.config);
    if (!loaded.ok || !hasAdmittedRun(env)) return refuse('BUILD_DELIVERY_CONTEXT_INVALID');
    const build = buildAttempt(env, restored);
    const { worktree, approved_sha256 } = restored.admission;
    const host = { names: ['PATH'], env };
    const described = launcherTarget(launcher, worktree, deps.git, host);
    if (!described.ok) return refuse('BUILD_DELIVERY_TARGET_INVALID');
    const { target, sha256 } = described;
    requireBuildTarget(target, env['GITHUB_REPOSITORY']);
    const admissions = new FileAdmissions(worktree, launcher.root, deps.authorityRoot);

    const client = (name: string) =>
      new GhForge(target.repository, gh.program, gh.prefix, launcher.root, { names: ['PATH', name], env });
    const app = client('GH_TOKEN');
    const actions = client('GITHUB_TOKEN');
    const repository = new HostedRepository(actions, build, worktree, target.remote, deps.git, host, {
      token: env['GH_TOKEN'] as string,
      address: httpsAddress(target.repository),
    });
    const result = await deliver({ ...build.delivery, targetSha256: sha256 }, target, loaded.config, {
      decide: provedIn('planning_route'),
      repository,
      forge: {
        canonicalName: app.canonicalName.bind(app),
        identity: app.identity.bind(app),
        openPullRequest: app.openPullRequest.bind(app),
        run: actions.run.bind(actions),
        // The token of the App ends after an hour, the one of the job with the job: the wait asks with the second.
        tipOf: actions.tipOf.bind(actions),
        // This job can only read Actions. A person starts the trial again when it had no machine (journal 494).
        rerunFailed: () => undefined,
      },
      gate: { destination: build.destination },
      clock: new TimerClock(deps.setTimer),
      log: new FileLog(loaded.config.log, env['ARCHITECT_OS_RUNTIME_ROOT']),
      progress: new StreamProgress(deps.stderr),
      admissions: {
        receipt(name, digest) {
          if (digest !== approved_sha256) return undefined;
          const receipt = admissions.receipt(name, digest);
          if (
            receipt?.worktree.commit !== restored.result.parent ||
            receipt.target.sha256 !== sha256 ||
            !isLauncherTargetPath(launcher, receipt.target.path)
          )
            return undefined;
          return receipt;
        },
      },
      parseRecord: parseStepRecord,
      // Restored and verified by the protected Build job, which bound the accepted pass to the commit it started from.
      origin: () => build.delivery.hosted.start,
    });
    deps.stdout.write(JSON.stringify(result) + '\n');
    return result.outcome === 'stopped' ? 1 : 0;
  } catch (error) {
    return refuse(error instanceof BuildDeliveryRefusal ? error.code : 'BUILD_DELIVERY_REFUSED');
  }
}

/** Runs the command and gives its exit code: 0 delivered or ready, 1 stopped, 2 refused before any act, 3 a port threw. */
export async function runDeliver(deps: DeliverDependencies): Promise<number> {
  const refuse = (reason: string): number => {
    deps.stderr.write(`architect-os deliver: ${reason}\n`);
    return 2;
  };
  if (deps.argv[0] === '--intent') return runIntent(deps, refuse);
  if (deps.argv[0] === '--access') return runAccess(deps, refuse);
  const options = parseArguments(deps.argv);
  if (options === undefined) return refuse(usage());
  const loaded = loadConfig(deps.config);
  if (!loaded.ok) return refuse(loaded.reason);
  const { config } = loaded;

  const env = hostEnvironment(deps.env);
  if (env === undefined) return refuse(`${HANDED_XDG_CONFIG_HOME} is neither "unset" nor "set:<value>"`);
  const worktree = deps.env['INIT_CWD'] ?? deps.cwd;
  const host = { names: config.environment, env };
  try {
    const progress = new StreamProgress(deps.stderr);
    const admissions = new FileAdmissions(worktree, deps.launcher.root, deps.authorityRoot);
    const stopEarly = (reason: Reason): number => {
      progress.phase('préalables');
      const result: Refusal = { outcome: 'stopped', phase: 'préalables', reason };
      deps.stdout.write(`${JSON.stringify(result)}\n`);
      deps.stderr.write(`stopped at préalables: ${reason}\n`);
      return 1;
    };
    const headCheck = closedGit(deps.git, worktree, host, ['rev-parse', '--verify', 'HEAD^{commit}']);
    if (headCheck.status !== 0) {
      return refuse(
        'the worktree is not a checkout of the repository of this launcher: no target description names it',
      );
    }
    const probe = new GitRepository(worktree, undefined, deps.git, host);
    if (probe.holdsNestedRepository()) return stopEarly("dépôt imbriqué dans l'arbre");
    if (!probe.isClean()) return stopEarly('arbre non propre');
    const hash = headCheck.out.toString().trim();
    const bytes = probe.committedFile(hash, `steps/${options.name}/record.json`);
    if (bytes === undefined) return stopEarly("enregistrement d'étape absent");
    const record = parseStepRecord(bytes);
    if (record === undefined) return stopEarly("enregistrement d'étape refusé");
    if (record.admission_sha256 === undefined) {
      return stopEarly("l'enregistrement ne nomme pas de reçu d'admission");
    }
    const receipt = admissions.receipt(options.name, record.admission_sha256);
    if (receipt === undefined) {
      return stopEarly("reçu d'admission absent ou refusé");
    }
    // Read inside the `try`: a git that cannot be run says so like a port that throws.
    const described = isLauncherTargetPath(deps.launcher, receipt.target.path)
      ? launcherTarget(deps.launcher, worktree, deps.git, host)
      : hostTarget(receipt.target.path);
    if (!described.ok) return refuse(described.reason);
    const { target, sha256 } = described;
    const proof = { admissions, parseRecord: parseStepRecord, origin: committedOrigin(probe) };
    const shared = {
      ...proof,
      clock: new TimerClock(deps.setTimer),
      log: new FileLog(config.log, deps.env['ARCHITECT_OS_RUNTIME_ROOT']),
      progress,
    };
    if (isForkTarget(target)) {
      const text = textForMaintainer(options, worktree, deps);
      if ('refused' in text) return refuse(text.refused);
      const result = await deliverFromFork({ ...options, targetSha256: sha256, text }, target, config, {
        ...shared,
        ...forkSides(deps, target, worktree, host),
        assembly: new GitAssembly(worktree, deps.git),
        replay: new WorktreeReplay(worktree, deps.git, deps.player(worktree), deps.stderr, deps.signals),
        operator: new TerminalOperator(deps),
      });
      return reported(result, deps);
    }
    if (options.text !== undefined) {
      return refuse('--text is for a target that names a publication: this delivery writes its own body');
    }
    // A target that requires an application is delivered with the token the host gives the client of the forge, by
    // git too (docs/design/journal/213.md): without one, nothing can act under that identity.
    const { identity } = target.requires;
    const token = identity === 'operator' ? undefined : forgeToken(host);
    if (identity !== 'operator' && token === undefined) {
      return refuse(
        `the target requires the GitHub App ${identity.app} and the host gives no GH_TOKEN nor GITHUB_TOKEN`,
      );
    }
    const credential = token === undefined ? undefined : { token, address: httpsAddress(target.repository) };
    // Built inside the `try`: an adapter that refuses what it is given says so like a port that throws.
    const ports = {
      ...shared,
      decide: provedIn('planning_route'),
      repository: new GitRepository(worktree, target.remote, deps.git, host, credential),
      forge: new GhForge(target.repository, deps.gh.program, deps.gh.prefix, worktree, host),
      gate: ({ command }: GateRequirement) => new ProcessGate(worktree, command, config.gateLog, deps.env),
    };
    return reported(await deliver({ ...options, targetSha256: sha256 }, target, config, ports), deps);
  } catch (error) {
    deps.stderr.write(`architect-os deliver: ${(error as Error).message}\n`);
    return 3;
  }
}

/**
 * Says how the run ended: the line the log keeps of a run that got past the preconditions, without the report of the
 * step, which the log alone holds; or the refusal of one that did not.
 */
function reported(result: Delivery, deps: DeliverDependencies): number {
  const line = JSON.stringify(result, (key, value: unknown) => (key === 'report' ? undefined : value));
  deps.stdout.write(`${line}\n`);
  if (result.outcome !== 'stopped') return 0;
  deps.stderr.write(`stopped at ${result.phase}: ${result.reason}\n`);
  return 1;
}

function isForkTarget(target: Target): target is ForkTarget {
  return target.publication !== undefined;
}

/** The two sides of a delivery from a fork: the destination, read, and the head, the one place it pushes to. */
function forkSides(deps: DeliverDependencies, target: ForkTarget, worktree: string, host: HostEnvironment) {
  const { program, prefix } = deps.gh;
  const { publication } = target;
  // The token the client of the forge takes from the host serves git too, for the address of the fork and no other.
  const token = forgeToken(host);
  const credential =
    token === undefined ? undefined : { token, address: httpsAddress(publication.repository) };
  return {
    repository: new GitRepository(worktree, target.remote, deps.git, host),
    head: new GitHead(worktree, publication.remote, deps.git, host, credential),
    forge: new GhForge(target.repository, program, prefix, worktree, host, publication.repository),
  };
}

/** The text of the operator, who is there to confirm it; or the refusal, before anything is read or played. */
function textForMaintainer({ text, until }: Arguments, worktree: string, deps: DeliverDependencies) {
  if (text === undefined) {
    return {
      refused:
        'this target publishes from a fork: give --text <file>, the title and the body the operator wrote for the maintainer',
    };
  }
  if (until === 'end' && !isTerminal(deps)) {
    return { refused: 'a publication from a fork is confirmed at a terminal' };
  }
  const read = operatorText(text, worktree);
  return 'refused' in read ? { refused: `the text for the maintainer is refused: ${read.refused}` } : read;
}

/** What the operator does when a fork cannot be reached from inside `./aos`. */
function accessAdvice(): string {
  return [
    './aos gives its command a private HOME, where git and gh find neither the configuration of the account nor its keychain.',
    'Give both of them one token that can push to the fork, by the environment alone, never typed nor kept in a file:',
    '  GH_TOKEN="$(gh auth token)" ./aos ...',
    'The remote of the fork is then its https address. Over ssh, git takes its key from the agent, and gh still needs the token.',
  ].join('\n');
}

/**
 * `deliver --access <name> <target>`, in the worktree, before the first model call: whether the delivery of that step will
 * reach the fork, asked through the very adapters and the environment it will push and ask with. Nothing is written.
 */
function runAccess(deps: DeliverDependencies, refuse: (reason: string) => number): number {
  const [, name, path, ...other] = deps.argv;
  if (!name || !isStepName(name) || !path || !isAbsolute(path) || other.length !== 0)
    return refuse('usage: deliver --access <name> <target>');
  const loaded = loadConfig(deps.config);
  if (!loaded.ok) return refuse(loaded.reason);
  const env = hostEnvironment(deps.env);
  if (env === undefined) return refuse(`${HANDED_XDG_CONFIG_HOME} is neither "unset" nor "set:<value>"`);
  const described = hostTarget(path);
  if (!described.ok) return refuse(described.reason);
  const { target } = described;
  if (!isForkTarget(target)) return refuse('the target names no publication');
  const worktree = deps.env['INIT_CWD'] ?? deps.cwd;
  try {
    const sides = forkSides(deps, target, worktree, { names: loaded.config.environment, env });
    const reason = accessRefusal(name, sides.repository.head(), target, sides);
    if (reason === undefined) return 0;
    deps.stderr.write(`stopped at préalables: ${reason}\n${accessAdvice()}\n`);
    return 1;
  } catch (error) {
    deps.stderr.write(`architect-os deliver: ${(error as Error).message}\n`);
    return 3;
  }
}

/** Initial publication from the trusted launcher. No Step receipt exists before the originator's merge. */
function runIntent(deps: DeliverDependencies, refuse: (reason: string) => number): number {
  const [, name, file, ...other] = deps.argv;
  if (!name || !isStepName(name) || !file || !isAbsolute(file) || other.length !== 0)
    return refuse('usage: deliver --intent <name> <file>');
  let text: string;
  try {
    text = readIntentFile(file);
    parseIntent(loadIntentForm(), text);
  } catch (error) {
    return refuse(
      error instanceof IntentRefusal || error instanceof IntentFileRefusal
        ? error.message
        : 'INTENT_FILE_REFUSED',
    );
  }
  const loaded = loadConfig(deps.config);
  if (!loaded.ok) return refuse(loaded.reason);
  const env = hostEnvironment(deps.env);
  if (!env) return refuse('INTENT_ENVIRONMENT_INVALID');
  const host = { names: loaded.config.environment, env };
  try {
    const target = launcherTarget(deps.launcher, deps.launcher.root, deps.git, host);
    if (!target.ok) return refuse(target.reason);
    const forge = new GhForge(
      target.target.repository,
      deps.gh.program,
      deps.gh.prefix,
      deps.launcher.root,
      host,
    );
    const result = proposeIntent(forge, target.target, name, text);
    if (typeof result === 'string') return refuse(result);
    deps.stdout.write(JSON.stringify(result) + '\n');
    return 0;
  } catch {
    deps.stderr.write('architect-os deliver: INTENT_PUBLICATION_FAILED\n');
    return 3;
  }
}

/** The process, as far as the command reads it. */
export interface DeliverProcess {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly execPath: string;
  readonly stdin: Terminal['stdin'];
  readonly stdout: { write(text: string): unknown };
  readonly stderr: Terminal['stderr'];
  readonly on: Interruptions['on'];
  readonly off: Interruptions['off'];
  cwd(): string;
}

/**
 * The real dependencies: the streams of the process, git and gh, the timer, the file of this package, and the checkout
 * that holds this file with the target description it commits.
 */
export function deliverDependencies(proc: DeliverProcess): DeliverDependencies {
  return {
    argv: proc.argv.slice(2),
    cwd: proc.cwd(),
    env: proc.env,
    stdin: proc.stdin,
    stdout: proc.stdout,
    stderr: proc.stderr,
    signals: proc,
    player: (worktree) => targetCheckPlayer(proc, worktree),
    git: 'git',
    gh: { program: 'gh', prefix: [] },
    setTimer: setTimeout,
    config: fileURLToPath(new URL('../deliver.json', import.meta.url)),
    launcher: {
      root: fileURLToPath(new URL('../../../', import.meta.url)),
      target: 'tools/deliver/targets/architect-os.json',
    },
  };
}
