import './require-run.mjs';
import { hash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseStepPolicy, readPlanningPolicy, requireLocalDocker } from '@architect-os/sandbox';
import { preflightStepPolicy } from '../tools/plan/src/infrastructure/admission.ts';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { readBoundedFile, readPrivateText } from '@architect-os/sandbox/private-text';
import { insideOrUnreadable } from '../packages/sandbox/dist/src/planning-target.js';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import producer from '../tools/define/producer.json' with { type: 'json' };
import { planSpecCommand } from '../tools/define/src/plan-spec-command.ts';
import { productionCodeGraph, runPlan } from '../tools/plan/src/main.ts';
import { planningDirectory, withPendingPlanReview } from '../tools/define/src/planning.ts';
import { specificationPage, planPage } from '../tools/plan/src/local-pages.ts';
import { observeCommit } from './hosted-grounding.mjs';

const launcher = resolve(import.meta.dirname, '..');
const invalid = 'SPEC_GROUNDING_INVALID';

function checkProducer(root, bundle) {
  try {
    if (bundle !== producer.files['mcp-server/index.js'].sha256) throw Error();
    for (const [file, pin] of Object.entries(producer.files)) {
      const path = join(root, file);
      if (realpathSync(path) !== path) throw Error();
      const bytes = readBoundedFile(path, pin.bytes, invalid, (stat) => stat.size === pin.bytes);
      if (hash('sha256', bytes) !== pin.sha256) throw Error();
    }
  } catch {
    throw Error('SPEC_PRODUCER_MISMATCH');
  }
}

// npm --prefix runs in the trusted launcher. INIT_CWD is the worktree chosen by the operator.
export function workstationGrounding(binary, policyFile, cwd) {
  return (config, specRoot) => {
    const target = config.policy_source;
    if (!target || !config.intent_source || !config.prd_context) throw Error('SPEC_DEFINE_INPUT_REQUIRED');
    if (config.drafter.route.provider === 'openai') {
      try {
        requireLocalDocker(process.env.ARCHITECT_OS_RUNTIME_ROOT);
      } catch (error) {
        if (error.message === 'ADMIT_LOCAL_DOCKER_PLATFORM_UNSUPPORTED')
          throw Error('SPEC_LOCAL_DOCKER_PLATFORM_UNSUPPORTED');
        if (error.message === 'ADMIT_LOCAL_DOCKER_IMAGE_REQUIRED')
          throw Error('SPEC_LOCAL_DOCKER_IMAGE_REQUIRED');
        throw Error('SPEC_LOCAL_DOCKER_REQUIRED');
      }
    }
    const root = realpathSync.native(cwd);
    const git = (...args) =>
      hostGit('grounding', root, ['rev-parse', ...args], machineIndependentGitEnvironment(), 60_000)
        .toString()
        .trim();
    if (target.worktree !== root || git('--show-toplevel') !== root)
      throw Error('SPEC_GROUNDING_WORKTREE_MISMATCH');
    if (
      ![launcher, specRoot, binary, policyFile, config.intent_source.path].every(
        (file) => isAbsolute(file) && !insideOrUnreadable(file, root),
      )
    )
      throw Error('SPEC_GROUNDING_SOURCE_UNSAFE');
    const commit = git('HEAD');
    const readPolicy = () => readPrivateText(policyFile, process.getuid(), invalid);
    const source = readPolicy();
    const policy = JSON.parse(source);
    const check = () => {
      checkProducer(specRoot, config.bundle_sha256);
      if (git('HEAD') !== commit) throw Error('SPEC_GROUNDING_CHANGED');
      if (
        readPolicy() !== source ||
        !isDeepStrictEqual(readPlanningPolicy(target.path, root).proof, target.proof)
      )
        throw Error('SPEC_POLICY_CHANGED');
    };
    check();
    return {
      policy,
      pages: { specificationPage, planPage },
      check,
      async observe(feature) {
        const graph = await productionCodeGraph(
          binary,
          join(launcher, 'tools/runtime/codebase-pins'),
          launcher,
        );
        const packet = await observeCommit(root, dirname(policyFile), commit, graph, () => feature);
        if (packet.commit !== commit || packet.tree !== git('HEAD^{tree}'))
          throw Error('SPEC_GROUNDING_CHANGED');
        return packet;
      },
    };
  };
}

