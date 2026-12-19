// The gates of the work branch of the root scenarios of admission and Step (journal §333): `plan:spec` and
// `plan approve` commit the accepted intent, its `spec.md` and the approved `plan.md` on `step/<step>`, each with its
// receipt in the authority of the scenario home; and what planning recorded there, which no admission wrote. The
// delivery of a third party checks the same gates end to end.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { repoOf } from '../../packages/sandbox/features/steps/runner.js';
import { commitStage } from '../../packages/sandbox/src/stage-commit.js';
import { hostStageGate } from '../../packages/sandbox/src/stage-issuer.js';
import { commitGates, planOf } from '../../tools/plan/features/steps/gated-worktree.js';
import type { ArchitectWorld } from '../support/world.js';

/**
 * The work branch of the scenario's worktree, the one admission and Step judge: `step/<step>`, with the gates of the
 * materialized Plan in `folder`, its accepted intent, its `spec.md` and its `plan.md`, committed once per scenario.
 */
export function gateScenarioWorktree(world: ArchitectWorld, folder: string): void {
  if (world.state['gatedWorktree'] === true) return;
  world.state['gatedWorktree'] = true;
  const series = (world.state['planManifest'] as { step: string }).step;
  const { worktree } = repoOf(world);
  gitInFixture(worktree, ['switch', '-q', '-c', `step/${series}`]);
  commitGates(worktree, series, ['intent', 'spec'], readFileSync(join(folder, 'spec.md'), 'utf8'));
  commitStage(hostStageGate(worktree), {
    series,
    stage: 'plan',
    bytes: readFileSync(join(folder, 'plan.md')),
    seconds: 1_794_994_200,
  });
}

/** The materialized Plan folder of the scenario and its worktree, whose gates hold: only admission can be missing. */
export function gatedScenario(world: ArchitectWorld): { folder: string; worktree: string } {
  const folder = world.state['planFolder'] as string;
  gateScenarioWorktree(world, folder);
  return { folder, worktree: repoOf(world).worktree };
}

/**
 * The names of an authority directory no admission wrote: the approval `plan approve` recorded (journal, §172) and the
 * receipts of the gates (journal §333) are what planning recorded before.
 */
export const admissionReceipts = (names: readonly string[]): string[] =>
  names.filter((name) => !name.startsWith('approval.') && !name.startsWith('stage.'));

/** The paths of the home of a scenario, without the receipts of the gates of its work branches. */
export const withoutGateReceipts = (paths: readonly string[]): string[] =>
  paths.filter((path) => !/^\.config\/architect-os\/step-admission\/stage\.[a-f0-9]{40}\.json$/.test(path));

/** `plan approve` of `sources` on `worktree`, once `plan:spec` committed the gates of the intent and of the specification. */
export function gatedApproval(worktree: string, series: string, sources: readonly string[]): string[] {
  commitGates(worktree, series, ['intent', 'spec'], planOf(sources)!.spec);
  return ['approve', ...sources, '--worktree', worktree];
}

/**
 * What the host asks of Spec #494, which pauses on the acceptance of its Define: the host reads the Define, the operator
 * accepts the specification, and only then is the Plan served.
 */
export const PAUSED_SPEC_CALLS = [
  'start_pipeline',
  'action',
  'define_handoff_v1',
  'submit_action_result',
  'action',
  'define_handoff_v1',
  'reviewed_plan_v1',
];

/**
 * The approvals in the authority directory at `authority`, beside the receipts of the three gates of the work branch,
 * which planning recorded before them.
 */
export function approvalsIn(authority: string): string[] {
  const names = readdirSync(authority);
  assert.equal(names.filter((name) => name.startsWith('stage.')).length, 3);
  return names.filter((name) => !name.startsWith('stage.'));
}

/**
 * The specification and the Plan a pass committed (`at`) are those accepted at their gates: the record binds the bytes
 * whose SHA-256 the host's receipt of each gate of the series `delivery` holds, in the authority of `home`.
 */
export function assertAcceptedAtGates(
  home: string,
  inputs: Readonly<Record<string, string>>,
  at: Committed,
): void {
  const authority = join(home, '.config', 'architect-os', 'step-admission');
  const receipts = readdirSync(authority)
    .filter((name) => /^stage\.[0-9a-f]{40}\.json$/.test(name))
    .map((name) => JSON.parse(readFileSync(join(authority, name), 'utf8')) as Record<string, string>)
    .filter(({ series }) => series === 'delivery');
  for (const [stage, file] of [
    ['spec', 'spec.md'],
    ['plan', 'plan.md'],
  ] as const) {
    const [receipt, ...others] = receipts.filter((each) => each.stage === stage);
    assert.deepEqual(others, []);
    assert.equal(inputs[file], receipt!.sha256);
    assert.equal(createHash('sha256').update(at(file)).digest('hex'), receipt!.sha256);
  }
}
type Committed = (file: string) => string;
