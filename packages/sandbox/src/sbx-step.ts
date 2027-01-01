import { codexModels } from '@architect-os/contracts';
import { requireClientServes } from './codex-client.js';
import { codexModelSchema } from './step-file.js';
import { realpathSync, writeFileSync } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { readApprovalLine } from './decision-line.js';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  SbxBuilder,
  SbxReviewer,
  type SbxReviewOutcome,
  type SbxReviewRequest,
  type SbxSettings,
} from './sbx-builder.js';
import { requireSbxHost, sbxPolicySchema } from './sbx-vm.js';
import { dockerPolicySchema, validMountPath } from './docker-contract.js';
import { requireDockerHost, type DockerAssets } from './docker-runtime.js';
import type { nativeBackendSchema } from './step-admission.js';
import { machineIndependentGitEnvironment } from './git-closed.js';
import { hostGit } from './tree-fingerprint.js';
import { sha256 } from './step-record.js';
import {
  approvalRequired,
  lastDecision,
  publishDecision,
  replayDecision,
  whileLedgerHolds,
} from './replay-ledger.js';
import { privateStateDirectory, StateJournal } from './state-journal.js';
import {
  accountHost,
  installedAccountHost,
  optionalSetting,
  readSetting,
  settingJson,
} from './host-settings.js';
import type { HostAccount } from './sbx-account.js';
import { storedAccount } from './sbx-keychain.js';
import { readPrivateText } from './private-text.js';
import type { Builder, BuildRequest } from './builder.js';

const hostProxy = '127.0.0.1:${authProxyPort}';
const registry = 'registry.npmjs.org';
const builderNetwork = z.object({
  srt: z.object({
    network: z.strictObject({
      allowedDomains: z.array(z.enum([hostProxy, registry])).refine((domains) => domains.includes(hostProxy)),
      deniedDomains: z.tuple([]),
    }),
  }),
});
const budgetSchema = z.strictObject({
  bytes: z.int().positive(),
  requests: z.int().positive(),
  tokens: z.int().positive(),
});
function policyDigest(host: HostAccount, budget: z.infer<typeof budgetSchema>) {
  return createHash('sha256')
    .update(JSON.stringify([host.hostId, host.previous, budget]))
    .digest('hex');
}
function requirePolicy(
  runtime: string,
  host: HostAccount,
  budget: z.infer<typeof budgetSchema>,
  expected?: string,
) {
  if (expected !== undefined && expected !== currentPolicy(runtime, policyDigest(host, budget)))
    throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
}

/** Each engine has its own chain of decisions: one made for an engine authorizes nothing on the other. */
const ledger = (runtime: string, engine = selectedNativeBackend(runtime)) =>
  privateStateDirectory(runtime, ['sbx', engine + '-qualifications']);
function installedPolicy(runtime: string) {
  const dir = privateStateDirectory(runtime, ['sbx']);
  const budget = budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json'))));
  return policyDigest(installedAccountHost(dir), budget);
}

function activeDecision(runtime: string, policy: string) {
  const decision = lastDecision(ledger(runtime));
  if (!decision) return undefined;
  if (decision.value.host_policy_sha256 !== policy) throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
  return decision;
}

// Host readiness may be checked before approval. Replay and admission require replayApproval.
function currentPolicy(runtime: string, policy: string) {
  const active = activeDecision(runtime, policy);
  return active ? active.digest : policy;
}
export function nativeHostPolicy(runtime: string) {
  return currentPolicy(runtime, installedPolicy(runtime));
}

/** What refuses a private setting: a name of ours, a read that failed, another form, or bytes that are not text. Any
 * other error is a defect of this program and must be seen as one. */
const settingRefused = (error: unknown) =>
  error instanceof z.ZodError ||
  (error as Error).constructor === Error ||
  (error as NodeJS.ErrnoException).code === 'ERR_ENCODING_INVALID_ENCODED_DATA';

/** The engine and the policy of this host if every proof was made under them. A setting that does not read any more is
 * the same absence as a proof made elsewhere: its content and its path stay on this host. */
