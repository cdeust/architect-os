// Text that a model, an author or a policy wrote, laid out in a Markdown document that a person reads on GitHub
// (journal, §282). The rule of journal §230 holds: what the data says is shown as data, never read as the structure of
// the page. Escaping each character Markdown could read did not hold on GitHub, whose extensions (links, mentions,
// issue references, emoji, formulas) each read text that CommonMark leaves alone: every one forgotten was a way to hide
// or dress a part of what a person approves. So no text a model wrote is ever Markdown. It is shown in a fenced code
// block, where GitHub makes nothing of it and the terminal shows the same characters, unescaped. An identifier the
// contracts already bound to a closed shape is shown in a code span, which GitHub leaves literal too.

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
 * A text as it was written, in a fenced code block of info string `text`, each line after `indent` (two spaces under
 * a list item). Its fence has more backticks than any run in the text, three at least, so no line of the text closes
 * it: a line of tildes, or of a shorter run of backticks, stays a line of the text.
 */
export function textBlock(text: string, indent = ''): string[] {
  const shown = visible(text, true);
  const fence = '`'.repeat(Math.max(3, longestRun(shown) + 1));
  return [fence + 'text', ...shown.split('\n'), fence].map((line) => (line === '' ? '' : indent + line));
}

/** A list item whose text a model wrote: its label on the item line, when it has one, and the text in a block under it. */
export function textItem(label: string, text: string): string[] {
  const [open, ...rest] = textBlock(text, '  ');
  return label === '' ? ['- ' + open!.trimStart(), ...rest] : ['- ' + label, open!, ...rest];
}

/**
 * The page without what it quotes: each block of `textBlock` and each span of `codeSpan` removed, so what is left is
 * the words of the host. A block closes on the first line that is its own fence and a span on the first run of its own
 * length, since no run inside either is as long.
 */
export function withoutQuotes(page: string): string {
  return page
    .replace(/^( *)(`{3,})text\n[\s\S]*?^\1\2$/gm, '')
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
