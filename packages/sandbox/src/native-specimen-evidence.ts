/** Native prompt specimens: exact source, model, backend, billing and host-observed evidence.
 * Historical Claude records are not reinterpreted as native evidence. This reader does not invoke a model.
 */
import { z } from 'zod';
import { codexModelSchema } from './step-file.js';
import { answeredInFull, sha256 } from './step-record.js';
import { provedIn } from './proved-decisions.js';
import { dockerPolicySchema, armPolicySchema } from './docker-contract.js';
import { macController } from './local-docker.js';
import { cohortSchema, sameCohort, type Cohort, type VerifiedQualification } from './openai-qualification.js';
import {
  bindingOf,
  evidenceRefusal,
  launcherFilesOf,
  observe,
  specimenCase,
  type Specimen,
  type SpecimenInputs,
  type SpecimenSources,
} from './specimen-tool.js';
import { nativeBackendSchema, type PromptRoute, type Specimens } from './step-admission.js';
import type { replayApproval } from './openai-step.js';

export type ReplaySources = SpecimenSources & { approvedPair?: ReturnType<typeof replayApproval> };

const digest = () => z.string().regex(/^[a-f0-9]{64}$/);
const hostContext = () =>
  z.strictObject({
    launcher_commit: z.string().regex(/^[0-9a-f]{40}$/),
    host_policy_sha256: digest(),
  });
export type ReplayHostContext = z.infer<ReturnType<typeof hostContext>>;
export type NativeSpecimenBackend = z.infer<typeof nativeBackendSchema>;
const nativeReceipt = () =>
  z.strictObject({
    model: codexModelSchema,
    request: z.int().positive(),
    terminal: z.enum(['completed', 'failed', 'incomplete', 'interrupted']),
    inputTokens: z.int().nonnegative().nullable(),
    outputTokens: z.int().nonnegative().nullable(),
  });
const subscriptionEvidence = () =>
  z.strictObject({
    version: z.literal(1),
    provider: z.literal('openai'),
    billing: z.literal('subscription'),
    backend: z.literal('docker'),
    host: hostContext(),
    model: codexModelSchema,
    specimen: z.string(),
    binding_sha256: digest(),
    attempt: z.int().positive(),
    run: z.string().regex(/^r[A-Za-z0-9]{6}$/),
    client: z.strictObject({ version: z.string().min(1), sha256: digest() }),
    sessionId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,200}$/)
      .optional(),
    completed: z.boolean(),
    exitCode: z.int().nonnegative(),
    stopped: z.boolean(),
    receipts: z.array(nativeReceipt()).min(1),
    report: z.string(),
    durationSeconds: z.int().nonnegative(),
    costUsd: z.null(),
    sources: z.record(z.string(), z.string().nullable()),
    commands: z.record(z.string(), z.strictObject({ exitCode: z.int().nullable(), stopped: z.boolean() })),
    changed: z.array(z.string()).nullable(),
  });
