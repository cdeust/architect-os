// @ts-check
import './require-run.mjs';
import { hash } from 'node:crypto';
import { PLAN_DOCUMENT } from '@architect-os/contracts';
import { mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { loadPlanForm } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment, NO_TIME_LIMIT } from '@architect-os/sandbox/git-closed';
import { saysNothing } from '@architect-os/sandbox/github-answer';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { fingerprintTree, hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { resolveWorktree } from '../packages/sandbox/dist/src/worktree.js';
import { asksDescent, holdsLauncher, launcherFacts } from '../tools/deliver/dist/src/domain/trial.js';
import { tokenConfiguration } from '../tools/deliver/dist/src/infrastructure/git-repository.js';
import { loopDependencies, verifyBuildDispatch } from '../tools/loop/dist/src/main.js';
import { GitHubForge } from '../tools/loop/dist/src/infrastructure/github-forge.js';
import { approvedReviewedPlan } from '../tools/plan/dist/src/application/admit.js';
import { readBuildStage } from '../tools/plan/dist/src/infrastructure/build-stage.js';
import { admissionFolder, productionIssuers } from '../tools/plan/dist/src/infrastructure/admission.js';
import { publishStepInputs } from '../tools/plan/dist/src/infrastructure/publish.js';
import { settingsForLauncher } from './planning-launcher.mjs';
import { address, fetchRevision, whileBytesArrive } from './stage-revision.mjs';

const repository = 'cdeust/architect-os';
const api = 'https://api.github.com';
const workflow = repository + '/.github/workflows/loop-stage.yml@refs/heads/main';

/** @param {string} cwd @param {string[]} args @param {Record<string, string>} [extra] */
function git(cwd, args, extra = {}) {
  // Same closed environment as the publication path. A local call lasts what the tree needs.
  const env = machineIndependentGitEnvironment({
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    ...whileBytesArrive,
    ...extra,
  });
  return hostGit('build', cwd, args, env, NO_TIME_LIMIT).toString().trim();
}

function buildContext() {
  const env = process.env;
  const root = realpathSync(join(import.meta.dirname, '..'));
  if (
    env.GITHUB_EVENT_NAME !== 'workflow_run' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_WORKFLOW_REF !== workflow ||
    env.GITHUB_REPOSITORY !== repository ||
    env.GITHUB_API_URL !== api ||
    !env.GITHUB_TOKEN ||
    !env.RUNNER_TEMP ||
    env.GITHUB_WORKSPACE !== root ||
    process.cwd() !== root ||
    !env.GITHUB_SHA ||
    git(root, ['rev-parse', 'HEAD']) !== env.GITHUB_SHA ||
    !env.STEP ||
    !env.EXECUTION_SHA ||
    !env.BASE_SHA ||
    !env.INTENT_SOURCE_SHA256 ||
    (env.DEFINE_GROUNDING_SHA256 !== 'legacy' && !/^[0-9a-f]{64}$/.test(env.DEFINE_GROUNDING_SHA256 ?? '')) ||
    !env.INTENT_FEATURE_SHA256
  )
    throw Error('BUILD_CONTEXT_INVALID');
  return {
    root,
    launcher: env.GITHUB_SHA,
    define_grounding_sha256:
      env.DEFINE_GROUNDING_SHA256 === 'legacy' ? undefined : env.DEFINE_GROUNDING_SHA256,
    temp: realpathSync(env.RUNNER_TEMP),
    access: { repository, api, token: env.GITHUB_TOKEN, saysNothing },
    expected: {
      step: env.STEP,
      execution_sha: env.EXECUTION_SHA,
      base_sha: env.BASE_SHA,
      accepted_intent_v1: {
        source_sha256: env.INTENT_SOURCE_SHA256,
        feature_sha256: env.INTENT_FEATURE_SHA256,
      },
    },
  };
}

/**
 * One pass of a Build: its name, the Step it belongs to and its number in it, the commit it starts from, its worktree and
 * intake, and the private receipt that admits it.
 * @typedef {{ step: string, base: string, pass: number, parent: string, worktree: string, folder: string, path: string, approved_sha256: string }} Admission
 */

/**
 * The runner supplies coordinates, never a decision or a receipt. A trusted main launcher checks the
 * developer's review twice, on either side of the remote reads, before recording the exact reviewed page.
 * The issuer independently checks the private intake, checkout, target and committed specimen evidence.
 * @returns {Promise<Admission>}
 */
export async function admitHostedBuild() {
  const { root, launcher, temp, access, expected, define_grounding_sha256 } = buildContext();
  const decision = await verifyBuildDispatch(expected, loopDependencies(process));
  // The seven reviewed files are the only permitted delta from the original base.
  // Deliver's Gate requires the actual destination to be integrated into the candidate.
  if (decision.base_sha !== launcher) throw Error('BUILD_DESTINATION_NOT_INTEGRATED');
  const forge = new GitHubForge(access);
  const { settings, policy } = settingsForLauncher();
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
  const worktree = join(root, '.claude', 'worktrees', step);
  // Only a verified seven-file delta is checked out. Neither a moving branch nor a pre-existing
  // checkout can be selected. Git receives the read credential for this fetch alone.
  try {
    git(root, fetchRevision(execution_sha), tokenConfiguration({ address, token: access.token }));
    // The ephemeral launcher's detached SHA need not have a tracking ref.
    git(root, ['update-ref', '--no-deref', 'refs/remotes/origin/main', launcher]);
    git(root, ['worktree', 'add', '-q', '-b', 'step/' + step, worktree, execution_sha]);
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
  await verifyBuildDispatch(decision, loopDependencies(process));
  // A Build lasts hours, and others merge meanwhile. The Gate judges the candidate against the commit of this launcher;
  // the pull request is then judged against the main of its day. Only a main that lost this commit stops the Build.
  const main = await forge.branchHead('main');
  const descends = asksDescent(launcher, main) && (await forge.descends(launcher, main));
  if (!holdsLauncher(provedIn('delivery'), launcherFacts(launcher, main, descends)))
    throw Error('BUILD_DESTINATION_MOVED');
  productionIssuers.approve(plan.approval);
  const specimens = productionIssuers.proof(request);
  // The first pass of the Build: a pass it refuses is followed by another, admitted from it (build-passes.mjs).
  const receipt = productionIssuers.step({ ...request, specimens });
  return { step, base: step, pass: 1, parent: execution_sha, worktree, folder, ...receipt };
}
