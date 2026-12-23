import { stepAdmissionAuthority } from './step-admission.js';
import { accountHome } from './account-home.js';
// L'outil de code isolé de la brique 1a.0 : Claude Code sous srt dans le worktree courant. `code.ts` lui passe le
// processus ; tout ce que l'outil fait est ici, testé. Aucun secret ne franchit la frontière : le proxy
// d'authentification, hors sandbox, détient l'identifiant ; la sandbox reçoit un jeton de session aléatoire, révoqué
// à la fin.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pipeline, type Readable, type Transform, type Writable } from 'node:stream';
import { isatty } from 'node:tty';
import {
  startAuthProxy,
  type AuthProxy,
  type AuthProxyOptions,
  type CredentialSource,
  type RelayOptions,
} from './auth-proxy.js';
import { apiKeyCommandFile, hostCredential } from './host-credential.js';
import { SandboxError, type SandboxExit, type SandboxRequest, type SandboxRunner } from './port.js';
import { SrtSandboxRunner, standardStreamsAreTerminals, type SrtRunnerOptions } from './srt-runner.js';
import { guardedStream, outputGuard } from './output-guard.js';
import { admittedOutputBound } from './runtime-context.js';
import { authProxyOptions, loadTool, type Tool } from './tool.js';
import { timer } from './timer.js';
import { refusalsSentence } from './upstream-reason.js';

/**
 * `packages/sandbox`, the directory of this package's `package.json`, wherever the module is loaded from: its source
 * under `src/`, or its build under `dist/src/`, which the specifier `@architect-os/sandbox` resolves to. A path counted
 * up from the module named `packages/sandbox/dist` from the build, where no launcher checkout is (journal §286).
 */
export const PKG = dirname(findPackageJSON(import.meta.url)!);
const ROOT = resolve(PKG, '..', '..');

/** Ce que l'outil demande au lanceur : le port, plus le lancement dans le terminal de l'hôte. */
export interface CodeToolRunner extends SandboxRunner {
  runInTerminal(request: SandboxRequest): Promise<SandboxExit>;
}

export interface CodeToolDependencies {
  readonly tool: Tool;
  readonly runtimeRoot: string | undefined;
  /** Le fichier de prompt système, absolu, dans le checkout du lanceur. Lève `ISOLATION_UNAVAILABLE` s'il manque. */
  readonly systemPrompt: () => string;
  readonly credential: CredentialSource;
  /** Schéma d'authentification vers l'amont : `'bearer'` (défaut, OAuth) ou `'x-api-key'` (clé d'API). */
  readonly scheme?: RelayOptions['scheme'];
  readonly startProxy: (options: AuthProxyOptions) => Promise<AuthProxy>;
  /** Le lanceur, pour les variables du proxy (port, jeton de session). */
  readonly runner: (variables: Readonly<Record<string, string>>) => CodeToolRunner;
  readonly sessionToken: () => string;
  /** Le worktree visé. */
  readonly cwd: string;
  /** Les arguments de claude donnés par l'appelant. */
  readonly argv: readonly string[];
  /** 0, 1 et 2 sont des terminaux : la session prend le terminal. */
  readonly terminal: boolean;
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: Writable;
  /** Durée maximale de la session lancée sur les flux (pas dans le terminal), en millisecondes ; sans elle, aucune. */
  readonly limitMs?: number;
  /** Programme `fire` dans `ms` millisecondes ; rend l'annulation. Par défaut `setTimeout`. */
  readonly schedule?: (fire: () => void, ms: number) => () => void;
  /**
   * La borne de chaque sortie de la session, stdout et stderr chacune, en octets une fois le jeton masqué : celle que
   * porte le reçu du run admis (`runtime-context.ts`, `admittedOutputBound`). Lue au lancement d'une session sur les flux.
   */
  readonly outputBound: () => number;
  /** Programme la fermeture des sorties `DRAIN_MS` après la fin du processus ; rend l'annulation. Par défaut `setTimeout`. */
  readonly drain?: (fire: () => void, ms: number) => () => void;
}

/** Le minuteur réel de la limite (`timer.ts`). */
export { timer };

/**
 * Une session de l'outil : identifiant lisible, proxy, sandbox, puis jeton révoqué et proxy fermé ; son code de sortie.
 * Les réponses que le proxy a vues refusées pendant la session sont nommées sur sa sortie d'erreur, la dernière avec sa
 * raison (statut, type, message cité, `request-id`) : l'opérateur lit pourquoi le compte refuse sans ouvrir un journal.
 */
