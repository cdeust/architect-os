// The work branch a Plan is approved on (journal §333): a linked worktree on `step/<step>`, where the host has
// committed the accepted intent and the accepted specification by its own gates, with their receipts in the host
// authority directory of the scenario (as `plan:spec` does). `plan approve` then commits `plan.md` above them, with its
// own receipt. Where git is not what a scenario judges, the branch is held in memory (`InMemoryStageRepository`, whose
// contract against git `stage-commit.feature` proves) and handed to `plan` by its issuers (`gatedIssuers`); the
// receipts still go through the writer of the host. Where a scenario judges what git does, the branch is a real one, a
// copy of the repository built once per process for its shape (gated-template.ts).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After } from '@cucumber/cucumber';
import { SPEC_DOCUMENT, type PlanForm } from '@architect-os/contracts';
import {
  commitStage,
  gitStageRepository,
  InMemoryStageRepository,
  isStepName,
  stagePath,
  stageSubject,
  type Stage,
  type StageGate,
} from '@architect-os/sandbox';
import { hostStageAuthority, hostStageGate } from '@architect-os/sandbox/stage-issuer';
import { stepAdmissionAuthority } from '@architect-os/sandbox/step-admission';
import { preparePlan } from '../../src/application/prepare.js';
import { runPlan } from '../../src/main.js';
import { productionIssuers, type AdmissionIssuers } from '../../src/infrastructure/admission.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';
import { gitInFixture } from '../../../../packages/sandbox/features/git-fixture.js';
import { gatedRepository, recordReceipts } from '../../../../packages/sandbox/features/gated-template.js';

const made: string[] = [];
const approvals = new Map<string, string>();
/** The work branches held in memory, by the path of their worktree. */
const inMemory = new Map<string, StageGate>();

After(function () {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true });
  approvals.clear();
  inMemory.clear();
});

/**
 * The issuers of production, but for the work branch of a worktree held in memory, which `plan approve` opens from
 * here. Every other worktree is opened by the issuer of production, on git.
 */
export const gatedIssuers: AdmissionIssuers = {
  ...productionIssuers,
  stages: (worktree) => inMemory.get(worktree) ?? productionIssuers.stages(worktree),
};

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

/** A folder for a worktree, removed after the scenario. */
function scenarioFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'aos-approve-')));
  made.push(folder);
  return folder;
}

/**
 * The gates `gates` of `series` committed on the branch of `gate`: the accepted intent, then the accepted `spec` when
 * `gates` names it.
 */
function commitGatesOn(gate: StageGate, series: string, gates: readonly Stage[], spec: string): void {
  const texts: Record<Stage, string> = { intent: 'Keep the order of a Set.\n', spec, plan: '' };
  for (const stage of gates)
    commitStage(gate, { series, stage, bytes: Buffer.from(texts[stage]), seconds: 1_794_994_200 });
}

/** The receipts go to the authority of the scenario's home (authority-home.ts), never to that of the account. */
function requireScenarioHome(): void {
  assert.ok(
    stepAdmissionAuthority().startsWith(realpathSync(tmpdir())),
    'the scenario has no home of its own',
  );
}

/** The writer of the receipts of the gates of `worktree`, in the authority of the scenario's home. */
function scenarioReceipts(worktree: string) {
  requireScenarioHome();
  return hostStageAuthority(worktree);
}

/** A work branch held in memory, its worktree an empty folder the receipts are judged apart from. */
function memoryWorkBranch(series: string, work: WorkBranch): string {
  const worktree = scenarioFolder();
  const repository = new InMemoryStageRepository(work.branch, { 'README.md': 'target\n' });
  const gate = { repository, receipts: scenarioReceipts(worktree) };
  commitGatesOn(gate, series, work.gates, work.spec);
  inMemory.set(worktree, gate);
  return worktree;
}

/**
 * A linked worktree at `<repo>/.claude/worktrees/w` on `branch`, with `gates` committed by the host, under a folder
 * removed after the scenario: a copy of the repository built once for this shape.
 */
