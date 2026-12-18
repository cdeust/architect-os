// Text that a model, an author or a policy wrote, laid out in a Markdown document that a person reads on GitHub
// (journal, §282). The rule of journal §230 still holds: what the data says is shown as data, never read as the
// structure of the page. Plain words replace the quoted JSON strings, so each character Markdown or HTML could read as
// structure is escaped instead: the reader sees the text, the renderer sees no heading, list, link, image, table cell,
// HTML tag, entity, code fence, automatic link, mention or formula in it.

/** Every control, format, surrogate or separator character becomes a visible `\u{…}`; the LF is kept when asked. */
function visible(text: string, keepLineFeed: boolean): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, (character) =>
    keepLineFeed && character === '\n' ? character : '\\u{' + character.codePointAt(0)!.toString(16) + '}',
  );
}

/** The characters CommonMark and GitHub read as structure wherever they stand: a backslash escape makes each one text. */
const STRUCTURE = /[\\`*_[\]<>|#&~]/;
/**
 * What GitHub turns into a link, a mention or a formula even once escaped (measured with `gh api markdown`, mode gfm,
 * journal §282): `$` opens a formula and `@` a mention or an e-mail address, so each is set in its own `<span>`, which
 * GitHub keeps and no formula, mention or address crosses; `:` ends the scheme of a link (`https:`, `mailto:`) and the
 * `.` after `www` opens a link without one, so each is escaped. The reader sees the same characters.
 */
const TRANSFORMED = /[$@]|:|(?<=www)\./i;
const ESCAPED = new RegExp(STRUCTURE.source + '|' + TRANSFORMED.source, 'gi');
/** What opens a block only at the start of a line: a list item, a heading underline, an ordered item. */
const LINE_START = /^(?:[-+=]|\d{1,9}(?=[.)]))/;

function escapeLine(line: string): string {
  const escaped = line
    .trim()
    .replace(ESCAPED, (character) =>
      /[$@]/.test(character) ? `<span>${character}</span>` : '\\' + character,
    );
  return escaped.replace(LINE_START, (start) => (/\d/.test(start) ? start + '\\' : '\\' + start));
}

/** The non-blank lines of a text, each one escaped: blank lines and the indentation that could open a code block go. */
function lines(text: string): string[] {
  return visible(text, true)
    .split('\n')
    .map(escapeLine)
    .filter((line) => line !== '');
}

/** One line of data inside a sentence: a line break in it is shown, never followed. */
export function inlineText(text: string): string {
  return escapeLine(visible(text, false));
}

/** A text of several lines as one paragraph per line, at the top level of a part. */
export function paragraphs(text: string): string[] {
  return lines(text).flatMap((line, index) => (index ? ['', line] : [line]));
}

/** A text of several lines inside a list item: its later lines continue the item, indented under it. */
export function itemText(text: string): string {
  return lines(text).join('\n  ');
}

/** A code span that no backtick in the text can close: its fence is longer than the longest run in the text. */
export function codeSpan(text: string): string {
  const shown = visible(text, false);
  const longest = Math.max(0, ...(shown.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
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
