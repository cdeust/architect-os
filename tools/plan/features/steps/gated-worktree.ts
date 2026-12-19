// The work branch a Plan is approved on (journal §333): a linked worktree at `<repo>/.claude/worktrees/w`, on
// `step/<step>`, where the host has committed the accepted intent and the accepted specification by its own gates, with
// their receipts in the host authority directory of the scenario (`hostStageGate`, as `plan:spec` does). `plan approve`
// then commits `plan.md` above them, with its own receipt.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After } from '@cucumber/cucumber';
import { SPEC_DOCUMENT, type PlanForm } from '@architect-os/contracts';
import { commitStage, isStepName, stagePath, stageSubject, type Stage } from '@architect-os/sandbox';
import { hostStageGate } from '@architect-os/sandbox/stage-issuer';
import { stepAdmissionAuthority } from '@architect-os/sandbox/step-admission';
import { preparePlan } from '../../src/application/prepare.js';
import { runPlan } from '../../src/main.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';
import { gitInFixture } from '../../../../packages/sandbox/features/git-fixture.js';

const made: string[] = [];
const approvals = new Map<string, string>();

After(function () {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true });
  approvals.clear();
});

/** Git for the fixture alone, with a fixed identity and no signing: the gates themselves go through the host's port. */
export function fixtureGit(cwd: string, args: readonly string[]): string {
  return gitInFixture(cwd, [
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgsign=false',
    ...args,
  ]).trim();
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
  commitGates(worktree, series, work.gates, work.spec);
  return worktree;
}

/**
 * What `plan:spec` commits on the work branch of `worktree` before `plan approve`, by the host's gate: the accepted
 * intent, then the accepted `spec` when `gates` names it, each with its receipt in the authority of the scenario home.
 */
export function commitGates(worktree: string, series: string, gates: readonly Stage[], spec: string): void {
  const texts: Record<Stage, string> = { intent: 'Keep the order of a Set.\n', spec, plan: '' };
  // The receipts go to the authority of the scenario's home (authority-home.ts), never to that of the account.
  assert.ok(
    stepAdmissionAuthority().startsWith(realpathSync(tmpdir())),
    'the scenario has no home of its own',
  );
  const gate = hostStageGate(worktree);
  for (const stage of gates)
    commitStage(gate, { series, stage, bytes: Buffer.from(texts[stage]), seconds: 1_794_994_200 });
}

/** The step and the `spec.md` of a Plan, as `plan approve` will lay them out; `undefined` for sources it refuses. */
export function planOf(sources: readonly string[], form: () => PlanForm = loadPlanForm) {
  try {
    const [define, proposal, policy] = sources.map((path) => readFileSync(path, 'utf8')) as [
      string,
      string,
      string,
    ];
    const draft = preparePlan({ define, proposal, policy }, readStepInputs(policy), form());
    return { step: draft.manifest.step, spec: draft.files[SPEC_DOCUMENT] ?? '' };
  } catch {
    return undefined;
  }
}

/** The worktree `withGatedWorktree` gave the approval of these sources in this scenario. */
export function approvedWorktree(define: string, proposal: string, policy: string): string {
  const worktree = approvals.get([define, proposal, policy].join('\0'));
  if (worktree === undefined) throw new Error('no approval ran on these sources');
  return worktree;
}

/**
 * `plan approve <define> <proposal> <policy>` given the worktree of its Plan: the gates of the intent and of the
 * specification committed on `step/<step>`, one worktree per Plan in a scenario, so that a second approval finds its
 * own. Sources `plan` refuses get a worktree with no gate: the refusal of the sources comes first.
 */
export function withGatedWorktree(
  args: readonly string[],
  form: () => PlanForm = loadPlanForm,
): readonly string[] {
  if (args[0] !== 'approve' || args.length !== 4) return args;
  const key = args.slice(1).join('\0');
  let worktree = approvals.get(key);
  if (worktree === undefined) {
    const plan = planOf(args.slice(1), form);
    worktree =
      plan && isStepName(plan.step)
        ? workBranchWorktree(plan.step, {
            branch: `step/${plan.step}`,
            gates: ['intent', 'spec'],
            spec: plan.spec,
          })
        : workBranchWorktree('fixture', { branch: 'step/fixture', gates: [], spec: '' });
    approvals.set(key, worktree);
  }
  return [...args, '--worktree', worktree];
}

/** `runPlan` with the worktree of its Plan given to an approval (`withGatedWorktree`). */
export const runGatedPlan: typeof runPlan = (proc, ...rest) =>
  runPlan({ ...proc, argv: [...proc.argv.slice(0, 2), ...withGatedWorktree(proc.argv.slice(2))] }, ...rest);

/** What a work branch the gate of the Plan refuses has in place of the accepted one (journal §333). */
const DEFECTS: Record<string, (accepted: WorkBranch) => WorkBranch> = {
  'another branch at its head': (accepted) => accepted,
  'no gate': (accepted) => ({ ...accepted, gates: [] }),
  'no gate of the specification': (accepted) => ({ ...accepted, gates: ['intent'] }),
  'the specification before the intent': (accepted) => ({ ...accepted, gates: [] }),
  'another specification accepted': (accepted) => ({ ...accepted, spec: 'Another specification.\n' }),
};

/**
 * The work branch the next `plan approve` of these sources finds: the accepted one but for `defect`. The branch of
 * another step at its head is checked out above the gates; a specification before the intent is a commit under the
 * subject of the gate, written by the fixture, as a session would forge it, with no intent below it.
 */
export function defectiveWorkBranch(sources: readonly string[], defect: string): void {
  const plan = planOf(sources);
  const change = DEFECTS[defect];
  assert.ok(plan && change, defect);
  const worktree = workBranchWorktree(
    plan.step,
    change({ branch: `step/${plan.step}`, gates: ['intent', 'spec'], spec: plan.spec }),
  );
  if (defect === 'another branch at its head') fixtureGit(worktree, ['checkout', '-q', '-b', 'step/other']);
  if (defect === 'the specification before the intent') {
    mkdirSync(join(worktree, 'steps', plan.step), { recursive: true });
    writeFileSync(join(worktree, stagePath(plan.step, 'spec')), plan.spec);
    fixtureGit(worktree, ['add', '-A']);
    fixtureGit(worktree, ['commit', '-q', '-m', stageSubject('spec', plan.step)]);
  }
  approvals.set(sources.join('\0'), worktree);
}
