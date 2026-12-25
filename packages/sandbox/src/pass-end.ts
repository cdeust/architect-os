// How a pass ends once the checks of its change were played (docs/design/journal/452.md). A check of the launcher has three
// outcomes: nothing refuses the change (0), the change is refused (1), or the check could not tell, because of the machine
// (75). The decisions are those that `rattle/pass_end` is proved to print, read in its table: this file has the facts and
// the answers, never the rule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PKG } from './code-tool.js';
import { readsChange } from './step-file.js';
import type { StepRecord } from './step-record.js';

/** What a check says of the change, and what the host says of a pass. */
export type PassOutcome = StepRecord['outcome'];

/** What the job of a hosted Build does once a pass ended. A code of its own when it stops for a cause the pass names. */
export type Turn =
  'deliver' | 'relaunch' | 'BUILD_SESSION_NOT_SERVED' | 'BUILD_CHECK_NOT_ESTABLISHED' | 'stop';

type Decision = 'check' | 'outcome' | 'turn';
type Facts = Readonly<Record<string, boolean>>;

/**
 * The answer of `table` to a question, whose facts are in the order of its cells. The first line of a decision names them:
 * a table that asks for other facts, or that has no line for these, throws.
 */
export function answerOf(table: string, decision: Decision, facts: Facts): string {
  const lines = table.split('\n');
  const after = (start: string) => lines.find((line) => line.startsWith(start))?.slice(start.length);
  const cells = Object.values(facts).map((fact) => `${Number(fact)}\t`);
  const answer = after(`${decision}\t${cells.join('')}`);
  if (after(`${decision}\t`) !== [...Object.keys(facts), 'answer'].join('\t') || answer === undefined)
    throw Error(`rattle/tables/pass_end.tsv does not answer: ${decision}`);
  return answer;
}

const decided = (decision: Decision, facts: Facts): string =>
  answerOf(readFileSync(join(PKG, '..', '..', 'rattle/tables/pass_end.tsv'), 'utf8'), decision, facts);

/**
 * What a check says of the change, from how its program ended. Only a program of the launcher can say that it could not
 * tell: any other command is one the change can write, and is refused whatever code it ends with. One of the launcher
 * names `tree`, the one the host gave it, when it judged it: the code alone can be the one of the sandbox, which srt ends
 * with 0 when a signal stops it, and with 1 when it cannot start.
 */
export function checkOutcome(
  {
    command,
    exitCode,
    stopped,
    output,
  }: {
    readonly command: readonly string[];
    readonly exitCode: number | null;
    readonly stopped: boolean;
    readonly output: string;
  },
  tree: string,
): PassOutcome {
  const facts = {
    of_launcher: readsChange(command),
    stopped,
    answered: output.includes(tree),
    exit_0: exitCode === 0,
    exit_1: exitCode === 1,
  };
  return decided('check', facts) as PassOutcome;
}

/** The outcome of a pass, from those of its checks and from whether anything refuses it: a session, a check or a review. */
export const passOutcome = (checks: readonly PassOutcome[], refused: boolean): PassOutcome =>
  decided('outcome', { not_established: checks.includes('not_established'), refused }) as PassOutcome;

/** The exit code of Step for each outcome of a pass. 75 is EX_TEMPFAIL of sysexits.h: a temporary failure, to be played again. */
const exits = (): Readonly<Record<PassOutcome, number>> => ({ passed: 0, refused: 1, not_established: 75 });

export const exitOf = (outcome: PassOutcome): number => exits()[outcome];

/** The outcome that an exit code of Step names; `undefined` when Step could not judge the pass. */
export const outcomeOf = (exitCode: number): PassOutcome | undefined =>
  (Object.keys(exits()) as PassOutcome[]).find((outcome) => exitOf(outcome) === exitCode);

/**
 * What the job of a hosted Build does with a pass: `outcome` is what Step says of it, `unserved` whether no model answered a
 * session it needed.
 */
export const afterPass = (outcome: PassOutcome | undefined, unserved: boolean): Turn =>
  decided('turn', {
    passed: outcome === 'passed',
    refused: outcome === 'refused',
    not_established: outcome === 'not_established',
    unserved,
  }) as Turn;
