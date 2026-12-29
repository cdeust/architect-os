import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Gate, GateVerdict } from '../domain/ports.js';
import type { Target } from '../domain/target.js';
import { GitRepository } from './git-repository.js';
import type { GhForge } from './gh-forge.js';

/** The trusted launcher's restoreHostedBuild output. The signed receipt and live refs are checked separately. */
export interface RestoredBuild {
  /** The Step its branches are named after, and the commit its first pass started from. */
  build: { step: string; start: string };
  /** The accepted pass: the Step itself, or the one that followed its refused passes. */
  admission: { step: string; worktree: string; approved_sha256: string; provider?: 'openai' };
  result: { step: string; parent: string; commit: string };
}

export function buildAttempt(env: Readonly<Record<string, string | undefined>>, restored: RestoredBuild) {
  const { result, build } = restored;
  const { commit } = result;
  const id = z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.number().int());
  const revision = z.string().regex(/^[0-9a-f]{40}$/);
  const context = z
    .object({
      GITHUB_RUN_ID: id,
      GITHUB_RUN_ATTEMPT: id,
      GITHUB_REPOSITORY: z.literal('cdeust/architect-os'),
      GITHUB_REF: z.literal('refs/heads/main'),
      GITHUB_EVENT_NAME: z.literal('workflow_run'),
      GITHUB_WORKFLOW_REF: z.literal('cdeust/architect-os/.github/workflows/loop-stage.yml@refs/heads/main'),
      STEP: z.literal(build.step),
      BUILD_SHA: z.literal(commit),
      EXECUTION_SHA: z.literal(build.start),
      BUILD_RESULT: z.literal('success'),
      GATE_RESULT: z.literal('success'),
      GITHUB_SHA: revision,
      STEP_HEAD_SHA: revision,
      DELIVERY_UNTIL: z.enum(['ci', 'end']),
      GH_TOKEN: z.string().trim().min(1),
      GITHUB_TOKEN: z.string().trim().min(1),
    })
    .parse(env);
  if (
    restored.admission.step !== result.step ||
    (env['AOS_STAGE_PROVIDER'] ?? 'anthropic') !== (restored.admission.provider ?? 'anthropic') ||
    env['STAGE_ATTEMPT'] !== env['GITHUB_RUN_ATTEMPT'] ||
    env['BASE_SHA'] !== context.GITHUB_SHA ||
    context.GH_TOKEN === context.GITHUB_TOKEN
  )
    throw new Error();
  return {
    run: context.GITHUB_RUN_ID,
    attempt: context.GITHUB_RUN_ATTEMPT,
    ...(restored.admission.provider && { provider: restored.admission.provider }),
    // The trigger may include a subsequent report. It is the exact event head, checked against
    // the live branch by verifyBuildDispatch, and need not be the approved Plan commit.
    delivery: {
      name: result.step,
      until: context.DELIVERY_UNTIL,
      hosted: { run: context.GITHUB_RUN_ID, attempt: context.GITHUB_RUN_ATTEMPT, ...build },
    },
    branch: 'step/' + build.step,
    head: context.STEP_HEAD_SHA,
    hash: commit,
    destination: context.GITHUB_SHA,
  };
}

/** Validate the launcher's requirements without replacing what Deliver checks or reports. */
export function requireBuildTarget(target: Target, repository: string | undefined): void {
  const { identity, ci, gate } = target.requires;
  if (
    target.repository !== repository ||
    target.remote !== 'origin' ||
    target.destination !== 'main' ||
    identity === 'operator' ||
    !z.object({ workflow: z.literal('gate-push') }).safeParse(ci).success ||
    !isDeepStrictEqual(gate, { command: ['npm', 'run', 'gate'] })
  )
    throw new Error('BUILD_DELIVERY_TARGET_INVALID');
}

/** A Gate without proof stops the delivery: this job plays none. */
export function refuseReplay(): never {
  throw new Error('BUILD_DELIVERY_REPLAY_FORBIDDEN');
}

/** Deliver fetches before both the trial and the final publication, including when reusing a branch, and refreshes after a push. */
export class HostedRepository extends GitRepository {
  private evidence: GateVerdict | undefined;

  constructor(
    private readonly actions: GhForge,
    private readonly build: ReturnType<typeof buildAttempt>,
    ...args: ConstructorParameters<typeof GitRepository>
  ) {
    super(...args);
  }

  override fetch(): 'unanswered' | undefined {
    if (this.refresh() === 'unanswered') return 'unanswered';
    const { hash, destination, run, attempt, branch, head, provider } = this.build;
    if (this.actions.verifyBuildJobs(run, attempt, destination, provider) === 'unanswered')
      return 'unanswered';
    if (
      !isDeepStrictEqual(
        [this.head(), this.remoteHead('main'), this.remoteHead(branch)],
        [hash, destination, head],
      )
    )
      throw new Error();
    this.evidence = { hash, destination };
    return undefined;
  }

  gate(): Gate {
    return { verdict: () => this.evidence, run: refuseReplay };
  }
}
