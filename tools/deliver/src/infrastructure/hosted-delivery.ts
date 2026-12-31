import { z } from 'zod';
import { LAUNCHER_REPOSITORY, STAGE_WORKFLOW } from '@architect-os/sandbox/delivery-target';
import type { Target } from '../domain/target.js';
import { GitRepository } from './git-repository.js';
import type { GhForge, StageRun } from './gh-forge.js';

/** The trusted launcher's restoreHostedBuild output. The signed receipt and live refs are checked separately. */
export interface RestoredBuild {
  /** The Step its branches are named after, and the commit its first pass started from. */
  build: { step: string; start: string };
  /** The accepted pass: the Step itself, or the one that followed its refused passes. */
  admission: { step: string; worktree: string; approved_sha256: string; provider?: 'openai' };
  result: { step: string; parent: string; commit: string };
}

/** Why this job stopped, in words a runner may log: the list is closed, so no other text of an exception gets there. */
export class BuildDeliveryRefusal extends Error {
  constructor(
    readonly code:
      | 'BUILD_DELIVERY_TARGET_INVALID'
      | 'BUILD_DELIVERY_CHECKOUT_MOVED'
      | 'BUILD_DELIVERY_MAIN_MOVED'
      | 'BUILD_DELIVERY_STEP_MOVED',
  ) {
    super(code);
  }
}

export function buildAttempt(
  env: Readonly<Record<string, string | undefined>>,
  restored: RestoredBuild,
  target: Pick<Target, 'repository' | 'destination'>,
) {
  const { result, build } = restored;
  const { repository, destination } = target;
  const ref = 'refs/heads/' + destination;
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
      STAGE_ATTEMPT: id,
      GITHUB_REPOSITORY: z.literal(repository),
      GITHUB_REF: z.literal(ref),
      GITHUB_EVENT_NAME: z.literal('workflow_run'),
      GITHUB_WORKFLOW_REF: z.literal(`${repository}/${STAGE_WORKFLOW}@${ref}`),
      STEP: z.literal(build.step),
      BUILD_SHA: z.literal(commit),
      EXECUTION_SHA: z.literal(build.start),
      BUILD_RESULT: z.literal('success'),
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
    context.STAGE_ATTEMPT > context.GITHUB_RUN_ATTEMPT ||
    env['BASE_SHA'] !== context.GITHUB_SHA ||
    context.GH_TOKEN === context.GITHUB_TOKEN
  )
    throw new Error();
  return {
    stage: {
      run: context.GITHUB_RUN_ID,
      // GitHub copies the jobs that passed into each later attempt: the current one names the Build it delivers.
      attempt: context.GITHUB_RUN_ATTEMPT,
      commit: context.GITHUB_SHA,
      branch: destination,
      ...(restored.admission.provider && { provider: restored.admission.provider }),
    } satisfies StageRun,
    // The trigger may include a subsequent report. It is the exact event head, checked against
    // the live branch by verifyBuildDispatch, and need not be the approved Plan commit.
    delivery: {
      name: result.step,
      until: context.DELIVERY_UNTIL,
      // The attempt that built, whichever delivers it: the body of the pull request stays the one already opened.
      hosted: { run: context.GITHUB_RUN_ID, attempt: context.STAGE_ATTEMPT, ...build },
    },
    branch: 'step/' + build.step,
    head: context.STEP_HEAD_SHA,
    hash: commit,
  };
}

/**
 * Validate what a hosted delivery requires of the target without replacing what Deliver checks or reports. The trial is
 * the one judge of the code there: a target declares the CI that judges it, and the launcher's is its own Gate.
 */
export function requireBuildTarget(target: Target, repository: string | undefined): void {
  const { identity, ci } = target.requires;
  const own = target.repository === LAUNCHER_REPOSITORY;
  if (
    target.repository !== repository ||
    target.remote !== 'origin' ||
    identity === 'operator' ||
    ci === 'none' ||
    (own && (target.destination !== 'main' || ci.workflow !== 'gate-push'))
  )
    throw new BuildDeliveryRefusal('BUILD_DELIVERY_TARGET_INVALID');
}

/** Deliver fetches before both the trial and the final publication, including when reusing a branch, and refreshes after a push. */
export class HostedRepository extends GitRepository {
  constructor(
    private readonly actions: GhForge,
    private readonly build: ReturnType<typeof buildAttempt>,
    ...args: ConstructorParameters<typeof GitRepository>
  ) {
    super(...args);
  }

  override fetch(): 'unanswered' | undefined {
    if (this.refresh() === 'unanswered') return 'unanswered';
    const { hash, stage, branch, head } = this.build;
    if (this.actions.verifyBuildJobs(stage) === 'unanswered') return 'unanswered';
    if (this.head() !== hash) throw new BuildDeliveryRefusal('BUILD_DELIVERY_CHECKOUT_MOVED');
    if (this.remoteHead(stage.branch) !== stage.commit)
      throw new BuildDeliveryRefusal('BUILD_DELIVERY_MAIN_MOVED');
    if (this.remoteHead(branch) !== head) throw new BuildDeliveryRefusal('BUILD_DELIVERY_STEP_MOVED');
    return undefined;
  }
}
