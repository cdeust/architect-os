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
  OpenAIBuilder,
  OpenAIReviewer,
  type OpenAIReviewOutcome,
  type OpenAIReviewRequest,
  type OpenAISettings,
} from './openai-builder.js';
import { armPolicySchema, dockerPolicySchema, validMountPath } from './docker-contract.js';
import { backendChoice, requireLocalDocker, macController, macImage, type MacImage } from './local-docker.js';
import { requireDockerHost, productionDockerHost, type DockerAssets } from './docker-runtime.js';
import { inspectPortableHost, portableAssets } from './docker-portable.js';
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
import { installedAccountHost, readSetting, settingJson } from './host-settings.js';
import type { HostAccount } from './openai-account.js';
import { storedAccount } from './openai-keychain.js';
import { readPrivateText } from './private-text.js';
import type { Builder, BuildRequest } from './builder.js';

// Recheck on this machine even if a receipt or a qualification was copied from another host.
function localAccount(runtime: string): typeof storedAccount {
  return (...args) => {
    requireLocalDocker(runtime);
    return storedAccount(...args);
  };
}

const budgetSchema = z.strictObject({
  bytes: z.int().positive(),
  requests: z.int().positive(),
  // An explicit choice is required. A missing or malformed field must never lift a limit.
  tokens: z.union([z.int().positive(), z.literal('measure-only')]),
});
function policyDigest(host: HostAccount, budget: z.infer<typeof budgetSchema>, image?: MacImage) {
  return createHash('sha256')
    .update(JSON.stringify([host.hostId, host.previous, budget, ...(image ? [image] : [])]))
    .digest('hex');
}
function requirePolicy(
  runtime: string,
  host: HostAccount,
  budget: z.infer<typeof budgetSchema>,
  expected?: string,
) {
  if (
    expected !== undefined &&
    expected !==
      currentPolicy(runtime, policyDigest(host, budget, macImage(privateStateDirectory(runtime, ['openai']))))
  )
    throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
}

/** Only the local Docker qualification ledger can authorize a native Docker session. */
const ledger = (runtime: string, engine = selectedNativeBackend(runtime)) =>
  privateStateDirectory(runtime, ['openai', engine + '-qualifications']);
function installedPolicy(runtime: string) {
  const dir = privateStateDirectory(runtime, ['openai']);
  const budget = budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json'))));
  return policyDigest(installedAccountHost(dir), budget, macImage(dir));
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

/** A host can preview the exact inputs of a new series before it has an active
 * decision for this policy. Reading this proposal grants no execution rights. */
export function proposedReplayPair(runtime: string, root: string, build: string, review: string) {
  const engine = selectedNativeBackend(runtime);
  return replayDecision().parse({
    previous: lastDecision(ledger(runtime, engine))?.digest ?? null,
    launcher_commit: replayCommit(root, runtime),
    host_policy_sha256: installedPolicy(runtime),
    build,
    review,
  });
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
    try {
      selectedNativeBackend(runtime);
    } catch {
      throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
    }
    return proposedReplayPair(runtime, root, build, review);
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
  config: OpenAIReviewRequest['config'],
  expectedPolicy: string,
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'catalogue' | 'close'> = localAccount(runtime),
) {
  const dir = privateStateDirectory(runtime, ['openai']);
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
    launcher_commit: replayCommit(root, runtime),
    host_policy_sha256: nativeHostPolicy(runtime),
  };
}

function replayCommit(root: string, runtime: string) {
  if (!validMountPath(runtime)) throw Error('NATIVE_SPECIMEN_MOUNT_PATH');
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
    privateStateDirectory(runtime, ['openai', selectedNativeBackend(runtime) + '-observations']),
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
  engine: 'docker',
  launcher: Readonly<Record<string, string>>,
  inspect?: {
    docker: (
      policy: ReturnType<typeof dockerPolicySchema.parse> | ReturnType<typeof armPolicySchema.parse>,
    ) => Promise<void>;
  },
) {
  const portable = macController();
  const pin = settingJson(launcher[engine + (portable ? '/arm64.json' : '/isolation.json')]!);
  // An observation needs both models. The client is named on its own, before the engine is asked: no host setting makes
  // an old one serve a model.
  const policy = (portable ? armPolicySchema : dockerPolicySchema).parse(pin);
  for (const model of codexModels) requireClientServes(model, policy.clientVersion);
  try {
    if (inspect) await inspect.docker(policy);
    else if (policy.architecture === 'arm64') {
      const dir = privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['openai']);
      const assets = portableAssets(macImage(dir), (file) => launcher[file]!);
      await inspectPortableHost(assets.image, productionDockerHost());
    } else await requireDockerHost(policy);
  } catch {
    throw Error(`NATIVE_SPECIMEN_${engine.toUpperCase()}_UNAVAILABLE`);
  }
}

type Account = (
  host: HostAccount,
  model: import('./step-file.js').CodexModel,
  dir: string,
) => Pick<ReturnType<typeof storedAccount>, 'ready' | 'access' | 'close'>;

