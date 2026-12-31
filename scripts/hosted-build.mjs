// @ts-check
import './require-run.mjs';
import { hash } from 'node:crypto';
import { PLAN_DOCUMENT } from '@architect-os/contracts';
import { mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { loadPlanForm } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { fingerprintTree, hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { resolveWorktree } from '../packages/sandbox/dist/src/worktree.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';
import { STAGE_WORKFLOW } from '@architect-os/sandbox/delivery-target';
import { BuildDispatchRefusal, loopDependencies, verifyBuildDispatch } from '../tools/loop/dist/src/main.js';
import { GitHubForge } from '../tools/loop/dist/src/infrastructure/github-forge.js';
import { approvedReviewedPlan } from '../tools/plan/dist/src/application/admit.js';
import { readBuildStage } from '../tools/plan/dist/src/infrastructure/build-stage.js';
import { admissionFolder } from '../tools/plan/dist/src/infrastructure/admission.js';
import { publishStepInputs } from '../tools/plan/dist/src/infrastructure/publish.js';
import { settingsForLauncher } from './planning-launcher.mjs';
import { approvedSourceFiles } from './openai-agent.mjs';
import { jobTarget } from './hosted-target.mjs';
import { linkWorktree } from './linked-worktree.mjs';
import { fetchRevision } from './stage-revision.mjs';

const api = 'https://api.github.com';

/** @param {string} cwd @param {string[]} args @param {Record<string, string>} [extra] */
function git(cwd, args, extra = {}) {
  // Same host Git timeout and closed environment as the publication path.
  const env = machineIndependentGitEnvironment({
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    ...extra,
  });
  return hostGit('build', cwd, args, env, 60_000).toString().trim();
}

function buildContext() {
  const env = process.env;
  const launcher = realpathSync(join(import.meta.dirname, '..'));
  const { root: checkout, repository, destination, ref, address } = jobTarget();
  const root = realpathSync(checkout);
  if (
    env.GITHUB_EVENT_NAME !== 'workflow_run' ||
    env.GITHUB_REF !== ref ||
    env.GITHUB_WORKFLOW_REF !== repository + '/' + STAGE_WORKFLOW + '@' + ref ||
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_API_URL !== api ||
    !env.GITHUB_TOKEN ||
    !env.RUNNER_TEMP ||
    env.GITHUB_WORKSPACE !== launcher ||
    process.cwd() !== launcher ||
    !env.GITHUB_SHA ||
    git(root, ['rev-parse', 'HEAD']) !== env.GITHUB_SHA ||
    !env.STEP ||
    !env.EXECUTION_SHA ||
    !env.BASE_SHA ||
    !env.INTENT_SOURCE_SHA256 ||
    !['anthropic', 'openai', 'google'].includes(env.AOS_STAGE_PROVIDER ?? 'anthropic') ||
    (env.DEFINE_GROUNDING_SHA256 !== 'legacy' && !/^[0-9a-f]{64}$/.test(env.DEFINE_GROUNDING_SHA256 ?? '')) ||
    !env.INTENT_FEATURE_SHA256
  )
    throw Error('BUILD_CONTEXT_INVALID');
  return {
    root,
    destination,
    address,
    main: env.GITHUB_SHA,
    define_grounding_sha256:
      env.DEFINE_GROUNDING_SHA256 === 'legacy' ? undefined : env.DEFINE_GROUNDING_SHA256,
    temp: realpathSync(env.RUNNER_TEMP),
    access: { repository, api, token: env.GITHUB_TOKEN },
    expected: {
      step: env.STEP,
      execution_sha: env.EXECUTION_SHA,
      base_sha: env.BASE_SHA,
      provider: env.AOS_STAGE_PROVIDER ?? 'anthropic',
      accepted_intent_v1: {
        source_sha256: env.INTENT_SOURCE_SHA256,
        feature_sha256: env.INTENT_FEATURE_SHA256,
      },
    },
  };
}

/**
 * What this runner issued for one pass of a Build. The first pass has the name of its Step and starts from the reviewed
 * Plan; a later one has its own name, on the branch of the first, and starts from the commit of the pass refused before it.
 * `pass` is the number in that name.
 * @typedef {{ step: string, base: string, pass: number, parent: string, worktree: string, folder: string, path: string,
 *   approved_sha256: string, provider?: 'openai', approvedPaths?: readonly string[],
 *   next?: import('../tools/plan/dist/src/infrastructure/admission.js').IssueNext }} Admission
 */

/**
 * The runner supplies coordinates, never a decision or a receipt. A trusted main launcher checks the
 * developer's review twice, on either side of the remote reads, before recording the exact reviewed page.
 * The issuer independently checks the private intake, checkout, target and committed specimen evidence.
 * The job that builds gives no commit, and is refused as soon as a pull request of the Build exists. The delivery gives
 * the commit it delivers: a job started again finds its own pull request open on that commit.
 * @param {string} [delivered]
 * @returns {Promise<Admission>} the first pass
 */
export async function admitHostedBuild(delivered) {
  const { root, main, destination, address, temp, access, expected, define_grounding_sha256 } =
    buildContext();
  const decision = await verifyBuildDispatch(expected, loopDependencies(process), delivered);
  // The seven reviewed files are the only permitted delta from the original base.
  // Deliver's Gate requires the actual destination to be integrated into the candidate.
  if (decision.base_sha !== main) throw Error('BUILD_DESTINATION_NOT_INTEGRATED');
  const forge = new GitHubForge(access);
  const { settings, policy, issuers: issuer } = await settingsForLauncher(decision.provider);
  const stage = await readBuildStage(
    {
      ...decision,
      define_grounding_sha256,
      policy,
      drafter: settings.drafter.route,
      reviewer: settings.reviewer.route,
    },
    forge,
  );
  const { step, execution_sha } = decision;
  const direct = decision.provider === 'openai';
  const approvedPaths = direct ? approvedSourceFiles(stage.prepared) : undefined;
  const worktree = join(root, '.claude', 'worktrees', step);
  // Only a verified seven-file delta is checked out. Neither a moving branch nor a pre-existing
  // checkout can be selected. Git receives the read credential for this fetch alone.
  try {
    git(root, fetchRevision(address, execution_sha), tokenConfiguration({ address, token: access.token }));
    // The ephemeral checkout's detached SHA need not have a tracking ref.
    git(root, ['update-ref', '--no-deref', 'refs/remotes/origin/' + destination, main]);
    linkWorktree(root, step, { commit: execution_sha, branch: 'step/' + step });
  } catch {
    throw Error('BUILD_CHECKOUT_FAILED');
  }
  const linked = resolveWorktree(worktree);
  if (
    linked.worktree !== worktree ||
    linked.repo !== root ||
    git(worktree, ['symbolic-ref', 'HEAD']) !== 'refs/heads/step/' + step
  )
    throw Error('BUILD_WORKTREE_INVALID');
  const snapshot = fingerprintTree(worktree);
  if (!snapshot.clean || snapshot.commit !== execution_sha) throw Error('BUILD_WORKTREE_INVALID');
  const plan = approvedReviewedPlan(stage.prepared, loadPlanForm());
  if (
    plan.approval.version !== 2 ||
    plan.approval.document_sha256 !== hash('sha256', stage.inputs[PLAN_DOCUMENT])
  )
    throw Error('BUILD_APPROVED_PAGE_MISMATCH');
  // provision-hosted.sh already owns RUNNER_TEMP/a, and "a" is a valid step name.
  const folder = join(mkdtempSync(join(temp, 'build-input-')), step);
  publishStepInputs(folder, step, stage.inputs);
  const request = {
    plan,
    folder: admissionFolder(folder, step),
    worktree,
    target: settings.policy_source.path,
  };
  await verifyBuildDispatch(decision, loopDependencies(process), delivered);
  if ((await forge.branchHead(destination)) !== main)
    throw new BuildDispatchRefusal('BUILD_DESTINATION_MOVED');
  issuer.approve(plan.approval);
  const specimens = issuer.proof(request);
  const receipt = issuer.step({ ...request, specimens });
  return {
    step,
    base: step,
    pass: 1,
    parent: execution_sha,
    worktree,
    folder,
    ...(direct && { provider: /** @type {const} */ ('openai'), approvedPaths, next: issuer.next }),
    ...receipt,
  };
}
