import { codexModelSchema, type CodexModel } from './step-file.js';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, realpathSync } from 'node:fs';
import { once } from 'node:events';
import { relative, sep } from 'node:path';
import { z } from 'zod';
import type { Builder, BuildRequest, BuildOutcome, ResponsesIdentity } from './builder.js';
import { measureSession, type SessionMeasure } from './measure.js';
import { withDockerContainer, DockerInterrupted, type DockerAssets } from './docker-runtime.js';
import {
  applyDockerDelta,
  deltaBase,
  dockerDeltaSchema,
  type DockerDeltaReceipt,
} from './docker-worktree.js';
import { withResponsesHttp, type SbxNetwork } from './responses-http.js';
import type { ModelCall } from './model-call.js';
import { ResponsesProxy, type ProxyBudget, type ResponseReceipt } from './responses-proxy.js';
import {
  guestEndpoints,
  withSbxVm,
  SbxInterrupted,
  checkSbxWorktree,
  type SbxPolicy,
  type SbxVm,
} from './sbx-vm.js';

/** Share the native host's transaction with the text-only adapter. It cannot request a
 * deletion or an executable bit. Retain the original snapshot until the receipt is published. */
export function beginSourceTransaction(root: string) {
  const base = deltaBase(root);
  return {
    unchanged: () => deltaBase(root) === base,
    write(updates: readonly { path: string; bytes: Buffer }[], publish: () => void) {
      const changes = updates.map(({ path, bytes }) => ({
        op: 'write',
        path,
        content: bytes.toString('base64'),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        executable: false,
      }));
      applyDockerDelta(root, base, { base_sha256: base, changes }, publish);
    },
  };
}

const guestSchema = z.strictObject({
  exitCode: z.int().nonnegative(),
  completed: z.boolean(),
  version: z.string(),
  uid: z.int().positive(),
  report: z.string(),
  delta: dockerDeltaSchema.optional(),
});
const resultSchema = z.strictObject({ kind: z.literal('result'), guest: guestSchema });
const reviewResultSchema = resultSchema.extend({
  guest: guestSchema.extend({
    threadId: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_-]+$/),
  }),
});
type NativeGuest = z.infer<typeof guestSchema> & { threadId?: string };

export interface SbxReviewRequest extends Omit<BuildRequest, 'config'> {
  readonly config: {
    provider: 'openai';
    model: CodexModel;
    effort: 'low' | 'medium' | 'high' | 'xhigh';
    limitSeconds: number;
  };
  readonly reviewSchema: string;
}
export type SbxReviewOutcome = {
  readonly provider: 'openai';
  readonly exitCode: number;
  readonly stopped: boolean;
  readonly measure: SessionMeasure;
  readonly client: { version: string; sha256: string };
  readonly receipts: readonly ResponseReceipt[];
} & (
  { readonly backend?: 'docker'; readonly sessionId?: string; readonly billing?: never } | ResponsesIdentity
);
type NativeRequest = BuildRequest | SbxReviewRequest;
type Role = 'build' | 'review';

