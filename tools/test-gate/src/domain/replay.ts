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

/**
 * The scenario a run stopped at, among those it began: the first of `failed`, or else the first that did not pass, or the
 * last begun when the run has no end or no report that says more. The report has each scenario from its beginning
 * (`runReplayCucumber`), so the last begun is the one it was in, whatever stopped it. Undefined when it began none.
 */
export function stopOf(
  { run, incomplete }: RunResult,
  begun: readonly string[],
  failed: readonly string[],
): string | undefined {
  const pickles = incomplete || 'failure' in run ? [] : run.pickles;
  const at = pickles.findIndex(({ attempts }) =>
    attempts.flatMap(({ steps }) => steps).some(({ status }) => status !== PASSED),
  );
  // -1 is the last one, for `at` as for `findIndex` that found none.
  return failed[0] ?? begun.at(at);
}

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
