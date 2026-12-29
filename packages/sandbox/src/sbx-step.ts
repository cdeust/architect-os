import { codexModelSchema } from './step-file.js';
import { readdirSync, realpathSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { readApprovalLine } from './decision-line.js';
import { join, relative, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  SbxBuilder,
  SbxReviewer,
  type SbxReviewOutcome,
  type SbxReviewRequest,
  type SbxSettings,
} from './sbx-builder.js';
import { sbxPolicySchema } from './sbx-vm.js';
import { dockerPolicySchema, validMountPath } from './docker-contract.js';
import { requireDockerHost, type DockerAssets } from './docker-runtime.js';
import type { nativeBackendSchema } from './step-admission.js';
import { machineIndependentGitEnvironment } from './git-closed.js';
import { hostGit } from './tree-fingerprint.js';
import { sha256 } from './step-record.js';
import { privateStateDirectory, StateJournal } from './state-journal.js';
import { registrationSchema, type HostAccount } from './sbx-account.js';
import { storedAccount } from './sbx-keychain.js';
import { readPrivateText } from './private-text.js';
import type { Builder, BuildRequest } from './builder.js';

function readSetting(path: string): string {
  return readPrivateText(path, process.getuid!(), 'SBX_HOST_SETTING');
}
function optionalSetting(path: string) {
  try {
    return readSetting(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}
function settingJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw Error('SBX_INVALID_SETTING');
  }
}
function publishOnce(path: string, value: string) {
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, value, { mode: 0o600, flag: 'wx' });
  try {
    try {
      linkSync(temp, path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  } finally {
    unlinkSync(temp);
  }
}
function readHostSettings(dir: string) {
  const identity = optionalSetting(join(dir, 'host-id'));
  if (identity === undefined) throw Error('SBX_SIGN_IN_REQUIRED');
  const hostId = z
    .string()
    .regex(/^urn:uuid:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    .parse(identity.trim());
  const prior = optionalSetting(join(dir, 'registration.json'));
  const previous = prior === undefined ? undefined : registrationSchema.parse(settingJson(prior));
  return { hostId, previous };
}

/** A probe cannot initialize a host, offer consent or publish a registration. */
export function installedAccountHost(dir: string) {
  const { hostId, previous } = readHostSettings(dir);
  if (!previous) throw Error('SBX_SIGN_IN_REQUIRED');
  return {
    hostId,
    previous,
    registered: () => {
      throw Error('SBX_ACCOUNT_CHANGED');
    },
  } satisfies HostAccount;
}

export function accountHost(dir: string, notice?: (url: string) => void): HostAccount {
  const hostIdPath = join(dir, 'host-id');
  if (optionalSetting(hostIdPath) === undefined) publishOnce(hostIdPath, 'urn:uuid:' + randomUUID());
  const reg = join(dir, 'registration.json');
  return {
    ...readHostSettings(dir),
    consentPage: notice,
    registered: (r) => {
      publishOnce(reg, JSON.stringify(r));
      const saved = registrationSchema.parse(settingJson(readSetting(reg)));
      if (saved.client_id !== r.client_id || saved.accountHash !== r.accountHash)
        throw Error('SBX_ACCOUNT_CHANGED');
    },
  };
}
/** Only the explicit installation entry can offer a consent link. */
export async function signInCommand(
  proc: Pick<NodeJS.Process, 'argv' | 'env' | 'stdout' | 'stderr'>,
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'signIn' | 'close'> = storedAccount,
) {
  try {
    const [model] = z.tuple([codexModelSchema]).parse(proc.argv.slice(2));
    const dir = privateStateDirectory(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, ['sbx']);
    const host = accountHost(dir, (url) => proc.stderr.write('Continue with ChatGPT: ' + url + '\n'));
    const session = open(host, model, dir);
    try {
      await session.signIn(new AbortController().signal);
    } finally {
      session.close();
    }
    proc.stdout.write('SBX account ready.\n');
    return 0;
  } catch {
    proc.stderr.write('SBX sign-in failed.\n');
    return 1;
  }
}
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

/** Only the operator can open the next series. Its name is determined by the previous
 * decision. No caller-supplied counter, mutable pointer or selection of older grants. */
const replayDecision = () =>
  z
    .strictObject({
      previous: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .nullable(),
      launcher_commit: z.string().regex(/^[a-f0-9]{40}$/),
      host_policy_sha256: z.string().regex(/^[a-f0-9]{64}$/),
      build: codexModelSchema,
      review: codexModelSchema,
    })
    .refine((pair) => pair.build !== pair.review);
const approvalRequired = 'NATIVE_SPECIMEN_APPROVAL_REQUIRED';
const ledger = (runtime: string) => privateStateDirectory(runtime, ['sbx', 'docker-qualifications']);
const successor = (previous: string | null) => (previous ?? 'first') + '.json';
function lastDecision(runtime: string) {
  const dir = ledger(runtime);
  const entries = readdirSync(dir);
  const files = new Set(entries);
  let latest: { digest: string; value: z.infer<ReturnType<typeof replayDecision>> } | undefined;
  let previous: string | null = null;
  for (const _ of entries) {
    const name = successor(previous);
    if (!files.delete(name)) throw Error(approvalRequired);
    const text = readPrivateText(join(dir, name), process.getuid!(), approvalRequired);
    const { value, digest } = z
      .strictObject({ value: replayDecision(), digest: z.string() })
      .parse(settingJson(text));
    if (value.previous !== previous || digest !== sha256(JSON.stringify(value)))
      throw Error(approvalRequired);
    latest = { value, digest };
    previous = digest;
  }
  return latest;
}
function installedPolicy(runtime: string) {
  const dir = privateStateDirectory(runtime, ['sbx']);
  const budget = budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json'))));
  return policyDigest(installedAccountHost(dir), budget);
}

function activeDecision(runtime: string, policy: string) {
  const decision = lastDecision(runtime);
  if (!decision) return undefined;
  if (decision.value.host_policy_sha256 !== policy) throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
  return decision;
}

// Host readiness may be checked before approval. Replay and admission require replayApproval.
function currentPolicy(runtime: string, policy: string) {
  const active = activeDecision(runtime, policy);
  return active ? active.digest : policy;
}
export function dockerHostPolicy(runtime: string) {
  return currentPolicy(runtime, installedPolicy(runtime));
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
  function proposal() {
    if (selectedNativeBackend(runtime) !== 'docker') throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
    return replayDecision().parse({
      previous: lastDecision(runtime)?.digest ?? null,
      launcher_commit: replayCommit(root, runtime),
      host_policy_sha256: installedPolicy(runtime),
      build,
      review,
    });
  }
  const candidate = proposal();
  const text = JSON.stringify(candidate);
  const digest = sha256(text);
  terminal.stdout.write(
    text +
      '\nConfirm included usage only. Type this digest to authorize a new replay series: ' +
      digest +
      '\n',
  );
  if ((await readApprovalLine(terminal.stdin)) !== digest) throw Error(approvalRequired);
  if (JSON.stringify(proposal()) !== text) throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
  writeFileSync(
    join(ledger(runtime), successor(candidate.previous)),
    JSON.stringify({ value: candidate, digest }) + '\n',
    { mode: 0o600, flag: 'wx' },
  );
}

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
    return await session.catalogue(AbortSignal.timeout(config.limitSeconds * 1000));
  } finally {
    session.close();
  }
}
export const replayWitnessRefusal = 'NATIVE_SPECIMEN_WITNESS';

export function requiresReplayApproval(backend: z.infer<typeof nativeBackendSchema> | undefined) {
  return backend === 'docker';
}

export function replayHostContext(
  backend: z.infer<typeof nativeBackendSchema>,
  root: string,
  runtime: string,
) {
  if (!requiresReplayApproval(backend)) return undefined;
  return { launcher_commit: replayCommit(root, runtime), host_policy_sha256: dockerHostPolicy(runtime) };
}

function replayCommit(root: string, runtime: string) {
  if (!validMountPath(runtime)) throw Error('NATIVE_SPECIMEN_MOUNT_PATH');
  // Use the same Git deadline and closed environment as committedTree.
  const commit = hostGit(
    'Docker qualification',
    root,
    ['rev-parse', 'HEAD'],
    machineIndependentGitEnvironment(),
    60_000,
  );
  return commit.toString().trim();
}

function witnessPath(runtime: string, slot: string) {
  return join(privateStateDirectory(runtime, ['sbx', 'docker-observations']), sha256(slot));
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
        context.host_policy_sha256 === dockerHostPolicy(runtime) &&
        readPrivateText(witnessPath(runtime, slot), process.getuid!(), replayWitnessRefusal) === sha256(raw)
      );
    } catch {
      return false;
    }
  };
}

/** The host adapter owns the pinned engine policy and sanitizes all local diagnostics. */
export async function inspectReplayHost(
  launcher: Readonly<Record<string, string>>,
  seconds: number,
  inspect = requireDockerHost,
) {
  const policy = dockerPolicySchema.parse(settingJson(launcher['docker/isolation.json']!));
  try {
    await inspect(policy, seconds);
  } catch {
    throw Error('NATIVE_SPECIMEN_DOCKER_UNAVAILABLE');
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
  const host = docker ? installedAccountHost(dir) : accountHost(dir);
  requirePolicy(runtime, host, budget, expectedPolicy);
  const session = account(host, model, dir);
  try {
    // The local grant may have changed since admission. Check its binding before launching Docker.
    // The relay still acquires access under the rotation lock for each actual request.
    if (docker && !(await session.ready(AbortSignal.timeout(request.config.limitSeconds * 1000))))
      throw Error('SBX_ACCOUNT_UNAVAILABLE');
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
      return await session.ready(AbortSignal.timeout(config.limitSeconds * 1000));
    } finally {
      session.close();
    }
  } catch {
    return false;
  }
}