export function provenNativeHost(
  runtime: string,
  proofs: readonly { native_backend?: string | undefined; host_policy_sha256?: string | undefined }[],
) {
  try {
    const backend = selectedNativeBackend(runtime);
    if (proofs.some((proof) => proof.native_backend !== backend)) return undefined;
    const policy = nativeHostPolicy(runtime);
    return proofs.every((proof) => proof.host_policy_sha256 === policy) ? { backend, policy } : undefined;
  } catch (error) {
    if (settingRefused(error)) return undefined;
    throw error;
  }
}

export function replayApproval(runtime: string) {
  const current = activeDecision(runtime, installedPolicy(runtime));
  if (!current) throw Error(approvalRequired);
  const { launcher_commit, build, review } = current.value;
  return { launcher_commit, host_policy_sha256: current.digest, build, review };
}

export async function approveReplayPair(
  runtime: string,
  root: string,
  build: string,
  review: string,
  terminal: {
    stdin: Readable & { isTTY?: boolean };
    stdout: Writable & { isTTY?: boolean };
  },
) {
  if (!terminal.stdin.isTTY || !terminal.stdout.isTTY) throw Error(approvalRequired);
  const engine = selectedNativeBackend(runtime);
  const chain = ledger(runtime, engine);
  function proposal() {
    if (selectedNativeBackend(runtime) !== engine) throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
    return replayDecision().parse({
      previous: lastDecision(chain)?.digest ?? null,
      launcher_commit: replayCommit(engine, root, runtime),
      host_policy_sha256: installedPolicy(runtime),
      build,
      review,
    });
  }
  const text = JSON.stringify(proposal());
  const digest = sha256(text);
  terminal.stdout.write(
    text +
      '\nConfirm included usage only. Type this digest to authorize a new replay series on ' +
      engine +
      ': ' +
      digest +
      '\n',
  );
  if ((await readApprovalLine(terminal.stdin)) !== digest) throw Error(approvalRequired);
  await publishDecision(chain, text, proposal);
}

/** Reads the state of a pair and reserves in it as one operation: no other command of this host acts in between. */
export const whileReplaysHold = <T>(runtime: string, operation: () => T | Promise<T>) =>
  whileLedgerHolds(ledger(runtime), operation);

/** Re-read the installed account's visible models, never the client's bundled catalogue.
 * https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference */
export async function replayModels(
  runtime: string,
  config: SbxReviewRequest['config'],
  expectedPolicy: string,
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'catalogue' | 'close'> = storedAccount,
) {
  const dir = privateStateDirectory(runtime, ['sbx']);
  const host = installedAccountHost(dir);
  requirePolicy(
    runtime,
    host,
    budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json')))),
    expectedPolicy,
  );
  const session = open(host, config.model, dir);
  try {
    return await session.catalogue();
  } finally {
    session.close();
  }
}
export const replayWitnessRefusal = 'NATIVE_SPECIMEN_WITNESS';

/** The context of an observation on an engine of this host. The direct API route has its own cohort instead. */
export function replayHostContext(
  backend: z.infer<typeof nativeBackendSchema>,
  root: string,
  runtime: string,
) {
  if (backend === 'responses') return undefined;
  return {
    launcher_commit: replayCommit(backend, root, runtime),
    host_policy_sha256: nativeHostPolicy(runtime),
  };
}

function replayCommit(engine: 'sbx' | 'docker', root: string, runtime: string) {
  if (engine === 'docker' && !validMountPath(runtime)) throw Error('NATIVE_SPECIMEN_MOUNT_PATH');
  const commit = hostGit(
    'Native qualification',
    root,
    ['rev-parse', 'HEAD'],
    machineIndependentGitEnvironment(),
    undefined,
  );
  return commit.toString().trim();
}

function witnessPath(runtime: string, slot: string) {
  return join(
    privateStateDirectory(runtime, ['sbx', selectedNativeBackend(runtime) + '-observations']),
    sha256(slot),
  );
}

