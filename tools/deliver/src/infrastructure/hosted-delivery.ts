import { isDeepStrictEqual } from 'node:util';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { z } from 'zod';
import type { Gate, GateVerdict } from '../domain/ports.js';
import type { Target } from '../domain/target.js';
import { holdsLauncher } from '../domain/trial.js';
import { GitRepository } from './git-repository.js';
import type { GhForge } from './gh-forge.js';

/** The trusted launcher's restoreHostedBuild output. The signed receipt and live refs are checked separately. */
export interface RestoredBuild {
  /** The Step its branches are named after, and the commit its first pass started from. */
  build: { step: string; start: string };
  /** The accepted pass: the Step itself, or the one that followed its refused passes. */
  admission: { step: string; worktree: string; approved_sha256: string };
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
      BUILD_ATTEMPT: id,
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
      GH_TOKEN: z.string().trim().min(1),
      GITHUB_TOKEN: z.string().trim().min(1),
    })
    .parse(env);
  // The attempt that built the artifact. A later one publishes it again when the network or the forge failed the first.
  const attempt = context.BUILD_ATTEMPT;
  if (
    restored.admission.step !== result.step ||
    attempt > context.GITHUB_RUN_ATTEMPT ||
    env['BASE_SHA'] !== context.GITHUB_SHA ||
    context.GH_TOKEN === context.GITHUB_TOKEN
  )
    throw new Error();
  return {
    run: context.GITHUB_RUN_ID,
    attempt: context.GITHUB_RUN_ATTEMPT,
    // The trigger may include a subsequent report. It is the exact event head, checked against
    // the live branch by verifyBuildDispatch, and need not be the approved Plan commit.
    delivery: {
      name: result.step,
      until: 'end' as const,
      hosted: { run: context.GITHUB_RUN_ID, attempt, ...build, again: attempt < context.GITHUB_RUN_ATTEMPT },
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

/** No runner for a trial and no proof for a gate both require stopping. This job can only read Actions. */
export function refuseReplay(): never {
  throw new Error('BUILD_DELIVERY_REPLAY_FORBIDDEN');
}

/** Deliver fetches before both the trial and the final publication, including when reusing a branch. */
export class HostedRepository extends GitRepository {
  private evidence: GateVerdict | undefined;

  constructor(
    private readonly actions: GhForge,
    private readonly build: ReturnType<typeof buildAttempt>,
    ...args: ConstructorParameters<typeof GitRepository>
  ) {
    super(...args);
  }

  override fetch(): void {
    super.fetch();
    const { hash, destination, run, attempt, branch, head } = this.build;
    this.actions.verifyBuildJobs(run, attempt, destination);
    // Others merge while a Build runs. The Gate judged this commit against the launcher's, which main still holds; the
    // gate of the pull request judges the merge with the main of its day.
    const main = this.remoteHead('main');
    const same = main === destination;
    const descends = main !== undefined && !same && this.isAncestor(destination, main);
    if (
      !holdsLauncher(provedIn('delivery'), { read: main !== undefined, same, descends }) ||
      !isDeepStrictEqual([this.head(), this.remoteHead(branch)], [hash, head])
    )
      throw new Error();
    this.evidence = { hash, destination };
  }

  gate(): Gate {
    return { verdict: () => this.evidence, run: refuseReplay };
  }
}