// A subscription thread cannot establish that the independently funded API route worked.
const evidenceSchema = () => {
  const local = subscriptionEvidence();
  const direct = local.omit({ host: true }).extend({
    backend: z.literal('responses'),
    billing: z.literal('api-grant'),
    cohort: cohortSchema(),
    // The complete ID of the last answer must fit the Step record, including the provider prefix.
    sessionId: z
      .string()
      .max(200)
      .regex(/^resp_[a-zA-Z0-9_-]+$/)
      .optional(),
  });
  return z.union([local, direct]);
};
export type NativeSpecimenEvidence = z.infer<ReturnType<typeof evidenceSchema>>;
const dockerFiles = [
  'docker/isolation.json',
  'docker/app-server.py',
  'docker/codex-guest.py',
  'docker/install-kit.py',
  'docker/delta.py',
  'docker/arm64.json',
  'docker/arm64.dockerfile',
  'docker/portable.py',
];
const hostFiles = [
  'src/native-specimens.ts',
  'src/native-specimen-evidence.ts',
  'src/native-specimen-slots.ts',
  'src/specimen-tool.ts',
  'src/openai-builder.ts',
  'src/frames.ts',
  'src/openai-step.ts',
  'src/host-settings.ts',
  'src/codex-client.ts',
  'src/openai-account.ts',
  'src/openai-keychain.ts',
  'src/host-lock.ts',
  'src/operator-end.ts',
  'src/own-group.ts',
  'src/replay-ledger.ts',
  'src/private-publication.ts',
  'src/responses-proxy.ts',
  'src/model-call.ts',
  'src/responses-http.ts',
  'src/review-verdict.ts',
  'src/step-tool.ts',
  'src/proved-decisions.ts',
];
const dockerHost = [
  'src/docker-contract.ts',
  'src/docker-runtime.ts',
  'src/docker-worktree.ts',
  'src/docker-context.ts',
  'src/step-change.ts',
  'src/change-check.ts',
  'scenario-suites.json',
  'src/committed-tree.ts',
  'src/tree-fingerprint.ts',
  'src/git-closed.ts',
  'git-closed.json',
  'src/local-docker.ts',
  'src/docker-portable.ts',
];
const table = 'repository/rattle/tables/planning_route.tsv';
const responsesFiles = () => [
  'repository/.github/workflows/openai-qualification.yml',
  'repository/scripts/openai-host.mjs',
  'repository/scripts/openai-agent.mjs',
  'repository/scripts/openai-retry.mjs',
  'repository/scripts/openai-wif.mjs',
  'repository/scripts/qualify-openai.mjs',
  'repository/scripts/hosted-launcher.mjs',
  'repository/tools/plan/models-openai.json',
  'spec.json',
  'src/native-specimens.ts',
  'src/native-specimen-evidence.ts',
  'src/native-specimen-slots.ts',
  'src/openai-qualification.ts',
  'src/specimen-tool.ts',
  'src/responses-agent.ts',
  'src/responses-conversation.ts',
  'src/responses-text.ts',
  'src/responses-proxy.ts',
  'src/model-call.ts',
  'src/tool-session.ts',
  'src/tool-guest.ts',
  'src/tool-guest-main.mjs',
  'src/frames.ts',
  'src/srt-runner.ts',
  'src/profile.ts',
  'src/session-shell.ts',
  'src/state-journal.ts',
  'src/step-record.ts',
  'src/review-verdict.ts',
  'src/step-tool.ts',
  'src/proved-decisions.ts',
  table,
];

function readAssets(files: string[], readLauncher: (file: string) => string) {
  const prefix = 'repository/';
  return Object.fromEntries(
    files.map((file) => [
      file,
      readLauncher(file.startsWith(prefix) ? '../../' + file.slice(prefix.length) : file),
    ]),
  );
}

function directClient(assets: Record<string, string>) {
  const digests = responsesFiles().map((file) => [file, sha256(assets[file]!)]);
  return { version: 'responses-v1', sha256: sha256(JSON.stringify(digests)) };
}

/** Match precisely the trusted host transport and driver pinned by qualification. */
export function responsesClient(readLauncher: (file: string) => string) {
  return directClient(readAssets(responsesFiles(), readLauncher));
}