async function* frames(stream: NodeJS.ReadableStream, limit: number) {
  let parts: Buffer[] = [];
  let bytes = 0;
  for await (const raw of stream) {
    const chunk = Buffer.from(raw);
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      bytes += end - start;
      if (bytes > limit) throw Error('SBX_FRAME_LIMIT');
      parts.push(chunk.subarray(start, end));
      if (newline === -1) break;
      try {
        yield JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(parts)));
      } catch {
        throw Error('SBX_FRAME_INVALID');
      }
      parts = [];
      bytes = 0;
      start = end + 1;
    }
  }
  if (bytes) throw Error('SBX_FRAME_INCOMPLETE');
}
async function nativeTurn(
  vm: Pick<SbxVm, 'pipes'>,
  endpoint: { port: number; token: string },
  role: Role,
  request: NativeRequest,
  policy: Pick<SbxPolicy, 'clientVersion' | 'clientSha256'>,
  budgetBytes: number,
  expectedUid = 65534,
) {
  const review = role === 'review';
  const wireLimit = Math.min(64 * 1024 * 1024, budgetBytes);
  const child = vm.pipes([
    '/usr/bin/python3',
    '-I',
    '/opt/aos-builder/guest.py',
    review ? 'review' : 'build',
  ]);
  const exit = once(child, 'close').then(([code]) => code);
  void exit.catch(() => {});
  child.stdin.on('error', () => {});
  child.stderr.resume();
  const send = (data: unknown) =>
    new Promise<void>((done, fail) =>
      child.stdin.write(JSON.stringify(data) + '\n', (error) =>
        error ? fail(Error('SBX_PIPE_WRITE')) : done(),
      ),
    );
  try {
    await send({
      model: request.config.model,
      effort: request.config.effort,
      brief: request.brief,
      systemPrompt: request.systemPrompt,
      ...(review && { schema: (request as SbxReviewRequest).reviewSchema }),
      version: policy.clientVersion,
      digest: policy.clientSha256,
      ...guestEndpoints,
      port: endpoint.port,
      token: endpoint.token,
    });
    let guest: NativeGuest | undefined;
    for await (const frame of frames(child.stdout, wireLimit)) {
      if (guest) throw Error('SBX_EXTRA_FRAME');
      const parsed = (review ? reviewResultSchema : resultSchema).safeParse(frame);
      if (!parsed.success || parsed.data.guest.uid !== expectedUid) throw Error('SBX_RESULT_INVALID');
      guest = parsed.data.guest;
      child.stdin.end();
    }
    if ((await exit) !== 0 || !guest || guest.version !== policy.clientVersion)
      throw Error('SBX_CLIENT_FAILED');
    return guest;
  } finally {
    child.stdin.destroy();
    child.kill('SIGKILL');
    await exit.catch(() => {});
  }
}
export interface SbxSettings {
  allowRegistry: boolean;
  policy: SbxPolicy;
  archive: string;
  guestSource: string;
  budget: Pick<ProxyBudget, 'requests' | 'tokens' | 'bytes'>;
  access: (signal: AbortSignal) => Promise<string>;
  record: (r: ResponseReceipt) => void;
  upstream?: ModelCall;
  /** Explicit trusted host backend; absent keeps the SBX path. */
  docker?: DockerAssets;
}
type NativeOutcome = {
  name: string;
  guest?: NativeGuest;
  stopped: boolean;
  dockerBase?: string;
};
/**
 * Runs `turn` in a guest whose session and right to call the model end together. Without that right, no answer of the
 * guest can be accepted: a mute one is not waited for, and one whose right ended while it was prepared does not start.
 */
async function whileServed<T>(
  proxy: ResponsesProxy,
  guest: { readonly signal: AbortSignal; readonly stop: () => void },
  turn: () => Promise<T>,
) {
  const revoke = () => proxy.revoke();
  guest.signal.addEventListener('abort', revoke);
  proxy.signal.addEventListener('abort', guest.stop);
  if (proxy.signal.aborted) guest.stop();
  try {
    return await turn();
  } finally {
    proxy.signal.removeEventListener('abort', guest.stop);
    guest.signal.removeEventListener('abort', revoke);
  }
}
async function runNative(
  { policy, archive, guestSource, budget, allowRegistry }: SbxSettings,
  role: Role,
  request: NativeRequest,
  proxy: ResponsesProxy,
  vmRunner: typeof withSbxVm,
  network: SbxNetwork,
): Promise<NativeOutcome> {
  try {
    const { name, result: guest } = await vmRunner(
      request.worktree,
      policy,
      request.config.limitSeconds,
      { ...network, allowRegistry },
      (vm) =>
        whileServed(proxy, vm, async () => {
          await vm.copy(archive, '/tmp/aos-client.tgz');
          await vm.copy(guestSource, '/tmp/aos-guest.py');
          await vm.setup(['/usr/bin/python3', '-I', '/tmp/aos-guest.py', 'install', policy.archiveSha512]);
          await vm.setup([
            '/usr/bin/install',
            '-o',
            '0',
            '-g',
            '0',
            '-m',
            '0444',
            '--',
            '/tmp/aos-guest.py',
            '/opt/aos-builder/guest.py',
          ]);
          return nativeTurn(
            vm,
            { port: network.port, token: proxy.token },
            role,
            request,
            policy,
            budget.bytes,
          );
        }),
    );

    return { name, guest, stopped: false };
  } catch (error) {
    if (error instanceof SbxInterrupted) return { name: error.vm, stopped: true };
    throw error;
  }
}
async function runDockerNative(
  runContainer: typeof withDockerContainer,
  assets: DockerAssets,
  role: Role,
  request: NativeRequest,
  proxy: ResponsesProxy,
  endpoint: SbxNetwork,
  bytes: number,
): Promise<NativeOutcome> {
  try {
    const {
      name,
      result: guest,
      base,
    } = await runContainer(request.worktree, role, assets, endpoint.port, (container) =>
      whileServed(proxy, container, () =>
        nativeTurn(
          container,
          { port: endpoint.port, token: proxy.token },
          role,
          request,
          assets.policy,
          bytes,
          container.uid,
        ),
      ),
    );
    return { name, guest, stopped: false, dockerBase: base };
  } catch (error) {
    if (error instanceof DockerInterrupted) return { name: error.container, stopped: true };
    throw error;
  }
}

