// The operator at the terminal (journal §333): the answers to Spec's questions and the gate of the specification are
// typed there, under the rules of the approval of a Plan: standard input and standard error are terminals, or the
// command refuses by name and nothing is answered, so the run can be resumed from a terminal. Every text Spec or a
// model wrote is shown with each character a person cannot see written by its code (`unseenCharacters`), so no hidden
// text reaches the operator; the host's own prompt follows it on its own line.
import type { Readable } from 'node:stream';
import { unseenCharacters } from '@architect-os/contracts';
import { readGateDecision, readTerminalLine } from '@architect-os/sandbox';
import type { Question } from '../application/operator-answers.js';

export interface IntentTerminal {
  readonly stdin?: Readable & { readonly isTTY?: boolean };
  readonly stderr: { readonly isTTY?: boolean; write(text: string): unknown };
}

/** The bound of one typed answer: a few sentences. */
export const ANSWER_MAX_BYTES = 4096;

/** A text as the operator sees it: each character of the class by its code, the line feed kept. */
export function shown(text: string): string {
  return text.replace(unseenCharacters(), (character) =>
    character === '\n' ? character : '\\u{' + character.codePointAt(0)!.toString(16) + '}',
  );
}

/** The terminal, or the refusal `code`: an answer is typed by a person, never piped by a script or a session. */
export function requireTerminal(terminal: IntentTerminal, code: string): Readable {
  if (!terminal.stdin?.isTTY || !terminal.stderr.isTTY) throw Error(code);
  return terminal.stdin;
}

/** The options of a question, numbered from 1, each with its description. */
function optionLines(question: Question): string[] {
  return (question.options ?? []).map(
    ({ label, description }, at) =>
      `${at + 1}. ${shown(label)}${description ? ' — ' + shown(description) : ''}`,
  );
}

/** What a line answers: the labels it chooses, numbers that choose nothing, or the operator's own words. */
export type Reading = { readonly selected: string[] } | 'invalid' | 'own';

/**
 * The options a line chooses: an option typed by its exact label, or by its numbers (each once, one alone for a
 * question of one choice). A line of numbers that choose no such set is `invalid`, and asked again; any other line is
 * the operator's own words.
 */
export function chosenLabels(question: Question, line: string): Reading {
  const options = question.options ?? [];
  const exact = options.find(({ label }) => label === line.trim());
  if (exact) return { selected: [exact.label] };
  if (options.length === 0 || !/^\s*\d+(?:[\s,]+\d+)*\s*$/.test(line)) return 'own';
  const numbers = line
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const known = numbers.every((n) => n >= 1 && n <= options.length);
  const once = new Set(numbers).size === numbers.length;
  if (!known || !once || (!question.multi_select && numbers.length !== 1)) return 'invalid';
  return { selected: numbers.map((n) => options[n - 1]!.label) };
}

/** The question, its options, and how to answer it. */
function questionText(question: Question): string {
  const how =
    question.options === null
      ? 'Type your answer on one line:'
      : question.multi_select
        ? 'Type the numbers of your choices, or your own answer, on one line:'
        : 'Type the number of your choice, or your own answer, on one line:';
  return [
    '',
    shown(question.header),
    '',
    shown(question.description),
    '',
    ...optionLines(question),
    '',
    how,
    '',
  ].join('\n');
}

/** Reads the operator's answer to a question of Spec; an empty line is asked again. */
export async function askOperator(
  terminal: IntentTerminal,
  question: Question,
): Promise<{ selected: string[]; freeform: string }> {
  const input = requireTerminal(terminal, 'SPEC_ANSWER_TERMINAL_REQUIRED');
  terminal.stderr.write(questionText(question));
  for (;;) {
    const line = await readTerminalLine(input, ANSWER_MAX_BYTES);
    if (line === null) throw Error('SPEC_ANSWER_UNREAD');
    if (line.trim() === '') continue;
    const reading = chosenLabels(question, line);
    if (reading === 'own') return { selected: [], freeform: line };
    if (reading !== 'invalid') return { selected: reading.selected, freeform: '' };
    terminal.stderr.write('Those numbers choose no option of this question. Type your answer again:\n');
  }
}

/** The refusals of a gate: no terminal on both ends, and an input that ends before a line (journal §333). */
export interface GateRefusals {
  readonly terminal: string;
  readonly unread: string;
}

/**
 * Shows `document` and the host's prompt; true only when the operator typed `accept`, false for any other word. What was
 * typed before the document was shown is dropped, and an empty line asks again (`readGateDecision`): no word typed
 * ahead answers a gate. An input that ends before a word is no word typed: it refuses by `refusals.unread`, so a closed
 * or dropped terminal never answers for the operator.
 */
export async function operatorAccepts(
  terminal: IntentTerminal,
  document: string,
  prompt: string,
  refusals: GateRefusals,
): Promise<boolean> {
  const input = requireTerminal(terminal, refusals.terminal);
  const line = await readGateDecision(input, (again) => {
    terminal.stderr.write(again ? prompt : shown(document) + '\n' + prompt);
  });
  if (line === null) throw Error(refusals.unread);
  return line === 'accept';
}
