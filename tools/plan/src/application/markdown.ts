// Text that a model, an author or a policy wrote, laid out in a Markdown document that a person reads on GitHub
// (journal, §282). The rule of journal §230 holds: what the data says is shown as data, never read as the structure of
// the page. Escaping each character Markdown could read did not hold on GitHub, whose extensions (links, mentions,
// issue references, emoji, formulas) each read text that CommonMark leaves alone: every one forgotten was a way to hide
// or dress a part of what a person approves. So no text a model wrote is ever Markdown. It is shown in an indented
// code block of CommonMark (§4.4): each of its lines four spaces in, after the indent of a list item. GitHub makes
// nothing of it, the terminal shows the same characters, and every line of it is four spaces in, after an empty line:
// no heading, paragraph or item of the host is, on either; the only lines of the host that far in are the nested
// items of the exact settings, under an item at the margin. Such a block has no fence a text could forge. An identifier the contracts already bound to a closed shape,
// and a text of one line, are shown in a code span, which GitHub leaves literal too.

import { unseenCharacters } from '@architect-os/contracts';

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
 * A line of a page, and whose it is: the host's own (`quoted` false), or a line of a text the page quotes. The words
 * of the host are told from the words of the data by this, never by what a line holds (`hostWords`).
 */
export interface PageLine {
  readonly quoted: boolean;
  readonly text: string;
}

/** Lines the host writes itself. */
export const host = (lines: readonly string[]): PageLine[] => lines.map((text) => ({ quoted: false, text }));

/**
 * A text as it was written, in an indented code block: each line after `indent` (two spaces under a list item) and four
 * spaces, an empty line left empty. The block must follow an empty line, which every caller writes: then no line of the
 * text continues a paragraph of the host, and an empty line inside it does not end it.
 */
export function textBlock(text: string, indent = ''): PageLine[] {
  return visible(text, true)
    .split('\n')
    .map((line) => ({ quoted: true, text: line === '' ? '' : indent + '    ' + line }));
}

/** A list item whose text a model wrote: its label on the item line, an empty line, and the text in a block under it. */
export function textItem(label: string, text: string): PageLine[] {
  return [...host(['- ' + label, '']), ...textBlock(text, '  ')];
}

/**
 * The words of the host on a page: each line of a quoted text left out, and each span of `codeSpan` removed. A span
 * closes on the first run of its own length, since no run inside it is as long.
 */
export function hostWords(lines: readonly PageLine[]): string {
  return lines
    .filter(({ quoted }) => !quoted)
    .map(({ text }) => text)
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
