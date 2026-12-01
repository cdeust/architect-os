import { canaryViolations, type Canary } from './canary.js';
import { countRule, type BaseInput, type Count } from './count.js';
import type { DebtInput } from './debt.js';
import { judgeMutation, type MutationJudgement, type MutationReport, type Perimeter } from './mutation.js';
import {
  duplicateIdentities,
  outcomeViolations,
  setViolations,
  type CucumberRun,
  type StaticSet,
} from './run.js';
import { replayViolations, type ReplayRecord } from './replay.js';
import type { ReadFailure, Violation } from './violation.js';

/** The destination the first parent was taken from (src/domain/destination.ts): what the proof is worth against. */
export interface JudgedDestination {
  readonly reference: string;
  readonly commit: string | null;
  /** Commits between the first parent judged and the head. */
  readonly commits: number;
}

export interface GateInputs {
  readonly job: string;
  readonly head: string;
  readonly firstParent: string | null;
  readonly destination: JudgedDestination;
  readonly staticNow: StaticSet;
  readonly staticParent: readonly string[];
  readonly run: CucumberRun | ReadFailure;
  readonly base: BaseInput;
  /** Rule 8 (src/domain/sealed.ts): the sealed files the first parent records and the working tree changed. */
  readonly sealed: readonly Violation[];
  /** null when the job runs no mutation. */
  readonly mutation: {
    readonly perimeter: Perimeter;
    readonly report: MutationReport | ReadFailure;
    readonly debt: DebtInput;
    /** Rule 7: the canary of gate.json, the replay record, the SHA-256 of the mutation report text. */
    readonly control: {
      readonly canary: Canary | null;
      /** null when gate.json declares no replay; `record` null when the file is absent. */
      readonly replay: { readonly record: ReplayRecord | ReadFailure | null } | null;
      /** null when the mutation report is absent. */
      readonly reportHash: string | null;
    } | null;
  } | null;
}

/** Rule 7, when gate.json declares it: the canary, then the replay of the perimeter and canary verdicts. */
function controlViolations(
  mutation: NonNullable<GateInputs['mutation']>,
  judgement: MutationJudgement,
): Violation[] {
  const { control, report } = mutation;
  if (control === null) return [];
  if ('failure' in report) return [{ rule: 7, text: 'rapport de mutation illisible : ni canari ni rejeu' }];
  const { canary } = control;
  const canaryMutants = [...report.files]
    .filter(([file]) => file === canary?.file)
    .flatMap(([file, result]) => result.mutants.map((mutant) => ({ file, mutant })));
  return [
    ...(canary === null ? [] : canaryViolations(canary, report)),
    ...(control.replay === null
      ? []
      : replayViolations(
          [...canaryMutants, ...judgement.mutants.filter(({ file }) => file !== canary?.file)],
          control.replay.record,
          // A readable report has a text, hence a hash.
          control.reportHash as string,
        )),
  ];
}

export interface Verdict {
  readonly job: string;
  readonly head: string;
  readonly firstParent: string | null;
  readonly destination: JudgedDestination;
  readonly green: boolean;
  /** Identity texts of the executed pickles. */
  readonly executed: readonly string[];
  readonly staticCount: number;
  readonly count: Count;
  readonly mutation: MutationJudgement | null;
  /** Every violation, in rule order. */
  readonly violations: readonly Violation[];
}

/** Green if and only if every rule holds. Reads the report's pickles, never its exit code nor its `success`. */
export function evaluate(inputs: GateInputs): Verdict {
  const run = 'failure' in inputs.run ? { pickles: [], runHooks: [] } : inputs.run;
  const readFailure: Violation[] =
    'failure' in inputs.run ? [{ rule: 2, text: `rapport Cucumber illisible : ${inputs.run.failure}` }] : [];
  const executed = run.pickles.map((pickle) => pickle.id);
  const count = countRule({
    job: inputs.job,
    firstParent: inputs.firstParent,
    now: inputs.staticNow.ids,
    parent: inputs.staticParent,
    executed: executed.length,
    base: inputs.base,
  });
  let mutation: MutationJudgement | null = null;
  let control: Violation[] = [];
  if (inputs.mutation !== null) {
    mutation = judgeMutation(inputs.mutation.perimeter, inputs.mutation.report, inputs.mutation.debt);
    control = controlViolations(inputs.mutation, mutation);
  }
  const violations = [
    ...duplicateIdentities(inputs.staticNow),
    ...readFailure,
    ...outcomeViolations(run),
    ...setViolations(executed, inputs.staticNow),
    ...count.violations,
    ...(mutation?.violations ?? []),
    ...control,
    ...inputs.sealed,
  ];
  return {
    job: inputs.job,
    head: inputs.head,
    firstParent: inputs.firstParent,
    destination: inputs.destination,
    green: violations.length === 0,
    executed,
    staticCount: inputs.staticNow.ids.length,
    count,
    mutation,
    violations,
  };
}
