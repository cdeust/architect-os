/** Native subscription prompt specimens: exact source, model, backend, and host-observed evidence.
 * Historical Claude records are not reinterpreted as native evidence. This reader does not invoke a model.
 */
import { z } from 'zod';
import { codexModelSchema } from './step-file.js';
import { sha256 } from './step-record.js';
import { dockerPolicySchema } from './docker-contract.js';
import { sbxPolicySchema } from './sbx-vm.js';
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
import type { PromptRoute, Specimens } from './step-admission.js';

const digest = () => z.string().regex(/^[a-f0-9]{64}$/);
const backendSchema = z.enum(['sbx', 'docker']);
export type NativeSpecimenBackend = z.infer<typeof backendSchema>;
const nativeReceipt = () =>
  z.strictObject({
    model: codexModelSchema,
    request: z.int().positive(),
    terminal: z.enum(['completed', 'failed', 'incomplete', 'interrupted']),
    inputTokens: z.int().nonnegative().nullable(),
    outputTokens: z.int().nonnegative().nullable(),
  });
const evidenceSchema = () =>
  z.strictObject({
    version: z.literal(1),
    provider: z.literal('openai'),
    billing: z.literal('subscription'),
    backend: backendSchema,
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
export type NativeSpecimenEvidence = z.infer<ReturnType<typeof evidenceSchema>>;
const dockerFiles = [
  'docker/isolation.json',
  'docker/app-server.py',
  'docker/codex-guest.py',
  'docker/install-kit.py',
  'docker/delta.py',
];
const sbxFiles = ['sbx/isolation.json', 'sbx/codex-guest.py'];

/** Pin the actual native bootstrap and the existing, independently evaluated case and oracle. */
export function nativeSpecimenBinding(
  specimen: Specimen,
  inputs: SpecimenInputs,
  readLauncher: (file: string) => string,
  model: string,
  backend: NativeSpecimenBackend,
) {
  const selected = codexModelSchema.parse(model);
  backendSchema.parse(backend);
  if ((specimen.tool !== 'code.json' && specimen.tool !== 'review.json') || specimen.retired !== undefined)
    throw Error('NATIVE_SPECIMEN_UNAVAILABLE');
  const launcher = launcherFilesOf(specimen, readLauncher);
  const assets = backend === 'docker' ? dockerFiles : sbxFiles;
  for (const file of assets) launcher[file] = readLauncher(file);
  const pin =
    backend === 'docker'
      ? dockerPolicySchema.parse(JSON.parse(launcher['docker/isolation.json']!))
      : sbxPolicySchema.parse(JSON.parse(launcher['sbx/isolation.json']!));
  const client = { version: pin.clientVersion, sha256: pin.clientSha256 };
  const nativePin = JSON.stringify({
    provider: 'openai',
    billing: 'subscription',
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
  return { client, launcher, binding_sha256, prompt_sha256: legacy.prompt_sha256 };
}
/** Fixed slots are creation-only under the existing append-only evidence directory. No failed attempt may be skipped. */
export const nativeSpecimenFile = (
  specimen: string,
  model: string,
  backend: NativeSpecimenBackend,
  binding: string,
  attempt: number,
) => `native-${specimen}-${model}-${backend}-${binding}-${attempt}.json`;

export function verifyNativeSpecimen(
  specimen: Specimen,
  inputs: SpecimenInputs,
  sources: SpecimenSources,
  route: PromptRoute,
  backend: NativeSpecimenBackend,
): Specimens[number] {
  const refused = () => Error('ADMIT_SPECIMENS_NOT_HELD');
  if (route.provider !== 'openai' || route.tool !== specimen.tool || route.rubric_sha256 !== undefined)
    throw refused();
  const expected = specimenCase(specimen, inputs);
  const bound = nativeSpecimenBinding(specimen, inputs, sources.readLauncher, route.model, backend);
  if (bound.prompt_sha256 !== route.prompt_sha256) throw refused();
  const runs = new Set<string>(),
    sessions = new Set<string>();
  const hashes: string[] = [];
  for (let attempt = 1; attempt <= specimen.threshold.replays; attempt++) {
    const file = nativeSpecimenFile(specimen.id, route.model, backend, bound.binding_sha256, attempt);
    const raw = sources.readEvidence(file);
    if (raw === undefined || evidenceRefusal(raw) !== undefined) throw refused();
    const parsed = evidenceSchema().safeParse(JSON.parse(raw));
    if (!parsed.success) throw refused();
    const e = parsed.data;
    if (
      e.specimen !== specimen.id ||
      e.model !== route.model ||
      e.backend !== backend ||
      e.binding_sha256 !== bound.binding_sha256 ||
      e.attempt !== attempt ||
      e.client.version !== bound.client.version ||
      e.client.sha256 !== bound.client.sha256 ||
      runs.has(e.run) ||
      !e.completed ||
      e.exitCode !== 0 ||
      e.stopped ||
      e.receipts.some(
        (receipt, i) =>
          receipt.model !== route.model || receipt.request !== i + 1 || receipt.terminal !== 'completed',
      )
    )
      throw refused();
    runs.add(e.run);
    let structuredOutput: unknown;
    if (specimen.tool === 'review.json') {
      if (
        !e.sessionId ||
        sessions.has(e.sessionId) ||
        e.changed !== null ||
        Object.keys(e.commands).length !== 0
      )
        throw refused();
      sessions.add(e.sessionId);
      try {
        structuredOutput = JSON.parse(e.report);
      } catch {
        throw refused();
      }
    } else if (e.changed === null || e.sessionId !== undefined) throw refused();
    const result = observe(
      specimen,
      { exitCode: e.exitCode, stopped: e.stopped, completed: e.completed, structuredOutput },
      (file) => e.sources[file] ?? undefined,
      { commands: e.commands, changed: e.changed },
    );
    if (!result.completed || JSON.stringify(result.observed) !== JSON.stringify(expected.expected))
      throw refused();
    hashes.push(sha256(raw));
  }
  return {
    role: route.role,
    model: { provider: 'openai', model: route.model },
    prompt_sha256: bound.prompt_sha256,
    oracle_sha256: sha256(JSON.stringify({ binding: bound.binding_sha256, evidence: hashes })),
    cases_sha256: sha256(JSON.stringify([expected])),
    results: [{ ...expected, observed: expected.expected }],
  };
}