export function selectedNativeBackend(runtime: string): 'docker' {
  return backendChoice(privateStateDirectory(runtime, ['openai']));
}
function nativeBackend(dir: string, snapshot: string, runtime: string, expected?: 'docker'): DockerAssets {
  const selected = backendChoice(dir);
  if (expected !== undefined && expected !== selected) throw Error('OPENAI_BACKEND_NOT_ADMITTED');
  const image = macImage(dir);
  const files = {
    bootstrap: join(snapshot, 'docker/app-server.py'),
    guest: join(snapshot, 'docker/codex-guest.py'),
    install: join(snapshot, 'docker/install-kit.py'),
    delta: join(snapshot, 'docker/delta.py'),
  };
  if (image) return { ...files, ...portableAssets(image, (file) => readSetting(join(snapshot, file))) };
  const policy = dockerPolicySchema.parse(settingJson(readSetting(join(snapshot, 'docker/isolation.json'))));
  return { ...files, policy, archive: join(runtime, 'cache', 'openai', policy.archive) };
}

async function runOpenAIStep<T>(
  request: BuildRequest | OpenAIReviewRequest,
  snapshot: string,
  launcher: string,
  runtime: string,
  account: Account,
  use: (settings: OpenAISettings) => Promise<T>,
  expectedBackend?: 'docker',
  expectedPolicy?: string,
) {
  const launcherRelative = relative(request.worktree, realpathSync(launcher));
  if (launcherRelative.split(sep)[0] !== '..') throw Error('OPENAI_SEPARATE_LAUNCHER_REQUIRED');
  const dir = privateStateDirectory(runtime, ['openai']);
  const budget = budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json'))));
  const docker = nativeBackend(dir, snapshot, runtime, expectedBackend);
  const journal = new StateJournal(runtime, '${state}/openai/usage.jsonl');
  const model = codexModelSchema.parse(request.config.model);
  // A Docker execution may reuse its host registration, never initialize or replace it.
  const host = installedAccountHost(dir);
  requirePolicy(runtime, host, budget, expectedPolicy);
  if (JSON.stringify(docker.image) !== JSON.stringify(macImage(dir)))
    throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
  const session = account(host, model, dir);
  try {
    // The local grant may have changed since admission. Check its binding before launching Docker.
    // The relay still acquires access under the rotation lock for each actual request.
    if (!(await session.ready())) throw Error('OPENAI_ACCOUNT_UNAVAILABLE');
    let signInRequired = false;
    const outcome = await use({
      docker,
      budget:
        budget.tokens === 'measure-only'
          ? { requests: budget.requests, bytes: budget.bytes }
          : { ...budget, tokens: budget.tokens },
      access: async (signal) => {
        try {
          return await session.access(signal);
        } catch (error) {
          if (error instanceof Error && error.message === 'OPENAI_SIGN_IN_REQUIRED') signInRequired = true;
          throw error;
        }
      },
      record: (r, failure) => journal.append(JSON.stringify(failure ? { ...r, failure } : r) + '\n'),
    });
    if (signInRequired) throw Error('OPENAI_SIGN_IN_REQUIRED');
    return outcome;
  } finally {
    session.close();
  }
}

export async function buildOpenAIStep(
  request: BuildRequest,
  snapshot: string,
  launcher: string,
  runtime: string,
  account: Account = localAccount(runtime),
  builder: (settings: OpenAISettings) => Builder = (settings) => new OpenAIBuilder(settings),
  expectedBackend?: 'docker',
  expectedPolicy?: string,
) {
  return runOpenAIStep(
    request,
    snapshot,
    launcher,
    runtime,
    account,
    (settings) => builder(settings).build(request),
    expectedBackend,
    expectedPolicy,
  );
}

export async function reviewOpenAIStep(
  request: OpenAIReviewRequest,
  snapshot: string,
  launcher: string,
  runtime: string,
  account: Account = localAccount(runtime),
  reviewer: (settings: OpenAISettings) => {
    review(request: OpenAIReviewRequest): Promise<OpenAIReviewOutcome>;
  } = (settings) => new OpenAIReviewer(settings),
  expectedBackend?: 'docker',
  expectedPolicy?: string,
) {
  return runOpenAIStep(
    request,
    snapshot,
    launcher,
    runtime,
    account,
    (settings) => reviewer(settings).review(request),
    expectedBackend,
    expectedPolicy,
  );
}

/** Local preflight of a native reviewer, without contacting the provider or offering sign-in. */
export async function openaiReviewReady(
  config: OpenAIReviewRequest['config'],
  snapshot: string,
  runtime: string,
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'ready' | 'close'> = localAccount(runtime),
  expectedBackend?: 'docker',
  expectedPolicy?: string,
): Promise<boolean> {
  try {
    const dir = privateStateDirectory(runtime, ['openai']);
    const budget = budgetSchema.parse(settingJson(readSetting(join(dir, 'limits.json'))));
    nativeBackend(dir, snapshot, runtime, expectedBackend);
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
