// What a job hands its program: the variables of its step.
import { ShapeError, demand } from '#workflow-programs/domain/refusal.js';

export type Environment = Readonly<Record<string, string | undefined>>;

export const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** Numbers that GitHub gives, one or more, as one job hands them to the next. */
const NUMBERS = /^[1-9][0-9]*(?: [1-9][0-9]*)*$/;
const NUMBER = /^[1-9][0-9]*$/;
const SHA = /^[0-9a-f]{40}$/;
/** The canonical text of a surface, as rattle/surface.py writes it. */
const SURFACE = /^\{"[ -~]+"\}$/;
const ATTEMPT = /^[1-9][0-9]{0,4}$/;

/** A variable the step must set; without it the program fails, it never waits. */
export function needed(environment: Environment, name: string): string {
  const value = environment[name];
  if (value === undefined) throw new ShapeError(`the step sets no ${name}`);
  return value;
}

/** A variable of the step, checked against its closed form: what one job wrote reaches the next as an output. */
function checked(environment: Environment, name: string, form: RegExp, refusal: string): string {
  const value = needed(environment, name);
  demand(form.test(value), refusal);
  return value;
}

export const repositoryOf = (environment: Environment): string =>
  checked(environment, 'GITHUB_REPOSITORY', REPOSITORY, 'invalid repository');

/** The pull requests that the resolver handed on, in the order of their turns. */
export const pullRequestsOf = (environment: Environment): string =>
  checked(environment, 'PR_NUMBERS', NUMBERS, 'invalid PR numbers');

/** The newest gate run that the resolver was given. */
export const newestGateOf = (environment: Environment): number =>
  Number(checked(environment, 'GATE', NUMBER, 'invalid gate run'));

export const headOf = (environment: Environment): string =>
  checked(environment, 'HEAD_SHA', SHA, 'invalid head SHA');

/** The commit of main that git merged the head into. */
export const mainOf = (environment: Environment): string =>
  checked(environment, 'MAIN_SHA', SHA, 'invalid commit of main');

/** What decides at the commit this run is of; on main as git read it; after the merge. */
export const surfacesOf = (environment: Environment) => ({
  run: checked(environment, 'RUN_SURFACE', SURFACE, 'invalid surface of this run'),
  main: checked(environment, 'MAIN_SURFACE', SURFACE, 'invalid surface of main'),
  /** Empty when the head conflicts with main. */
  merged:
    needed(environment, 'MERGED_SURFACE') &&
    checked(environment, 'MERGED_SURFACE', SURFACE, 'invalid surface of the merge'),
});

/** Whether this is a re-run: the runner numbers the attempts of a run from 1. */
export const isRerun = (environment: Environment): boolean =>
  checked(environment, 'GITHUB_RUN_ATTEMPT', ATTEMPT, 'invalid run attempt') !== '1';
