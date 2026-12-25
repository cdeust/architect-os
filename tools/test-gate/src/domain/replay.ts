import type { CucumberRun } from './run.js';
import type { ReadFailure } from './violation.js';

// What a run of cucumber-js says of the code it ran on. The mutation tool names the mutants and the scenarios that ran
// them, and gives no verdict: the gate puts each mutant in the tree itself, runs its scenarios with cucumber-js directly
// (none of the tool's runner or instrumentation) and concludes (finding.ts). A detection needs a control of its own: the
// same scenarios pass cleanly on the original after they failed on the mutant, so a broken test command, which fails on
// the original and the mutant alike, never makes one.

/** One run of cucumber-js. */
export interface RunResult {
  readonly run: CucumberRun | ReadFailure;
  /** The run was stopped at its time limit. */
  readonly timedOut: boolean;
  readonly incomplete?: true;
  readonly badExit?: true;
  /** A completed test identity differs from the explicit selection. This cannot confirm a kill. */
  readonly selectionFailure?: string;
}

const PASSED = 'PASSED';
const FAILED = 'FAILED';

/**
 * The scenarios a complete, admitted run proves to have failed, among those it began, in their order: one of their steps
 * failed, and no hook did. None when the run does not say so: one that was stopped, or that broke, names no scenario.
 */
export function failedScenarios(result: RunResult, begun: readonly string[]): string[] {
  const { run } = result;
  if (
    result.timedOut ||
    result.incomplete ||
    result.selectionFailure ||
    'failure' in run ||
    run.runHooks.some(({ status }) => status !== PASSED)
  )
    return [];
  const found: string[] = [];
  for (const [index, pickle] of run.pickles.entries()) {
    const attempt = pickle.attempts[0];
    if (pickle.attempts.length !== 1 || attempt?.attempt !== 0 || attempt.willBeRetried !== false) continue;
    if (attempt.steps.some(({ name, status }) => name.startsWith('hook ') && status !== PASSED)) continue;
    if (attempt.steps.find(({ status }) => status !== PASSED)?.status === FAILED)
      found.push(begun[index] as string);
  }
  return found;
}

/** A scenario that a run began, as its report tells it, which has each one from its beginning (`runReplayCucumber`). */
export interface Begun<Location = string> {
  readonly location: Location;
  /** Whether each of its steps PASSED, its hooks among them. Null when it never came to its end. */
  readonly passed: boolean | null;
}

/**
 * The scenario a run went wrong in, when its report shows one: the one that never came to its end, or else the first
 * that came to it without passing. Undefined when each scenario it began ended and passed. A hook of the whole run that
 * failed, a process that never ends or a stop between two scenarios is in none of them, whichever was the last.
 */
export const brokeIn = (begun: readonly Begun[]): string | undefined =>
  (begun.find(({ passed }) => passed === null) ?? begun.find(({ passed }) => !passed))?.location;

/**
 * The scenario up to which a run is played again: the first of `failed`, or else the one it went wrong in, or else the
 * last it began. That last one orders the work and says nothing of the run. Undefined when it began none.
 */
export const stopOf = (begun: readonly Begun[], failed: readonly string[]): string | undefined =>
  failed[0] ?? brokeIn(begun) ?? begun.at(-1)?.location;

/**
 * Why a run of `expected` scenarios is not a clean pass, or null when it is one: every scenario ran once, every
 * step and run hook PASSED, before its limit. `failed`: the run is complete and every scenario that did not pass has
 * a FAILED step, an assertion or a throw; `broken`: anything else (a limit, no report, a missing scenario, a hook, an
 * undefined step), which a broken environment produces as well as a mutant.
 */
export function defectOf(
  result: RunResult,
  expected: number,
): { readonly failed: boolean; readonly why: string } | null {
  const broken = (why: string) => ({ failed: false, why });
  if (result.selectionFailure !== undefined) return broken(result.selectionFailure);
  if (result.timedOut) return broken('délai dépassé');
  if ('failure' in result.run) return broken(result.run.failure);
  const hook = result.run.runHooks.find((h) => h.status !== PASSED);
  if (hook !== undefined) return broken(`${hook.name} : ${hook.status}`);
  const failing: string[] = [];
  let failed = true;
  for (const pickle of result.run.pickles) {
    if (pickle.attempts.length !== 1) return broken(`${pickle.id} : ${pickle.attempts.length} tentatives`);
    const attempt = pickle.attempts[0];
    if (attempt?.attempt !== 0 || attempt.willBeRetried !== false)
      return broken(pickle.id + ' : tentative non terminée ou répétée');
    if (pickle.pickleSteps === 0) return broken(pickle.id + ' : scénario sans step');
    const step = pickle.attempts.flatMap((attempt) => attempt.steps).find((s) => s.status !== PASSED);
    if (step === undefined) continue;
    failing.push(`${pickle.id} : ${step.status}`);
    failed &&= step.status === FAILED;
  }
  const ran = result.run.pickles.length;
  if (ran !== expected) return broken(`${ran} scénario(s) exécuté(s) sur ${expected}`);
  if (result.incomplete) return broken('rapport Cucumber sans fin de run');
  if (failing.length > 0) return { failed, why: failing.join(', ') };
  return result.badExit ? broken('Cucumber a échoué sans step en échec') : null;
}