/** Validate before reserving a replay slot and again at execution, even if the cached archive was replaced. */
export async function requireNativeArchive(archive: string, expectedSha512: string) {
  if (!lstatSync(archive, { throwIfNoEntry: false })?.isFile()) throw Error('SBX_ARCHIVE_REQUIRED');
  const hasher = createHash('sha512');
  for await (const chunk of createReadStream(archive)) hasher.update(chunk);
  if (hasher.digest('base64') !== expectedSha512) throw Error('SBX_ARCHIVE_DIGEST');
}

/** The two roles share the pinned VM, proxy, lifecycle and host-only receipt collector. The reviewer has no registry
 * egress and the trusted guest binds the entire worktree read-only, regardless of the requested model's answer. */
async function executeSbx(
  settings: SbxSettings,
  role: Role,
  request: NativeRequest,
  vm: typeof withSbxVm,
  now: () => number,
  runContainer: typeof withDockerContainer,
) {
  const review = role === 'review';
  if (review) {
    const schema = (request as SbxReviewRequest).reviewSchema;
    if (typeof schema !== 'string') throw Error('SBX_REVIEW_SCHEMA');
    const parsed: unknown = JSON.parse(schema);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
      throw Error('SBX_REVIEW_SCHEMA');
  }
  const { policy, guestSource, budget, access, record, upstream, docker } = settings;
  const admittedPolicy = docker?.policy ?? policy;
  const archive = docker?.archive ?? settings.archive;
  if (request.config.provider !== 'openai') throw Error('BUILDER_PROVIDER');
  const model = codexModelSchema.parse(request.config.model);
  for (const outside of [
    archive,
    process.env.ARCHITECT_OS_RUNTIME_ROOT!,
    ...(docker ? [docker.guest, docker.install, docker.bootstrap, docker.delta] : [guestSource]),
  ]) {
    const path = relative(request.worktree, realpathSync(outside));
    if (path.split(sep)[0] !== '..') throw Error('SBX_HOST_ASSET_IN_WORKTREE');
  }
  checkSbxWorktree(request.worktree);
  await requireNativeArchive(archive, admittedPolicy.archiveSha512);
  const receipts: ResponseReceipt[] = [];
  const proxy = new ResponsesProxy(
    model,
    { ...budget, seconds: request.config.limitSeconds },
    access,
    (r) => {
      record(r);
      receipts.push(r);
    },
    upstream,
  );
  const start = now();
  const {
    result: { name, guest, stopped, dockerBase },
    refused,
  } = await withResponsesHttp(proxy, budget.bytes, (port) =>
    docker === undefined
      ? runNative(review ? { ...settings, allowRegistry: false } : settings, role, request, proxy, vm, port)
      : runDockerNative(runContainer, docker, role, request, proxy, port, budget.bytes),
  );
  const accepted =
    !refused &&
    guest?.completed === true &&
    guest.exitCode === 0 &&
    receipts.length > 0 &&
    receipts.every((r) => r.terminal === 'completed');
  if (guest?.delta && (!docker || review)) throw Error('DOCKER_DELTA_UNEXPECTED');
  const inputTokens = receipts.reduce((n, r) => n + (r.inputTokens ?? 0), 0);
  const outputTokens = receipts.reduce((n, r) => n + (r.outputTokens ?? 0), 0);
  const report = guest?.report ?? '';
  function publish(dockerDelta?: DockerDeltaReceipt) {
    const evidence = {
      vm: name,
      removed: true,
      model,
      clientVersion: admittedPolicy.clientVersion,
      clientSha256: admittedPolicy.clientSha256,
      ...(docker && { backend: 'docker' }),
      ...(dockerDelta && { dockerDelta }),
      requests: receipts.length,
      inputTokens,
      outputTokens,
      guest: guest && {
        exitCode: guest.exitCode,
        completed: guest.completed,
        version: guest.version,
        uid: guest.uid,
        ...(review && { threadId: guest.threadId }),
      },
    };
    const output = Buffer.from(JSON.stringify(evidence) + '\n');
    if (output.length > request.maxBytes || Buffer.byteLength(report) > request.maxBytes)
      throw Error(review ? 'REVIEWER_OUTPUT_LIMIT' : 'BUILDER_OUTPUT_LIMIT');
    request.onOutput(output);
  }
  // Only an accepted build can commit its private copy, together with the bounded receipt.
  if (docker && accepted && !review) {
    if (!dockerBase || !guest.delta) throw Error('DOCKER_DELTA_REQUIRED');
    applyDockerDelta(request.worktree, dockerBase, guest.delta, publish);
  } else publish();
  return {
    guest,
    provider: 'openai' as const,
    ...(docker ? { backend: 'docker' as const } : {}),
    exitCode: guest?.exitCode ?? 1,
    stopped,
    measure: {
      ...measureSession(''),
      report,
      completed: accepted,
      durationSeconds: Math.round((now() - start) / 1000),
      answers: receipts.length,
      turns: receipts.length,
      models: [model],
      inputTokens,
      outputTokens,
    },
    client: { version: admittedPolicy.clientVersion, sha256: admittedPolicy.clientSha256 },
    receipts,
  };
}