/** Pin the actual native bootstrap and the existing, independently evaluated case and oracle. */
export function nativeSpecimenBinding(
  specimen: Specimen,
  inputs: SpecimenInputs,
  readLauncher: (file: string) => string,
  model: string,
  backend: NativeSpecimenBackend,
) {
  const selected = codexModelSchema.parse(model);
  nativeBackendSchema.parse(backend);
  if ((specimen.tool !== 'code.json' && specimen.tool !== 'review.json') || specimen.retired !== undefined)
    throw Error('NATIVE_SPECIMEN_UNAVAILABLE');
  const launcher = launcherFilesOf(specimen, readLauncher);
  const assets =
    backend === 'responses' ? responsesFiles() : [...dockerFiles, ...dockerHost, ...hostFiles, table];
  Object.assign(launcher, readAssets(assets, readLauncher));
  const pin =
    backend === 'responses'
      ? undefined
      : macController()
        ? armPolicySchema.parse(JSON.parse(launcher['docker/arm64.json']!))
        : dockerPolicySchema.parse(JSON.parse(launcher['docker/isolation.json']!));
  const client = pin ? { version: pin.clientVersion, sha256: pin.clientSha256 } : directClient(launcher);
  const nativePin = JSON.stringify({
    provider: 'openai',
    billing: backend === 'responses' ? 'api-grant' : 'subscription',
    backend,
    client,
    assets: assets.map((file) => [file, sha256(launcher[file]!)]),
  });
  const legacy = bindingOf(specimen, inputs, launcher, nativePin);
  const binding_sha256 = sha256(
    JSON.stringify({
      provider: 'openai',
      backend,
      model: selected,
      case: specimenCase(specimen, inputs),
      binding: legacy,
    }),
  );
  return {
    client,
    launcher,
    binding_sha256,
    prompt_sha256: legacy.prompt_sha256,
    archive: pin?.archive,
    archiveSha512: pin?.archiveSha512,
  };
}
/** Creation-only slots. A fresh Responses dispatch owns a separate sequence starting at one. */
export const nativeSpecimenFile = (
  specimen: string,
  model: string,
  backend: NativeSpecimenBackend,
  binding: string,
  attempt: number,
  runId?: number,
  approval?: string,
) => {
  if (backend === 'responses' && runId === undefined) throw Error('ADMIT_SPECIMENS_NOT_HELD');
  const scope =
    backend === 'responses'
      ? binding + '-' + runId
      : sha256(JSON.stringify([binding, digest().parse(approval)]));
  return `native-${specimen}-${model}-${backend}-${scope}-${attempt}.json`;
};

export type ReplayRoute = Omit<PromptRoute, 'role'>;
type Seen = {
  runs: Set<string>;
  sessions: Set<string | undefined>;
  qualification?: VerifiedQualification;
  witness?: (context: ReplayHostContext, file: string, run: string, raw: string) => boolean;
};

