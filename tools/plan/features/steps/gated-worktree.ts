// The work branch a Plan is approved on (journal §333): a linked worktree at `<repo>/.claude/worktrees/w`, on
// `step/<step>`, where the host has committed the accepted intent and the accepted specification by its own gates
// (`commitStage` over the git adapter, as `plan:spec` does). `plan approve` then commits `plan.md` above them.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After } from '@cucumber/cucumber';
import { SPEC_DOCUMENT, type PlanForm } from '@architect-os/contracts';
import { commitStage, gitStageRepository, isStepName, type Stage } from '@architect-os/sandbox';
import { preparePlan } from '../../src/application/prepare.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';

const made: string[] = [];
const approvals = new Map<string, string>();

After(function () {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true });
  approvals.clear();
});

/** Git for the fixture alone, with a fixed identity and no signing: the gates themselves go through the host's port. */
export function fixtureGit(cwd: string, args: readonly string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } },
  ).trim();
}

/** What the work branch holds before the Plan: the gates the host committed, and the `spec.md` of the second. */
export interface WorkBranch {
  readonly branch: string;
  readonly gates: readonly Stage[];
  readonly spec: string;
}

/** A linked worktree on `branch` with `gates` committed by the host, under a folder removed after the scenario. */
export function workBranchWorktree(series: string, work: WorkBranch): string {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'aos-approve-')));
  made.push(parent);
  const repo = join(parent, 'repo');
  mkdirSync(repo);
  fixtureGit(repo, ['init', '-q']);
  fixtureGit(repo, ['checkout', '-q', '-b', 'main']);
  writeFileSync(join(repo, 'README.md'), 'target\n');
  fixtureGit(repo, ['add', '-A']);
  fixtureGit(repo, ['commit', '-q', '-m', 'first']);
  const worktree = join(repo, '.claude', 'worktrees', 'w');
  fixtureGit(repo, ['worktree', 'add', '-q', '-b', work.branch, worktree]);
  const texts: Record<Stage, string> = { intent: 'Keep the order of a Set.\n', spec: work.spec, plan: '' };
  const repository = gitStageRepository(() => worktree);
  for (const stage of work.gates)
    commitStage(repository, { series, stage, bytes: Buffer.from(texts[stage]), seconds: 1_794_994_200 });
  return worktree;
}

/** The step and the `spec.md` of a Plan, as `plan approve` will lay them out; `undefined` for sources it refuses. */
export function planOf(sources: readonly string[], form: () => PlanForm = loadPlanForm) {
  try {
    const [define, proposal, policy] = sources.map((path) => readFileSync(path, 'utf8')) as [string, string, string];
    const draft = preparePlan({ define, proposal, policy }, readStepInputs(policy), form());
    return { step: draft.manifest.step, spec: draft.files[SPEC_DOCUMENT] ?? '' };
  } catch {
    return undefined;
  }
}

/**
 * `plan approve <define> <proposal> <policy>` given the worktree of its Plan: the gates of the intent and of the
 * specification committed on `step/<step>`, one worktree per Plan in a scenario, so that a second approval finds its
 * own. Sources `plan` refuses get a worktree with no gate: the refusal of the sources comes first.
 */
/** The worktree `withGatedWorktree` gave the approval of these sources in this scenario. */
export function approvedWorktree(define: string, proposal: string, policy: string): string {
  const worktree = approvals.get([define, proposal, policy].join('\0'));
  if (worktree === undefined) throw new Error('no approval ran on these sources');
  return worktree;
}

export function withGatedWorktree(args: readonly string[], form: () => PlanForm = loadPlanForm): readonly string[] {
  if (args[0] !== 'approve' || args.length !== 4) return args;
  const key = args.slice(1).join('\0');
  let worktree = approvals.get(key);
  if (worktree === undefined) {
    const plan = planOf(args.slice(1), form);
    worktree =
      plan && isStepName(plan.step)
        ? workBranchWorktree(plan.step, { branch: `step/${plan.step}`, gates: ['intent', 'spec'], spec: plan.spec })
        : workBranchWorktree('fixture', { branch: 'step/fixture', gates: [], spec: '' });
    approvals.set(key, worktree);
  }
  return [...args, '--worktree', worktree];
}