// The review session lives only in this launcher. A CLI argument selects the channel, never a decision.
export async function planWithPulls(
  proc,
  ground,
  reviews,
  token,
  execute = planSpecCommand,
  approve = (command) => withPendingPlanReview(proc.argv[3], () => runPlan(command)),
) {
  try {
    return await reviewedPlan(proc, ground, await reviews, token, execute, approve);
  } catch (error) {
    const message = error instanceof Error ? error.message : undefined;
    const code = message === 'LOCAL_STAGE_INVALID' ? 'SPEC_LOCAL_STAGE_INVALID' : message;
    // The producer releases its lease before the Plan review. Reacquiring it can fail
    // outside both command handlers. Only public refusal codes may cross here.
    const named = [
      'RUNTIME_ENTRY_REQUIRED',
      'SPEC_SESSION_INVALID',
      'SPEC_REVIEW_PULL_REFUSED',
      'SPEC_JOURNAL_IN_USE',
      'SPEC_JOURNAL_LEASE_INVALID',
      'SPEC_JOURNAL_FILE_UNSAFE',
      'SPEC_JOURNAL_DIRECTORY_UNSAFE',
      'SPEC_JOURNAL_INSIDE_CHECKOUT',
      'SPEC_JOURNAL_PLATFORM_UNSUPPORTED',
      'SPEC_LOCAL_STAGE_INVALID',
    ].includes(code);
    proc.stderr.write(`architect-os plan:spec: ${named ? code : 'SPEC_PLANNING_FAILED'}\n`);
    return named ? 2 : 3;
  }
}

async function reviewedPlan(proc, ground, reviews, token, execute, approve) {
  let reviewPull;
  let step;
  const result = await execute({ ...proc, stdin: undefined, stdout: { write() {} } }, (config, root) => {
    if (config.drafter.route.provider !== 'openai') throw Error('SPEC_INTENT_PROVIDER_MISMATCH');
    const binding = ground(config, root);
    step = config.plan_step;
    reviewPull = reviews(config, token, process.env.ARCHITECT_OS_RUNTIME_ROOT, binding.policy);
    return { ...binding, reviewPull };
  });
  if (result !== 0) return result;
  if (!reviewPull) throw Error('SPEC_REVIEW_PULL_REFUSED');
  const home = planningDirectory(proc.argv[3]);
  const files = ['define.json', 'reviewed-plan.json', 'grounded-policy.json'].map((name) => join(home, name));
  const code = await approve({
    argv: [proc.execPath, 'plan', 'approve', ...files],
    stdout: { write() {} },
    stderr: proc.stderr,
    reviewPull,
  });
  if (code === 0)
    proc.stdout.write(
      JSON.stringify({
        status: 'approved',
        step,
        define: files[0],
        reviewed_plan: files[1],
        policy: files[2],
      }) + '\n',
    );
  return code;
}

async function loadReviews(resumeReviewed) {
  const { workstationReviews } = await import('./local-review-pulls.mjs');
  return (config, credential, runtime, policy) => {
    // A saved request can outlive an image or its native evidence. Check again before even the first PR.
    try {
      preflightStepPolicy(parseStepPolicy(policy.step));
    } catch {
      throw Error('SPEC_LOCAL_QUALIFICATION_REQUIRED');
    }
    return workstationReviews(config, credential, runtime, fetch, resumeReviewed);
  };
}

if (import.meta.main) {
  const [session, specRoot, request, binary, policy, ...extra] = process.argv.slice(2);
  const resumeReviewed = extra.length === 2 && extra[1] === '--resume-reviewed';
  const pulls = extra[0] === '--review-pulls' && (extra.length === 1 || resumeReviewed);
  if (
    !session ||
    !specRoot ||
    !request ||
    !binary ||
    !policy ||
    (extra.length && !pulls) ||
    !process.env.INIT_CWD
  ) {
    console.error(
      'usage: plan:grounded <session> <spec-root> <request.json> <codebase-binary> <policy.json> [--review-pulls [--resume-reviewed]]',
    );
    process.exitCode = 2;
  } else {
    const proc = {
      argv: [...process.argv.slice(0, 2), 'start', session, specRoot, request],
      execPath: process.execPath,
      stdin: process.stdin,
      stdout: process.stdout,
      stderr: process.stderr,
    };
    const ground = workstationGrounding(binary, policy, process.env.INIT_CWD);
    if (pulls) {
      const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
      delete process.env.GH_TOKEN;
      delete process.env.GITHUB_TOKEN;
      process.exitCode = await planWithPulls(
        proc,
        (config, root) => ({ ...ground(config, root), resumeReviewed }),
        loadReviews(resumeReviewed),
        token,
      );
    } else process.exitCode = await planSpecCommand(proc, ground);
  }
}
