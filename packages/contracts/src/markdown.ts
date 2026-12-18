// Text that a model, an author or a policy wrote, laid out in a Markdown document that a person reads on GitHub
// (journal, §282): `spec.md` and `plan.md` of the Plan, and the report of a Step after its reviews, `report.md`
// (journal, §287). One rule for every document the host lays out, so it lives with the one class of `text.ts`. The rule of journal §230 holds: what the data says is shown as data, never read as the structure of
// the page. Escaping each character Markdown could read did not hold on GitHub, whose extensions (links, mentions,
// issue references, emoji, formulas) each read text that CommonMark leaves alone: every one forgotten was a way to hide
// or dress a part of what a person approves. So no text a model wrote is ever Markdown. It is shown in an indented
// code block of CommonMark (§4.4): each of its lines four spaces in, after the indent of a list item. GitHub makes
// nothing of it, the terminal shows the same characters, and every line of it is four spaces in, after an empty line:
// no heading, paragraph or item of the host is, on either; the only lines of the host that far in are the nested
// items of the exact settings, under an item at the margin. Such a block has no fence a text could forge. An identifier the contracts already bound to a closed shape,
// and a text of one line, are shown in a code span, which GitHub leaves literal too.

import { unseenCharacters } from './text.js';

/**
 * Every character a person cannot read as written (`unseenCharacters`, the class the readers refuse) becomes a visible
 * `\u{…}`, the LF kept when asked: a second barrier behind the refusal where the text is read.
 */
function visible(text: string, keepLineFeed: boolean): string {
  return text.replace(unseenCharacters(), (character) =>
    keepLineFeed && character === '\n' ? character : '\\u{' + character.codePointAt(0)!.toString(16) + '}',
  );
}

/** The longest run of backticks in a text: a fence longer than it cannot be closed from inside. */
function longestRun(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
}

/**
 * Marks a line of a quoted text while the page is assembled, so that the words of the host can be told from the
 * words of the data (`hostWords`); `unmarked` removes it before the page is shown. No text can hold it: `visible`
 * writes U+0000 as `\\u{0}`.
 */
const QUOTED = '\u0000';

/**
 * A text as it was written, in an indented code block: each line after `indent` (two spaces under a list item) and four
 * spaces, an empty line left empty. The block must follow an empty line, which every caller writes: then no line of the
 * text continues a paragraph of the host, and an empty line inside it does not end it.
 */
export function textBlock(text: string, indent = ''): string[] {
  return visible(text, true)
    .split('\n')
    .map((line) => QUOTED + (line === '' ? '' : indent + '    ' + line));
}

/** A list item whose text a model wrote: its label on the item line, an empty line, and the text in a block under it. */
export function textItem(label: string, text: string): string[] {
  return ['- ' + label, '', ...textBlock(text, '  ')];
}

/** The lines of a page as they are shown: the marks of `textBlock` removed. */
export function unmarked(lines: readonly string[]): string {
  return lines.map((line) => (line.startsWith(QUOTED) ? line.slice(QUOTED.length) : line)).join('\n');
}

/**
 * The words of the host on a page still marked: each line of a block of `textBlock` left out, and each span of
 * `codeSpan` removed. A span closes on the first run of its own length, since no run inside it is as long.
 */
export function hostWords(lines: readonly string[]): string {
  return lines
    .filter((line) => !line.startsWith(QUOTED))
    .join('\n')
    .replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, '');
}

/**
 * A code span that no backtick in the text can close: its fence is longer than the longest run in the text. An empty
 * value, which no span can hold, is said in words, outside any span.
 */
export function codeSpan(text: string): string {
  if (text === '') return '(empty)';
  const shown = visible(text, false);
  const fence = '`'.repeat(longestRun(shown) + 1);
  // CommonMark removes one space on each side, so a text that starts or ends with a backtick keeps its own.
  const pad = /^[` ]|[` ]$/.test(shown) ? ' ' : '';
  return fence + pad + shown + pad + fence;
}

/** A command as a shell would show it: an argument with a space or a shell character is quoted with `'`. */
export function commandLine(argv: readonly string[]): string {
  return codeSpan(
    argv
      .map((argument) =>
        /^[A-Za-z0-9_@%+=:,./-]+$/.test(argument) ? argument : "'" + argument.replace(/'/g, "'\\''") + "'",
      )
      .join(' '),
  );
}

/** A duration in whole minutes when it is one, in seconds otherwise. */
export function duration(seconds: number): string {
  if (seconds % 60 !== 0) return seconds + (seconds === 1 ? ' second' : ' seconds');
  const minutes = seconds / 60;
  return minutes + (minutes === 1 ? ' minute' : ' minutes');
}

/** A list of values in words, each in a code span: `a`, `a and b`, `a, b and c`. */
export function inWords(values: readonly string[]): string {
  const shown = values.map(codeSpan);
  return shown.length < 2 ? shown.join('') : shown.slice(0, -1).join(', ') + ' and ' + shown.at(-1);
}

/** Words that open a sentence: their first letter in upper case. */
export const opening = (words: string) => words[0]!.toUpperCase() + words.slice(1);

/** The words of a text, in lower case, each between two spaces: what a term is looked for in. */
const words = (text: string) =>
  ' ' +
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() +
  ' ';

/** Whether the page says a term of the glossary, as whole words, alone or in the plural. */
function says(page: string, term: string): boolean {
  const said = words(term).slice(0, -1);
  return page.includes(said + ' ') || page.includes(said + 's ');
}

/** A term of a glossary and what it means. */
export interface GlossaryTerm {
  readonly term: string;
  readonly meaning: string;
}

/**
 * The glossary of a page still marked, under its title: the terms the page itself says, and no other. A word only a
 * quoted text says is the data's, and a term the page never says would only puzzle. Nothing when it says none.
 */
export function glossary(title: string, terms: readonly GlossaryTerm[], lines: readonly string[]): string[] {
  const said = words(hostWords(lines));
  const defined = terms.filter(({ term }) => says(said, term));
  return defined.length
    ? ['', '## ' + title, '', ...defined.map(({ term, meaning }) => '- **' + term + '**: ' + meaning)]
    : [];
}
