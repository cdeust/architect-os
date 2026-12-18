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

import { joined, say, type Quoted, type Said } from './said.js';
import { unseenCharacters } from './text.js';

/** The code the host shows for a character: `\u{…}`, its code point in hexadecimal. */
const shownCode = (character: string): string => '\\u{' + character.codePointAt(0)!.toString(16) + '}';

/**
 * Every character a person cannot read as written (`unseenCharacters`, the class the readers refuse) becomes a visible
 * `\u{…}`, the LF kept when asked: a second barrier behind the refusal where the text is read. A backslash the text
 * holds before `u{` is shown as `\u{5c}` in turn, so each `\u{…}` on a page stands for one character the host coded,
 * and a text that types `\u{200b}` is never read as one that holds a zero-width space (journal, §287).
 */
function visible(text: string, keepLineFeed: boolean): string {
  return text.replace(new RegExp(unseenCharacters().source + '|\\\\(?=u\\{)', 'gu'), (character) =>
    keepLineFeed && character === '\n' ? character : shownCode(character),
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
export type PageLine =
  { readonly quoted: false; readonly text: Said } | { readonly quoted: true; readonly text: Quoted };

/** Lines the host writes itself: its own words, each value in a code span (`Said`). */
export const host = (lines: readonly Said[]): PageLine[] => lines.map((text) => ({ quoted: false, text }));

/**
 * A text as it was written, in an indented code block: each line after `indent` (two spaces under a list item) and four
 * spaces, an empty line left empty. The block must follow an empty line, which every caller writes: then no line of the
 * text continues a paragraph of the host, and an empty line inside it does not end it.
 */
export function textBlock(text: string, indent = ''): PageLine[] {
  return visible(text, true)
    .split('\n')
    .map((line) => ({ quoted: true, text: (line === '' ? '' : indent + '    ' + line) as Quoted }));
}

/**
 * Whether a line of a page is a line of a quoted text, read back from the bytes of the page (journal, §287): `textBlock`
 * writes each at four spaces or more, and the host writes none of its own lines there. An empty line of a quoted text
 * reads as the host's: it holds no word.
 */
export const quotedLine = (line: string): boolean => line.startsWith('    ');

/** A list item whose text a model wrote: its label on the item line, an empty line, and the text in a block under it. */
export function textItem(label: Said, text: string): PageLine[] {
  return [...host([say`- ${label}`, say``]), ...textBlock(text, '  ')];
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
    .replace(codeSpans(), '');
}

/** Each code span of a text, its fences included: a span closes on the first run of its own length. */
const codeSpans = () => /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

/**
 * A line of a page read from its bytes, `value` applied to each value it holds (journal, §287): the whole line when a
 * session wrote it (`quotedLine`), each code span of a line of the host, where the host puts every value it writes
 * (`codeSpan`, `commandLine`, `inWords`). The words of the host outside a span, the literal text of its form, are left
 * as they are.
 */
export function eachValue(line: string, value: (text: string) => string): string {
  return quotedLine(line) ? value(line) : line.replace(codeSpans(), value);
}

/**
 * A code span that no backtick in the text can close: its fence is longer than the longest run in the text. An empty
 * value, which no span can hold, is said in words, outside any span.
 */
export function codeSpan(text: string): Said {
  if (text === '') return say`(empty)`;
  const shown = visible(text, false);
  const fence = '`'.repeat(longestRun(shown) + 1);
  // CommonMark removes one space on each side, so a text that starts or ends with a backtick keeps its own.
  const pad = /^[` ]|[` ]$/.test(shown) ? ' ' : '';
  return (fence + pad + shown + pad + fence) as Said;
}

/** A command as a shell would show it: an argument with a space or a shell character is quoted with `'`. */
export function commandLine(argv: readonly string[]): Said {
  return codeSpan(
    argv
      .map((argument) =>
        /^[A-Za-z0-9_@%+=:,./-]+$/.test(argument) ? argument : "'" + argument.replace(/'/g, "'\\''") + "'",
      )
      .join(' '),
  );
}

/**
 * A duration in whole minutes when it is one, in seconds otherwise. A duration of 0 is one recorded in whole seconds
 * that lasted less than one: said so, never as `0 minutes`.
 */
export function duration(seconds: number): Said {
  if (seconds === 0) return say`less than a second`;
  if (seconds % 60 !== 0) return seconds === 1 ? say`${seconds} second` : say`${seconds} seconds`;
  const minutes = seconds / 60;
  return minutes === 1 ? say`${minutes} minute` : say`${minutes} minutes`;
}

/** A list of values in words, each in a code span: `a`, `a and b`, `a, b and c`. */
export function inWords(values: readonly string[]): Said {
  const shown = values.map(codeSpan);
  const last = shown.pop();
  if (last === undefined) return say``;
  return shown.length === 0 ? last : say`${joined(shown, say`, `)} and ${last}`;
}

/** A row of a Markdown table, each `|` of a cell escaped so that no cell splits the row. */
export function tableRow(cells: readonly Said[]): Said {
  return say`| ${joined(
    cells.map((cell) => cell.replaceAll('|', '\\|') as Said),
    say` | `,
  )} |`;
}

/** Words that open a sentence: their first letter in upper case. */
export const opening = (words: Said): Said => (words[0]!.toUpperCase() + words.slice(1)) as Said;

/**
 * The words of a text, in lower case, each between two spaces: what a term is looked for in. Every run of other
 * characters is one space, so a term is said whatever stands between its words.
 */
const words = (text: string) => ' ' + text.toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';

/** Whether the page says a term of the glossary, as whole words, alone or in the plural. */
function says(page: string, term: string): boolean {
  const said = words(term).slice(0, -1);
  return page.includes(said + ' ') || page.includes(said + 's ');
}

/** A term of a glossary and what it means. */
export interface GlossaryTerm {
  readonly term: Said;
  readonly meaning: Said;
}

/**
 * The glossary of a page, under its title, as lines of the host: the terms the host's own words say (`hostWords`), and
 * no other. A word only a quoted text says is the data's, and a term the page never says would only puzzle. Nothing
 * when it says none.
 */
export function glossary(
  title: Said,
  terms: readonly GlossaryTerm[],
  lines: readonly PageLine[],
): PageLine[] {
  const said = words(hostWords(lines));
  const defined = terms.filter(({ term }) => says(said, term));
  if (defined.length === 0) return [];
  return host([
    say``,
    say`## ${title}`,
    say``,
    ...defined.map(({ term, meaning }) => say`- **${term}**: ${meaning}`),
  ]);
}

/** The text of a page: its lines, whoever wrote them, and a final line feed. */
export const pageText = (lines: readonly PageLine[]): string =>
  lines.map(({ text }) => text).join('\n') + '\n';
