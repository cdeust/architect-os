// The words of the host on a page, by their type (`src/said.ts`; journal, §287), checked by the typecheck scenario of
// the repository: the day one of the lines under `@ts-expect-error` compiles, tsc reports the unused directive. A value
// enters a line of the host only in a code span or a quoted block; a free text, a value of the step among them, does not
// compile where the host writes its own words. Each case is a function never called: Cucumber loads this file, and
// nothing in it runs.
import { codeSpan, host, say, textItem, type PageLine, type PlanForm, type Said } from '../../src/index.js';

/** A value of the step: a text the host did not write. */
declare const value: string;
declare const form: PlanForm;

// @ts-expect-error a value joined to the words of the host is no line of the host
export const joinedValue = (): unknown => host(['- ' + value]);
// @ts-expect-error a value between the literal parts of a line of the host is not one of its words
export const interpolated = (): Said => say`- ${value}`;
// @ts-expect-error a literal of the source is a word of the host only through `say`
export const bareLiteral = (): Said => '- none';
// @ts-expect-error a code span joined to a free text is no word of the host either
export const spanThenValue = (): unknown => host([codeSpan(value) + value]);
// @ts-expect-error the label of a quoted text is the host's
export const valueLabel = (): unknown => textItem(value, value);
// @ts-expect-error a boolean is said by the host's own words, never as its value
export const flag = (): Said => say`${value === ''}`;
// @ts-expect-error a line of the host written by hand is no line of the host either
export const handLine = (): PageLine => ({ quoted: false, text: '- ' + value });
// @ts-expect-error a quoted line is laid out by `textBlock` alone, four spaces in, where Deliver reads it as a value
export const handQuote = (): PageLine => ({ quoted: true, text: value });

// What the host may write: its literals, a value in a code span, a number, and the words of the form it parsed.
export const words = (): unknown => [
  host([
    say`- ${codeSpan(value)}: ${value.length} characters`,
    form.report.preface,
    say`## ${form.glossary.title}`,
  ]),
  textItem(say`Item ${1}:`, value),
];