export function retainReplayObservation(runtime: string, slot: string, raw: string) {
  writeFileSync(witnessPath(runtime, slot), sha256(raw), { flag: 'wx', mode: 0o600 });
}

export type ReplayWitness = (
  context: NonNullable<ReturnType<typeof replayHostContext>>,
  slot: string,
  raw: string,
) => boolean;

/** Recheck the same host's policy and the exact bytes kept before publication. */
export function replayWitness(runtime: string): ReplayWitness {
  return (context, slot, raw) => {
    try {
      return (
        context.host_policy_sha256 === nativeHostPolicy(runtime) &&
        readPrivateText(witnessPath(runtime, slot), process.getuid!(), replayWitnessRefusal) === sha256(raw)
      );
    } catch {
      return false;
    }
  };
}

/** The host adapter owns the pinned engine policy and sanitizes all local diagnostics. */
export async function inspectReplayHost(
  engine: 'sbx' | 'docker',
  launcher: Readonly<Record<string, string>>,
  inspect = { sbx: requireSbxHost, docker: requireDockerHost },
) {
  const pin = settingJson(launcher[engine + '/isolation.json']!);
  // An observation needs both models. The client is named on its own, before the engine is asked: no host setting makes
  // an old one serve a model.
  const checkOf = <Policy extends { clientVersion: string }>(
    policy: Policy,
    host: (policy: Policy) => Promise<void>,
  ) => {
    for (const model of codexModels) requireClientServes(model, policy.clientVersion);
    return () => host(policy);
  };
  const check =
    engine === 'docker'
      ? checkOf(dockerPolicySchema.parse(pin), inspect.docker)
      : checkOf(sbxPolicySchema.parse(pin), inspect.sbx);
  try {
    await check();
  } catch {
    throw Error(`NATIVE_SPECIMEN_${engine.toUpperCase()}_UNAVAILABLE`);
  }
}

type Account = (
  host: HostAccount,
  model: import('./step-file.js').CodexModel,
  dir: string,
) => Pick<ReturnType<typeof storedAccount>, 'ready' | 'access' | 'close'>;

/** Trusted host choice; absence preserves the SBX route, malformed values never fall back. */
function backendChoice(dir: string): 'sbx' | 'docker' {
  const raw = optionalSetting(join(dir, 'backend.json'));
  return raw === undefined
    ? 'sbx'
    : z.strictObject({ backend: z.enum(['sbx', 'docker']) }).parse(settingJson(raw)).backend;
}
export function selectedNativeBackend(runtime: string): 'sbx' | 'docker' {
  return backendChoice(privateStateDirectory(runtime, ['sbx']));
}
function nativeBackend(dir: string, snapshot: string, runtime: string): DockerAssets | undefined {
  if (backendChoice(dir) === 'sbx') return undefined;
  const policy = dockerPolicySchema.parse(settingJson(readSetting(join(snapshot, 'docker/isolation.json'))));
  return {
    policy,
    archive: join(runtime, 'cache', 'sbx', policy.archive),
    bootstrap: join(snapshot, 'docker/app-server.py'),
    guest: join(snapshot, 'docker/codex-guest.py'),
    install: join(snapshot, 'docker/install-kit.py'),
    delta: join(snapshot, 'docker/delta.py'),
  };
}

