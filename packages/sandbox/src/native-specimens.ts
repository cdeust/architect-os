/** Explicit owner-run native prompt replay. No API key, Claude session, or synthetic evidence can enter this command. */
import { mkdirSync, existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dockerPolicySchema } from './docker-contract.js';
import { macController } from './local-docker.js';
import { imageFiles } from './docker-portable.js';
import { join } from 'node:path';
import { PKG } from './code-tool.js';
import { committedTree } from './committed-tree.js';
import { codexModelSchema } from './step-file.js';
import {
  nativeSpecimenRouteSchema,
  responsesSpecimenRouteSchema,
  freezeStepLauncher,
} from './step-admission.js';
import {
  replayHostContext,
  replayApproval,
  approveReplayPair,
  replayModels,
  inspectReplayHost,
  replayWitness,
  retainReplayObservation,
  whileReplaysHold,
  replayWitnessRefusal,
  selectedNativeBackend,
  openaiReviewReady,
  buildOpenAIStep,
  reviewOpenAIStep,
} from './openai-step.js';
import { privateStateDirectory } from './state-journal.js';
import { parseTool } from './tool.js';
import { verdictJsonSchema } from './review-verdict.js';
import { buildBrief, reviewBrief, runCheck } from './step-tool.js';
import {
  committedSpecimenSources,
  specimenDependencies,
  specimensFileSchema,
  observe,
  evidenceRefusal,
  rewriteHostPaths,
  type SpecimenProcess,
} from './specimen-tool.js';
import { nativeSpecimenBinding, parseNativeSpecimenEvidence } from './native-specimen-evidence.js';
import {
  checkRecordedReplays,
  includePeerReplays,
  nextNativeSpecimenAttempt,
} from './native-specimen-slots.js';
import { cohortSchema, type Cohort } from './openai-qualification.js';
import type { BuildOutcome } from './builder.js';
import { sessionPlace, type ResponsesAgent } from './responses-agent.js';
import {
  requireNativeArchive,
  type OpenAIReviewOutcome,
  type OpenAIReviewRequest,
} from './openai-builder.js';
import type { CheckReport } from './step-checks.js';

/** Only the committed launcher definition is eligible, even for a read-only native replay. */
function committedLauncher(file: string, read: (file: string) => string, root: string) {
  const current = read(file),
    tree = committedTree(root, [file]);
  const [entry] = tree.entries;
  if (entry?.path !== file || !entry.regular || !Buffer.from(current).equals(tree.bytes([entry])[0]!))
    throw Error('NATIVE_SPECIMEN_LAUNCHER_DRIFT');
  return current;
}

function reservationPath(runtime: string, filename: string) {
  return join(privateStateDirectory(runtime, ['openai', 'native-specimen-reservations']), filename);
}