export class SbxBuilder implements Builder {
  constructor(
    private readonly settings: SbxSettings,
    private readonly vm = withSbxVm,
    private readonly now: () => number = Date.now,
    private readonly runContainer = withDockerContainer,
  ) {}
  async build(request: BuildRequest): Promise<BuildOutcome> {
    const { guest: _guest, ...outcome } = await executeSbx(
      this.settings,
      'build',
      request,
      this.vm,
      this.now,
      this.runContainer,
    );
    return outcome;
  }
}

export class SbxReviewer {
  constructor(
    private readonly settings: SbxSettings,
    private readonly vm = withSbxVm,
    private readonly now: () => number = Date.now,
    private readonly runContainer = withDockerContainer,
  ) {}
  async review(request: SbxReviewRequest): Promise<SbxReviewOutcome> {
    const { guest, ...outcome } = await executeSbx(
      this.settings,
      'review',
      request,
      this.vm,
      this.now,
      this.runContainer,
    );
    let structuredOutput: unknown;
    try {
      const parsed: unknown = JSON.parse(outcome.measure.report);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) structuredOutput = parsed;
    } catch {
      /* No structured verdict from this session. */
    }
    return {
      ...outcome,
      sessionId: guest?.threadId,
      measure: {
        ...outcome.measure,
        // A completed review already passed reviewResultSchema, including its non-empty native thread.
        completed: outcome.measure.completed && structuredOutput !== undefined,
        structuredOutput,
      },
    };
  }
}