async function runSbxStep<T>(
  request: BuildRequest | SbxReviewRequest,
  snapshot: string,
  launcher: string,
  runtime: string,
  mayInstallDependencies: boolean,
  account: Account,
  use: (settings: SbxSettings) => Promise<T>,
  expectedBackend?: 'sbx' | 'docker',
  expectedPolicy?: string,
) {
  const launcherRelative = relative(request.worktree, realpathSync(launcher));
  if (launcherRelative.split(sep)[0] !== '..') throw Error('SBX_SEPARATE_LAUNCHER_REQUIRED');
  const dir = privateStateDirectory(runtime, ['sbx']);
  const budget = budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json'))));
  const policy = sbxPolicySchema.parse(settingJson(readSetting(join(snapshot, 'sbx/isolation.json'))));
  const docker = nativeBackend(dir, snapshot, runtime);
  if (expectedBackend !== undefined && (docker ? 'docker' : 'sbx') !== expectedBackend)
    throw Error('SBX_BACKEND_NOT_ADMITTED');
  const allowRegistry =
    docker === undefined &&
    mayInstallDependencies &&
    builderNetwork
      .parse(settingJson(readSetting(join(snapshot, 'profiles/builder.json'))))
      .srt.network.allowedDomains.includes(registry);
  const journal = new StateJournal(runtime, '${state}/sbx/usage.jsonl');
  const model = codexModelSchema.parse(request.config.model);
  // A Docker execution may reuse its host registration, never initialize or replace it.
  const host = docker ? installedAccountHost(dir) : await accountHost(dir);
  requirePolicy(runtime, host, budget, expectedPolicy);
  const session = account(host, model, dir);
  try {
    // The local grant may have changed since admission. Check its binding before launching Docker.
    // The relay still acquires access under the rotation lock for each actual request.
    if (docker && !(await session.ready())) throw Error('SBX_ACCOUNT_UNAVAILABLE');
    let signInRequired = false;
    const outcome = await use({
      allowRegistry,
      policy,
      archive: docker?.archive ?? join(runtime, 'cache', 'sbx', policy.archive),
      ...(docker ? { docker } : {}),
      guestSource: join(snapshot, 'sbx/codex-guest.py'),
      budget,
      access: async (signal) => {
        try {
          return await session.access(signal);
        } catch (error) {
          if (error instanceof Error && error.message === 'SBX_SIGN_IN_REQUIRED') signInRequired = true;
          throw error;
        }
      },
      record: (r) => journal.append(JSON.stringify(r) + '\n'),
    });
    if (signInRequired) throw Error('SBX_SIGN_IN_REQUIRED');
    return outcome;
  } finally {
    session.close();
  }
}

export async function buildSbxStep(
  request: BuildRequest,
  snapshot: string,
  launcher: string,
  runtime: string,
  account: Account = storedAccount,
  builder: (settings: SbxSettings) => Builder = (settings) => new SbxBuilder(settings),
  expectedBackend?: 'sbx' | 'docker',
  expectedPolicy?: string,
) {
  return runSbxStep(
    request,
    snapshot,
    launcher,
    runtime,
    true,
    account,
    (settings) => builder(settings).build(request),
    expectedBackend,
    expectedPolicy,
  );
}

export async function reviewSbxStep(
  request: SbxReviewRequest,
  snapshot: string,
  launcher: string,
  runtime: string,
  account: Account = storedAccount,
  reviewer: (settings: SbxSettings) => { review(request: SbxReviewRequest): Promise<SbxReviewOutcome> } = (
    settings,
  ) => new SbxReviewer(settings),
  expectedBackend?: 'sbx' | 'docker',
  expectedPolicy?: string,
) {
  return runSbxStep(
    request,
    snapshot,
    launcher,
    runtime,
    false,
    account,
    (settings) => reviewer(settings).review(request),
    expectedBackend,
    expectedPolicy,
  );
}

/** Local preflight of a native reviewer, without contacting the provider or offering sign-in. */
export async function sbxReviewReady(
  config: SbxReviewRequest['config'],
  snapshot: string,
  runtime: string,
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'ready' | 'close'> = storedAccount,
  expectedBackend?: 'sbx' | 'docker',
  expectedPolicy?: string,
): Promise<boolean> {
  try {
    const dir = privateStateDirectory(runtime, ['sbx']);
    const budget = budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json'))));
    sbxPolicySchema.parse(settingJson(readSetting(join(snapshot, 'sbx/isolation.json'))));
    const docker = nativeBackend(dir, snapshot, runtime);
    if (expectedBackend !== undefined && (docker ? 'docker' : 'sbx') !== expectedBackend) return false;
    const host = installedAccountHost(dir);
    requirePolicy(runtime, host, budget, expectedPolicy);
    const session = open(host, codexModelSchema.parse(config.model), dir);
    try {
      return await session.ready();
    } finally {
      session.close();
    }
  } catch {
    return false;
  }
}