function gitWorkBranch(series: string, work: WorkBranch): string {
  const gated = gatedRepository(JSON.stringify([series, work]), 'aos-approve-', (root, authority) => {
    const repo = join(root, 'repo');
    mkdirSync(repo);
    fixtureGit(repo, ['init', '-q']);
    fixtureGit(repo, ['checkout', '-q', '-b', 'main']);
    writeFileSync(join(repo, 'README.md'), 'target\n');
    fixtureGit(repo, ['add', '-A']);
    fixtureGit(repo, ['commit', '-q', '-m', 'first']);
    const worktree = join(repo, '.claude', 'worktrees', 'w');
    fixtureGit(repo, ['worktree', 'add', '-q', '-b', work.branch, worktree]);
    commitGatesOn(
      { repository: gitStageRepository(() => worktree), receipts: authority },
      series,
      work.gates,
      work.spec,
    );
    return worktree;
  });
  made.push(gated.root);
  recordReceipts(gated, scenarioReceipts(gated.worktree));
  return gated.worktree;
}

/**
 * What `plan:spec` commits on the work branch of `worktree` before `plan approve`, by the host's gate: the accepted
 * intent, then the accepted `spec` when `gates` names it, each with its receipt in the authority of the scenario home.
 */
export function commitGates(worktree: string, series: string, gates: readonly Stage[], spec: string): void {
  requireScenarioHome();
  commitGatesOn(hostStageGate(worktree), series, gates, spec);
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

/** The work branch the approval of these sources ran on, as `plan approve` opened it. */
export const approvedBranch = (define: string, proposal: string, policy: string): StageGate =>
  gatedIssuers.stages(approvedWorktree(define, proposal, policy));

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
        ? memoryWorkBranch(plan.step, {
            branch: `step/${plan.step}`,
            gates: ['intent', 'spec'],
            spec: plan.spec,
          })
        : memoryWorkBranch('fixture', { branch: 'step/fixture', gates: [], spec: '' });
    approvals.set(key, worktree);
  }
  return [...args, '--worktree', worktree];
}

/** `runPlan` with the worktree of its Plan given to an approval (`withGatedWorktree`), and the issuers that open it. */
export const runGatedPlan: typeof runPlan = (proc, issuers = gatedIssuers, ...rest) =>
  runPlan(
    { ...proc, argv: [...proc.argv.slice(0, 2), ...withGatedWorktree(proc.argv.slice(2))] },
    issuers,
    ...rest,
  );

/** What a work branch the gate of the Plan refuses has in place of the accepted one (journal §333). */
const DEFECTS: Record<string, (accepted: WorkBranch) => WorkBranch> = {
  'another branch at its head': (accepted) => accepted,
  'no gate': (accepted) => ({ ...accepted, gates: [] }),
  'no gate of the specification': (accepted) => ({ ...accepted, gates: ['intent'] }),
  'the specification before the intent': (accepted) => ({ ...accepted, gates: [] }),
  'another specification accepted': (accepted) => ({ ...accepted, spec: 'Another specification.\n' }),
  'its branch without a commit': (accepted) => accepted,
  'an untracked file in its worktree': (accepted) => accepted,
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
  const worktree = gitWorkBranch(
    plan.step,
    change({ branch: `step/${plan.step}`, gates: ['intent', 'spec'], spec: plan.spec }),
  );
  if (defect === 'another branch at its head') fixtureGit(worktree, ['checkout', '-q', '-b', 'step/other']);
  // Its head names the branch of the step, which Git can no longer read.
  if (defect === 'its branch without a commit')
    fixtureGit(worktree, ['update-ref', '-d', `refs/heads/step/${plan.step}`]);
  if (defect === 'an untracked file in its worktree') writeFileSync(join(worktree, 'notes.txt'), 'notes\n');
  if (defect === 'the specification before the intent') {
    mkdirSync(join(worktree, 'steps', plan.step), { recursive: true });
    writeFileSync(join(worktree, stagePath(plan.step, 'spec')), plan.spec);
    fixtureGit(worktree, ['add', '-A']);
    fixtureGit(worktree, ['commit', '-q', '-m', stageSubject('spec', plan.step)]);
  }
  approvals.set(sources.join('\0'), worktree);
}