export interface NativeSpecimenPorts {
  prebuilt?: boolean;
  dependencies: typeof specimenDependencies;
  committed: typeof committedSpecimenSources;
  launcher: typeof committedLauncher;
  backend: typeof selectedNativeBackend;
  inspectReplayHost: typeof inspectReplayHost;
  replayModels: typeof replayModels;
  replayHostContext: typeof replayHostContext;
  replayApproval: typeof replayApproval;
  approveReplayPair: typeof approveReplayPair;
  retainReplayObservation: typeof retainReplayObservation;
  whileReplaysHold: typeof whileReplaysHold;
  replayWitness: typeof replayWitness;
  ready: typeof openaiReviewReady;
  build: typeof buildOpenAIStep;
  review: typeof reviewOpenAIStep;
  place: typeof sessionPlace;
  reserved(runtime: string, filename: string): boolean;
  reserve(
    runtime: string,
    filename: string,
    subject: { run: string; attempt: number; subject: string },
  ): void;
}
export const nativeSpecimenPorts = (): NativeSpecimenPorts => ({
  prebuilt: macController(),
  dependencies: specimenDependencies,
  committed: committedSpecimenSources,
  launcher: committedLauncher,
  backend: selectedNativeBackend,
  inspectReplayHost,
  replayModels,
  replayHostContext,
  replayApproval,
  approveReplayPair,
  retainReplayObservation,
  whileReplaysHold,
  replayWitness,
  ready: openaiReviewReady,
  build: buildOpenAIStep,
  review: reviewOpenAIStep,
  place: sessionPlace,
  reserved: (runtime, filename) =>
    lstatSync(reservationPath(runtime, filename), { throwIfNoEntry: false }) !== undefined,
  reserve(runtime, filename, subject) {
    writeFileSync(reservationPath(runtime, filename), JSON.stringify(subject) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
  },
});
export function runNativeSpecimens(
  proc: SpecimenProcess,
  ports: NativeSpecimenPorts = nativeSpecimenPorts(),
) {
  return replay(proc, ports);
}

type Capture = (filename: string, text: string) => void;

/** Separate entry point. The hosted driver is injected by the trusted launcher, never by the CLI.
 * The callback receives only the exact, checked file this attempt actually created. */
export function runResponsesSpecimen(
  proc: SpecimenProcess,
  agent: ResponsesAgent,
  onEvidence: Capture,
  cohort: Cohort,
  ports: NativeSpecimenPorts = nativeSpecimenPorts(),
  expectedAttempt?: number,
) {
  return replay(proc, ports, { agent, onEvidence, expectedAttempt, cohort: cohortSchema().parse(cohort) });
}

async function replay(
  proc: SpecimenProcess,
  ports: NativeSpecimenPorts,
  direct?: { agent: ResponsesAgent; onEvidence: Capture; expectedAttempt?: number; cohort: Cohort },
) {
  const [verb, id, model, backend, ...extra] = proc.argv.slice(2);
  const schema = direct ? responsesSpecimenRouteSchema : nativeSpecimenRouteSchema;
  const route = schema.safeParse({ provider: 'openai', model, backend });
  try {
    // The operator can verify the installation before sign-in. No grant, workspace, replay slot or model.
    if (!direct && verb === 'check-host' && id === undefined) {
      const runtime = proc.env.ARCHITECT_OS_RUNTIME_ROOT!;
      const engine = ports.backend(runtime);
      const sources: Record<string, string> = {};
      for (const file of ports.prebuilt ? imageFiles : ['docker/isolation.json'])
        sources[file] = ports.launcher(file, (path) => readFileSync(join(PKG, path), 'utf8'), PKG);
      if (!ports.prebuilt) {
        const pin = dockerPolicySchema.parse(JSON.parse(sources['docker/isolation.json']!));
        await requireNativeArchive(join(runtime, 'cache', 'openai', pin.archive), pin.archiveSha512);
      }
      await ports.inspectReplayHost(engine, sources);
      proc.stdout.write(JSON.stringify({ backend: engine, installation: 'checked', model_calls: 0 }) + '\n');
      return 0;
    }
    if (!direct && verb === 'approve-pair' && id && model && backend === undefined) {
      await ports.approveReplayPair(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, PKG, id, model, proc);
      return 0;
    }
    if (verb !== 'replay' || !id || extra.length || !route.success) throw Error('NATIVE_SPECIMEN_USAGE');
    const chosen = route.data;
    const runtime = proc.env.ARCHITECT_OS_RUNTIME_ROOT!;
    if (!direct && ports.backend(runtime) !== chosen.backend) throw Error('NATIVE_SPECIMEN_BACKEND_MISMATCH');
    const host = ports.replayHostContext(chosen.backend, PKG, runtime);
    const policyDigest = host?.host_policy_sha256;
    // A pinned launcher and the committed case are independent of the target worktree and any generated evidence.
    const deps = ports.dependencies(proc),
      committed = ports.committed(PKG);
    const sources = {
      ...committed,
      approvedPair: host ? ports.replayApproval(runtime) : undefined,
      readEvidence: (file: string) => {
        const raw = deps.readEvidence(file);
        // A crash between reservation and recording leaves a consumed slot in either role.
        if (host && raw === undefined && ports.reserved(runtime, file))
          throw Error('NATIVE_SPECIMEN_RESERVED');
        if (host && raw !== undefined && !ports.replayWitness(runtime)(host, file, raw))
          throw Error(replayWitnessRefusal);
        return raw;
      },
      readLauncher: (file: string) => ports.launcher(file, deps.readLauncher, PKG),
    };
    const { specimens } = specimensFileSchema().parse(JSON.parse(committed.readSpecimens()));
    const specimen = specimens.find((s) => s.id === id);
    if (
      !specimen ||
      (specimen.tool !== 'code.json' && specimen.tool !== 'review.json') ||
      specimen.retired ||
      specimen.effort === 'max'
    )
      throw Error('NATIVE_SPECIMEN_UNAVAILABLE');
    const pair = sources.approvedPair;
    if (
      pair &&
      (pair.launcher_commit !== host!.launcher_commit ||
        pair.host_policy_sha256 !== host!.host_policy_sha256 ||
        chosen.model !== (specimen.tool === 'code.json' ? pair.build : pair.review))
    )
      throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
    const inputs = {
      brief: committed.readInput(specimen.brief),
      patch: specimen.patch === undefined ? undefined : committed.readInput(specimen.patch),
    };
    const initial = nativeSpecimenBinding(
      specimen,
      inputs,
      sources.readLauncher,
      chosen.model,
      chosen.backend,
    );
    const promptRoute = {
      tool: specimen.tool,
      provider: 'openai',
      model: chosen.model,
      prompt_sha256: initial.prompt_sha256,
    };
    // The recorded observations and the reservations of both roles, as they stand on this host now.
    const nextSlot = () => {
      const next = nextNativeSpecimenAttempt(
        specimen,
        inputs,
        sources,
        promptRoute,
        chosen.backend,
        direct?.cohort,
        host,
      );
      if (host) includePeerReplays(specimens, sources, promptRoute, host, next.runs, chosen.backend);
      return next;
    };
    const { attempt, bound, filename, runs } = nextSlot();
    if (direct?.expectedAttempt !== undefined && direct.expectedAttempt !== attempt)
      throw Error('NATIVE_SPECIMEN_ATTEMPT_MISMATCH');
    if (specimen.tool === 'code.json')
      deps.admitSpecimen({
        specimen: id,
        base: specimen.base,
        ...inputs,
        launcher: bound.launcher,
        native: chosen,
      });
    const run = deps.run();
    if (runs.has(run)) throw Error('NATIVE_SPECIMEN_DUPLICATE_RUN');
    const config = {
      provider: 'openai' as const,
      model: chosen.model,
      effort: specimen.effort,
      limitSeconds: specimen.limitSeconds,
    };
    const workspace = deps.workspace.open(id, specimen.base, inputs.patch);
    let frozen: ReturnType<typeof freezeStepLauncher> | undefined;
    try {
      // Only the throwaway specimen tree receives a missing empty reserved directory; the committed starter files stay exact.
      for (const name of ['steps', 'reflection'])
        if (!existsSync(join(workspace.root, name))) mkdirSync(join(workspace.root, name), { mode: 0o700 });
      frozen = freezeStepLauncher(bound.launcher, workspace.root);
      const ready =
        chosen.backend === 'responses'
          ? await direct!.agent.ready(config)
          : await ports.ready(config, frozen.dir, runtime, undefined, chosen.backend, policyDigest);
      if (!ready) throw Error('NATIVE_SPECIMEN_ACCOUNT_UNAVAILABLE');
      if (!direct && !ports.prebuilt)
        await requireNativeArchive(join(runtime, 'cache', 'openai', bound.archive!), bound.archiveSha512!);
      if (chosen.backend !== 'responses') {
        await ports.inspectReplayHost(chosen.backend, bound.launcher);
        let visible: string[];
        try {
          visible = await ports.replayModels(runtime, config, policyDigest!);
        } catch {
          throw Error('NATIVE_SPECIMEN_CATALOGUE_UNAVAILABLE');
        }
        if (!codexModelSchema.options.every((model) => visible.includes(model)))
          throw Error('NATIVE_SPECIMEN_MODEL_UNAVAILABLE');
      }
      // One host reservation per exact slot, even if a request or process is lost. No implicit retry.
      const reserve = () => ports.reserve(runtime, filename, { run, attempt, subject: bound.binding_sha256 });
      if (host)
        // The first reading is as old as the catalogue call. A decision, a reservation or an observation that another
        // command made since then refuses here, before this one consumes a slot.
        await ports.whileReplaysHold(runtime, () => {
          if (
            ports.backend(runtime) !== chosen.backend ||
            JSON.stringify(ports.replayHostContext(chosen.backend, PKG, runtime)) !== JSON.stringify(host)
          )
            throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
          const now = nextSlot();
          if (now.runs.has(run)) throw Error('NATIVE_SPECIMEN_DUPLICATE_RUN');
          if (now.attempt !== attempt) throw Error('NATIVE_SPECIMEN_ATTEMPT_MISMATCH');
          reserve();
        });
      else reserve();
      const tool = parseTool(JSON.parse(bound.launcher[specimen.tool]!));
      const request = {
        config,
        worktree: workspace.root,
        systemPrompt: bound.launcher[tool.launcherPromptFile]!,
        maxBytes: tool.authProxy.policy.maxBodyBytes,
        onOutput: () => {},
      };
      let outcome: BuildOutcome | OpenAIReviewOutcome;
      const commands: Record<string, { exitCode: number | null; stopped: boolean }> = {};
      const checks: CheckReport[] = [];
      let changed: string[] | null;
      if (specimen.tool === 'code.json') {
        const build = { ...request, brief: buildBrief(inputs.brief, []) };
        outcome =
          chosen.backend === 'responses'
            ? await direct!.agent.play(build, ports.place(proc, frozen.dir))
            : await ports.build(
                build,
                frozen.dir,
                PKG,
                runtime,
                undefined,
                undefined,
                chosen.backend,
                policyDigest,
              );
        if (outcome.provider !== 'openai') throw Error('NATIVE_SPECIMEN_PROVIDER');
        for (const item of specimen.expected.commands ?? []) {
          const result = await deps.check(workspace.root, bound.launcher)(item.command, item.limitSeconds);
          commands[item.id] = { exitCode: result.exitCode, stopped: result.stopped };
        }
        changed = workspace.changes();
      } else {
        // checksSchema supplies an empty list when the committed review omits its checks.
        for (const check of specimen.checks!)
          checks.push(await runCheck(deps.check(workspace.root, bound.launcher), deps.now, check));
        const review = {
          ...request,
          brief: reviewBrief(inputs.brief, specimen.acceptance, checks),
          reviewSchema: verdictJsonSchema(),
        };
        outcome =
          chosen.backend === 'responses'
            ? await direct!.agent.play(review, ports.place(proc, frozen.dir))
            : await ports.review(
                review,
                frozen.dir,
                PKG,
                runtime,
                undefined,
                undefined,
                chosen.backend,
                policyDigest,
              );
        const drift = workspace.changes();
        changed = drift.length ? drift : null;
      }
      if (
        outcome.provider !== 'openai' ||
        outcome.backend !== chosen.backend ||
        outcome.receipts.length === 0
      )
        throw Error('NATIVE_SPECIMEN_SESSION_NOT_SERVED');
      const read = deps.readSource(workspace.root),
        observedSources: Record<string, string | null> = {};
      observe(
        specimen,
        {
          exitCode: outcome.exitCode,
          stopped: outcome.stopped,
          completed: outcome.measure.completed,
          structuredOutput: outcome.measure.structuredOutput,
        },
        (file) => {
          const text = read(file);
          observedSources[file] = text ?? null;
          return text;
        },
        { commands, changed },
      );
      if (
        host &&
        JSON.stringify(ports.replayHostContext(chosen.backend, PKG, runtime)) !== JSON.stringify(host)
      )
        throw Error('NATIVE_SPECIMEN_CONTEXT_CHANGED');
      const capture = parseNativeSpecimenEvidence({
        version: 1,
        provider: 'openai',
        billing: outcome.backend === 'responses' ? outcome.billing : 'subscription',
        backend: chosen.backend,
        model: chosen.model,
        specimen: id,
        binding_sha256: bound.binding_sha256,
        attempt,
        run,
        ...(direct && { cohort: direct.cohort }),
        ...(host && { host }),
        client: outcome.client,
        ...('sessionId' in outcome && outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
        completed: outcome.measure.completed,
        exitCode: outcome.exitCode,
        stopped: outcome.stopped,
        receipts: outcome.receipts,
        report: specimen.tool === 'review.json' ? outcome.measure.report : '',
        durationSeconds: outcome.measure.durationSeconds,
        costUsd: null,
        sources: observedSources,
        commands,
        changed,
      });
      const text = rewriteHostPaths(JSON.stringify(capture), deps.hostPaths());
      if (evidenceRefusal(text)) throw Error('NATIVE_SPECIMEN_EVIDENCE_REFUSED');
      // Creation-only; even a served failed replay remains a slot. The verifier cannot pass it or charge the next.
      if (host) ports.retainReplayObservation(runtime, filename, text);
      deps.writeEvidence(filename, text);
      direct?.onEvidence(filename, text);
      let state = 'recorded';
      try {
        if (attempt === specimen.threshold.replays) {
          checkRecordedReplays(specimen, inputs, sources, promptRoute, chosen.backend, direct?.cohort);
          if (!direct) state = 'held';
        } else
          nextNativeSpecimenAttempt(
            specimen,
            inputs,
            sources,
            promptRoute,
            chosen.backend,
            direct?.cohort,
            host,
          );
      } catch {
        state = 'not-held';
      }
      proc.stdout.write(
        JSON.stringify({
          specimen: id,
          model: chosen.model,
          backend: chosen.backend,
          attempt,
          threshold: specimen.threshold.replays,
          state,
          model_calls: outcome.receipts.length,
          costUsd: null,
        }) + '\n',
      );
      return state === 'not-held' ? 1 : 0;
    } finally {
      frozen?.dispose();
      workspace.dispose();
    }
  } catch (error) {
    const reason =
      error instanceof Error && /^(?:NATIVE|OPENAI|SPECIMEN)_[A-Z_]+$/.test(error.message)
        ? error.message
        : 'NATIVE_SPECIMEN_REFUSED';
    proc.stderr.write('architect-os native specimens: ' + reason + '\n');
    return 2;
  }
}
