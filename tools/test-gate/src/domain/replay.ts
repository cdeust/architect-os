import type { CucumberRun } from './run.js';
import type { ReadFailure } from './violation.js';

// What a run of cucumber-js says of the code it ran on. The mutation tool names the mutants and the scenarios that ran
// them, and gives no verdict: the gate puts each mutant in the tree itself, runs its scenarios with cucumber-js directly
// (none of the tool's runner or instrumentation) and concludes (finding.ts). A detection needs a control: the same
// scenarios pass cleanly on the original, so a broken test command, which fails on the original and the mutant alike,
// never makes one.

/** A mutant as its inventory gives it: what it replaces in the source, positions from one, the end exclusive. */
export interface Replacement {
  readonly start: { readonly line: number; readonly column: number };
  readonly end: { readonly line: number; readonly column: number };
  readonly mutatorName: string;
  readonly replacement: string;
}

/** Offset in `source` of a position (line and column from one). */
function offsetOf(source: string, { line, column }: Replacement['start']): number {
  const lines = source.split('\n');
  return lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0) + column - 1;
}

/** The file with the mutant applied: the text between start and end (exclusive) replaced. */
export function mutatedSource(source: string, mutant: Replacement): string {
  // Stryker replaces a logical-expression AST node. Preserve its grouping when the gate replaces text.
  const replacement =
    mutant.mutatorName === 'LogicalOperator' ? '(' + mutant.replacement + ')' : mutant.replacement;
  return (
    source.slice(0, offsetOf(source, mutant.start)) + replacement + source.slice(offsetOf(source, mutant.end))
  );
}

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

export interface FailureWitness {
  readonly location: string;
  readonly pickle: string;
  readonly step: number;
  readonly name: string;
}

const isGherkinStep = ({ name }: { name: string }) => name.startsWith('step « ');

/** Messages distinguish Gherkin steps from hooks. A candidate is useful only with a complete, admitted run. */
export function failureWitness(
  result: RunResult,
  locations: readonly (string | null)[],
): FailureWitness | undefined {
  const { run } = result;
  if (
    result.timedOut ||
    result.incomplete ||
    result.selectionFailure ||
    'failure' in run ||
    run.runHooks.some(({ status }) => status !== PASSED)
  )
    return undefined;
  for (const [index, pickle] of run.pickles.entries()) {
    const attempt = pickle.attempts[0];
    const location = locations[index];
    if (
      !location ||
      pickle.attempts.length !== 1 ||
      attempt?.attempt !== 0 ||
      attempt.willBeRetried !== false
    )
      continue;
    if (attempt.steps.some(({ name, status }) => name.startsWith('hook ') && status !== PASSED)) continue;
    const failed = attempt.steps.findIndex(({ status }) => status !== PASSED);
    const outcome = attempt.steps[failed];
    if (outcome?.status !== FAILED || !isGherkinStep(outcome)) continue;
    const step = attempt.steps.slice(0, failed).filter(isGherkinStep).length;
    return { location, pickle: pickle.id, step, name: outcome.name };
  }
  return undefined;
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