export async function runCodeTool(deps: CodeToolDependencies): Promise<number> {
  // Avant l'identifiant et le proxy : une session sans son prompt ne démarre pas.
  const prompt = deps.systemPrompt();
  // La raison est celle que la source nomme (`commandCredential` ou `apiKeyCommandCredential` : jamais de valeur
  // secrète, au plus le chemin du fichier de l'opérateur).
  const hint =
    deps.scheme === 'x-api-key'
      ? "écrire la commande de la clé d'API dans ~/.config/architect-os/api-key-command.json (0600) sur l'hôte"
      : "se connecter avec claude (`claude auth login`) sur l'hôte, hors d'une sandbox qui cache le trousseau ou ~/.claude";
  await deps.credential().catch((error: Error) => {
    throw new SandboxError(
      'ISOLATION_UNAVAILABLE',
      `identifiant de l'hôte illisible (${error.message}) : ${hint}`,
    );
  });
  const sessionToken = deps.sessionToken();
  const proxy = await deps.startProxy(
    authProxyOptions(deps.tool, sessionToken, deps.credential, deps.runtimeRoot, deps.scheme),
  );
  try {
    const runner = deps.runner({ authProxyPort: String(proxy.port), sessionToken });
    const request: SandboxRequest = {
      profile: deps.tool.profile,
      cwd: deps.cwd,
      command: [...deps.tool.command, '--append-system-prompt-file', prompt, ...deps.argv],
    };
    const exit = deps.terminal
      ? await runner.runInTerminal(request)
      : await piped(runner, request, deps, sessionToken);
    return exit.code ?? 1;
  } finally {
    proxy.revoke();
    try {
      await proxy.close();
    } finally {
      // Why the answers were refused, said where the operator reads, whatever the session did with them and even when
      // the proxy fails to close (journal 284).
      const refused = refusalsSentence(proxy.refusals(), 'of this session');
      if (refused !== undefined) deps.stderr.write(`architect-os auth proxy: ${refused}\n`);
    }
  }
}

/** Le temps laissé aux deux sorties pour finir après la fin du processus, en millisecondes. */
export const DRAIN_MS = 5000;

/**
 * La sandbox sur les flux du processus ; stdin est libéré à la fin. Ses deux sorties passent chacune par un garde
 * (`output-guard.ts`) avant l'hôte : le jeton de la session y est masqué, même coupé entre deux morceaux, et chacune
 * est bornée à la borne du run admis (`outputBound`). Un canal qui dépasse arrête la sandbox, et la session rend
 * `OUTPUT_TOO_LARGE` au lieu de son code : une sortie coupée ne donne jamais un résultat.
 */
async function piped(
  runner: SandboxRunner,
  request: SandboxRequest,
  deps: CodeToolDependencies,
  sessionToken: string,
) {
  const bound = deps.outputBound();
  const sandbox = await runner.start(request);
  const cancel =
    deps.limitMs === undefined
      ? undefined
      : (deps.schedule ?? timer)(() => void sandbox.stop(), deps.limitMs);
  let overflowed = false;
  const guarded = (): Transform =>
    guardedStream(outputGuard([sessionToken], bound), () => {
      overflowed = true;
      void sandbox.stop();
    });
  /**
   * Une sortie, par son garde, vers le flux de l'hôte, qui n'est ici ni fermé ni détruit : il est à l'hôte, qui y écrit
   * encore après la session (`pipe`, pas `pipeline`, qui détruit tous les flux sur une erreur). Entre la sortie et son
   * garde, `pipeline` : une sortie en erreur ou fermée avant sa fin (la vidange plus bas) détruit le garde, qui ne donne
   * plus rien, pas même ce qu'il gardait. Résolu quand le garde est fermé : après qu'il a tout donné, ou détruit.
   */
  const channel = (source: Readable, host: Writable): Promise<void> => {
    const guard = guarded();
    guard.pipe(host, { end: false });
    return new Promise((done) => {
      guard.once('close', done);
      pipeline(source, guard, () => undefined);
    });
  };
  deps.stdin.pipe(sandbox.stdin);
  const channels = [channel(sandbox.stdout, deps.stdout), channel(sandbox.stderr, deps.stderr)];
  const exit = await sandbox.exited;
  // Les deux canaux sont vidés jusqu'à leur fin, ce que le garde garde encore compris, avant que l'issue soit rendue ;
  // un descendant sorti du groupe qui les tiendrait ouverts ne retient pas l'hôte au-delà de `DRAIN_MS` : ils sont
  // alors fermés, et ce que le garde gardait n'est pas donné.
  const drained = (deps.drain ?? timer)(() => {
    sandbox.stdout.destroy();
    sandbox.stderr.destroy();
  }, DRAIN_MS);
  await Promise.allSettled(channels);
  drained();
  cancel?.();
  deps.stdin.unpipe(sandbox.stdin);
  deps.stdin.destroy();
  if (overflowed)
    throw new SandboxError('OUTPUT_TOO_LARGE', `sortie de la session au-delà de ${bound} octets`);
  return exit;
}