/** Reads slots one to `count` of a series, each held by the host oracle, or refuses. */
export function verifiedNativeSlots(
  specimen: Specimen,
  inputs: SpecimenInputs,
  sources: ReplaySources,
  route: ReplayRoute,
  backend: NativeSpecimenBackend,
  count: number,
  seen?: Seen,
  recording?: Cohort,
) {
  const refused = () => Error('ADMIT_SPECIMENS_NOT_HELD');
  if (route.provider !== 'openai' || route.tool !== specimen.tool || route.rubric_sha256 !== undefined)
    throw refused();
  const expected = specimenCase(specimen, inputs);
  const bound = nativeSpecimenBinding(specimen, inputs, sources.readLauncher, route.model, backend);
  if (bound.prompt_sha256 !== route.prompt_sha256) throw refused();
  const pair = sources.approvedPair;
  if (
    backend !== 'responses' &&
    (!pair || route.model !== (specimen.tool === 'code.json' ? pair.build : pair.review))
  )
    throw refused();
  const history: Seen = seen ?? { runs: new Set<string>(), sessions: new Set<string | undefined>() };
  const { runs, sessions } = history;
  const hashes: string[] = [];
  let context: ReplayHostContext | undefined;
  for (let attempt = 1; attempt <= count; attempt++) {
    const file = nativeSpecimenFile(
      specimen.id,
      route.model,
      backend,
      bound.binding_sha256,
      attempt,
      recording?.run_id ?? seen?.qualification?.runId,
      pair?.host_policy_sha256,
    );
    const raw = sources.readEvidence(file);
    if (raw === undefined || evidenceRefusal(raw) !== undefined) throw refused();
    let e: NativeSpecimenEvidence, structuredOutput: unknown;
    try {
      e = evidenceSchema().parse(JSON.parse(raw));
      if (specimen.tool === 'review.json') structuredOutput = JSON.parse(e.report);
    } catch {
      throw refused();
    }
    const binding =
      e.specimen === specimen.id &&
      e.model === route.model &&
      e.backend === backend &&
      e.binding_sha256 === bound.binding_sha256 &&
      e.attempt === attempt &&
      e.client.version === bound.client.version &&
      e.client.sha256 === bound.client.sha256;
    const receipts =
      e.receipts.every((receipt, i) => receipt.model === route.model && receipt.request === i + 1) &&
      answeredInFull(e.receipts) &&
      // Only the host of the API sends a cut request again.
      (e.backend === 'responses' || e.receipts.every(({ terminal }) => terminal === 'completed'));
    let provenance = true;
    if (e.backend !== 'responses') {
      context ??= e.host;
      provenance =
        context.launcher_commit === e.host.launcher_commit &&
        context.host_policy_sha256 === e.host.host_policy_sha256 &&
        (!history.witness || history.witness(context, file, e.run, raw));
    }
    const role =
      specimen.tool === 'review.json'
        ? Boolean(e.sessionId) && e.changed === null && Object.keys(e.commands).length === 0
        : e.changed !== null && (e.backend === 'responses') === (e.sessionId !== undefined);
    const distinct = !runs.has(e.run) && (e.sessionId === undefined || !sessions.has(e.sessionId));
    // The producer can check the prefix of its own job before paying for the next turn. Admission
    // never supplies a recording identity. It requires the complete, successful GitHub artifact.
    const cohort =
      e.backend !== 'responses' ||
      (recording
        ? sameCohort(e.cohort, recording)
        : seen?.qualification?.holds(
            sources,
            bound.client.sha256,
            e.cohort,
            specimen.id + ':' + attempt,
            raw,
          ) === true);
    const result = observe(
      specimen,
      { exitCode: e.exitCode, stopped: e.stopped, completed: e.completed, structuredOutput },
      (file) => e.sources[file] ?? undefined,
      { commands: e.commands, changed: e.changed },
    );
    // observe rejects stopped, nonzero or incomplete sessions before evaluating the case.
    const terminal = result.completed;
    const oracle = JSON.stringify(result.observed) === JSON.stringify(expected.expected);
    if (
      provedIn('planning_route')('native_replay', {
        binding,
        terminal,
        receipts,
        role,
        distinct,
        oracle,
        cohort,
        provenance,
      }) !== 'held'
    )
      throw refused();
    runs.add(e.run);
    sessions.add(e.sessionId);
    hashes.push(sha256(raw));
  }
  return { expected, bound, hashes, runs, context };
}

export function verifyNativeSpecimen(
  specimen: Specimen,
  inputs: SpecimenInputs,
  sources: ReplaySources,
  route: PromptRoute,
  backend: NativeSpecimenBackend,
  seen?: Seen,
): Specimens[number] {
  const { expected, bound, hashes, context } = verifiedNativeSlots(
    specimen,
    inputs,
    sources,
    route,
    backend,
    specimen.threshold.replays,
    seen,
  );
  return {
    role: route.role,
    model: { provider: 'openai', model: route.model },
    native_backend: backend,
    ...(context ? { host_policy_sha256: context.host_policy_sha256 } : {}),
    ...(backend === 'responses' ? { native_client_sha256: bound.client.sha256 } : {}),
    prompt_sha256: bound.prompt_sha256,
    oracle_sha256: sha256(
      JSON.stringify({
        binding: bound.binding_sha256,
        evidence: hashes,
        qualification: seen?.qualification?.digest,
        approval: context?.host_policy_sha256,
      }),
    ),
    cases_sha256: sha256(JSON.stringify([expected])),
    results: [{ ...expected, observed: expected.expected }],
  };
}

/** Validate the schema before a host publishes even a failed served replay. */
export function parseNativeSpecimenEvidence(raw: unknown): NativeSpecimenEvidence {
  return evidenceSchema().parse(raw);
}