/** Ce que l'outil lit du processus ; `process` en est un. */
export interface CodeProcess {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
  readonly execPath: string;
  cwd(): string;
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/** Les options de l'adaptateur srt : profils, srt épinglé et canari du paquet ; code du lanceur de confiance. */
export function srtOptions(
  proc: CodeProcess,
  variables: Readonly<Record<string, string>>,
  launcherRoot = PKG,
): SrtRunnerOptions {
  return {
    ...(launcherRoot === PKG ? {} : { frozenLauncher: launcherRoot }),
    profilesDir: join(launcherRoot, 'profiles'),
    srtCli: createRequire(import.meta.url).resolve('@anthropic-ai/sandbox-runtime/dist/cli.js'),
    node: proc.execPath,
    canaryProbe: join(PKG, 'src', 'canary-probe.mjs'),
    tmpRoot: tmpdir(),
    runtimeRoot: proc.env.ARCHITECT_OS_RUNTIME_ROOT!,
    runDir: proc.env.ARCHITECT_OS_RUN_DIR!,
    home: accountHome(),
    hostEnv: proc.env,
    trusted: [
      ...new Set([PKG, launcherRoot, join(ROOT, 'package.json')]),
      ...(launcherRoot === PKG ? [] : [stepAdmissionAuthority()]),
    ],
    variables,
  };
}

/**
 * Les dépendances réelles : `code.json`, l'identifiant de l'hôte (`host-credential.ts` : la connexion, ou la commande
 * de la clé d'API du fichier de l'opérateur `apiKeyCommand`), le proxy d'`auth-proxy.ts`, l'adaptateur srt.
 * `launcherCredential` est l'abonnement d'un job hébergé (`subscription-credential.ts`) : seul son lanceur de confiance le
 * donne, et aucun mode de l'hôte n'est alors lu.
 * Le worktree visé est INIT_CWD, fixé par npm, sinon le répertoire courant ; son prompt système vient du lanceur.
 */
export function processDependencies(
  proc: CodeProcess,
  isTerminalFd: (fd: number) => boolean = isatty,
  toolFile = 'code.json',
  launcherRoot = PKG,
  apiKeyCommand: () => string = apiKeyCommandFile,
  launcherCredential?: CredentialSource,
): CodeToolDependencies {
  const tool = loadTool(join(launcherRoot, toolFile));
  const cwd = proc.env['INIT_CWD'] ?? proc.cwd();
  const { scheme, source } = launcherCredential
    ? { scheme: 'bearer' as const, source: launcherCredential }
    : hostCredential(proc.env, tool.authProxy.credentialCommand, apiKeyCommand);
  return {
    tool,
    runtimeRoot: proc.env['ARCHITECT_OS_RUNTIME_ROOT'],
    systemPrompt: () => {
      const file = join(launcherRoot, tool.launcherPromptFile);
      if (!existsSync(file)) {
        throw new SandboxError('ISOLATION_UNAVAILABLE', `prompt du lanceur introuvable : ${file}`);
      }
      return file;
    },
    credential: source,
    scheme,
    startProxy: startAuthProxy,
    runner: (variables) => new SrtSandboxRunner(srtOptions(proc, variables, launcherRoot)),
    sessionToken: () => randomBytes(32).toString('hex'),
    outputBound: () => admittedOutputBound(proc.env),
    cwd,
    argv: proc.argv.slice(2),
    terminal: standardStreamsAreTerminals(isTerminalFd),
    stdin: proc.stdin,
    stdout: proc.stdout,
    stderr: proc.stderr,
  };
}

/** Les dépendances réelles de `npm run review` : celles de `processDependencies`, décrites par `review.json`. */
export function reviewDependencies(
  proc: CodeProcess,
  isTerminalFd: (fd: number) => boolean = isatty,
): CodeToolDependencies {
  return processDependencies(proc, isTerminalFd, 'review.json');
}

/** Écrit l'échec sur stderr, sans pile ; le code de sortie est 2. */
export const failureReporter =
  (stderr: Writable, command = 'code') =>
  (error: unknown): number => {
    stderr.write(
      `architect-os ${command}: ${error instanceof SandboxError ? error.message : String(error)}\n`,
    );
    return 2;
  };
