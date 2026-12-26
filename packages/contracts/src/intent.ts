import type { IntentForm } from './forms.js';
import { specRoute, type SpecRoute } from './spec-pipeline.js';

// The intent of journal §191: a Markdown document in the form of `tools/plan/intent-form.json`. The host reads it,
// refuses by name what the form requires and the document lacks, and gives Spec its canonical text. The skill of the
// plugin only helps a person fill the template; this reading is what decides.

/** The same bound for the private draft and the merged Git blob (journal §191). */
export const INTENT_MAX_BYTES = 64 * 1024;

/** A named refusal; `part` is the title or the label of the form it names, never text of the document. */
export class IntentRefusal extends Error {
  constructor(
    readonly code: string,
    readonly part?: string,
  ) {
    super(part === undefined ? code : `${code}: ${part}`);
  }
}

export interface Intent {
  readonly title: string;
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  readonly sections: readonly { readonly title: string; readonly text: string }[];
}

const OPEN = '<!--';
const CLOSE = '-->';
const SECTION = '## ';
/** A fence of CommonMark: up to three spaces, then three or more backticks or tildes; a backtick fence's info has none. */
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
/** A part's heading: `##` after up to three spaces, then a space, a tab or the end of the line. */
const HEADING = /^ {0,3}##(?=[ \t]|$)/;
/** A comment that starts its line (after up to three spaces) is a block of its own, as in CommonMark. */
const BLOCK_COMMENT = /^ {0,3}<!--/;
/** Four columns of indentation: indented code, or a continuation the host does not tell apart from it. */
const INDENTED = /^(?: {0,3}\t| {4})/;
const BLANK = /^[ \t]*$/;

/** Where the comment that opens at `at` ends, or -1: `<!-->` and `<!--->` are comments too, as in CommonMark. */
function commentEnd(line: string, at: number): number {
  const after = at + OPEN.length;
  if (line.startsWith('>', after)) return after + 1;
  if (line.startsWith('->', after)) return after + 2;
  const close = line.indexOf(CLOSE, after);
  return close === -1 ? -1 : close + CLOSE.length;
}

/**
 * One line of text outside a fence and outside a block comment: a code span closed on the line is kept as written, a
 * backslash escape is kept with the character it escapes, and a comment closed on the line is removed. A comment left
 * open, or one the host could read where CommonMark reads code (after a run of backticks left open in the paragraph,
 * or on an indented line), is refused by name: the text is never rewritten into something its author did not see.
 */
function inlineText(line: string, open: boolean): { readonly text: string; readonly open: boolean } {
  if (INDENTED.test(line) && line.includes(OPEN)) throw new IntentRefusal('INTENT_COMMENT_AMBIGUOUS');
  let text = '';
  let at = 0;
  while (at < line.length) {
    const char = line[at]!;
    // A backslash is kept with the character after it. CommonMark escapes only ASCII punctuation, but the only
    // characters this grammar reads, '`' and '<', are punctuation: after a backslash any other character is text
    // either way, so taking it with the backslash reads the same text.
    if (char === '\\') {
      text += line.slice(at, at + 2);
      at += 2;
    } else if (char === '`') {
      // The slice starts with a backtick, so the first run found is the one that starts at `at`.
      const run = /`+/.exec(line.slice(at))![0];
      // The span closes on the first later run of exactly the same length.
      const later = new RegExp(`(?<!\`)${run}(?!\`)`, 'g');
      later.lastIndex = at + run.length;
      const close = later.exec(line);
      if (close === null) open = true;
      const end = close === null ? at + run.length : close.index + run.length;
      text += line.slice(at, end);
      at = end;
    } else if (line.startsWith(OPEN, at)) {
      if (open) throw new IntentRefusal('INTENT_COMMENT_AMBIGUOUS');
      const end = commentEnd(line, at);
      if (end === -1) throw new IntentRefusal('INTENT_COMMENT_UNCLOSED');
      at = end;
    } else {
      text += char;
      at += 1;
    }
  }
  return { text, open };
}

/**
 * The lines of a document as the host reads them, by a closed grammar of three constructs, blocks first: a fenced code
 * block, a comment, a code span. Every other character is text, kept as written. Inside a fence every line is text,
 * comment delimiters and `## ` included: an intent may quote code or Markdown. A fence closes on a line of the same
 * character, at least as long, and nothing else; one left open runs to the end of the document, as in CommonMark. A
 * comment that starts its line is a block: it runs to the line that closes it, `## ` lines included, nothing may follow
 * its close on that line, and it reads as a blank line, so the paragraphs around it stay apart. Any other line is read
 * by `inlineText`. A line `## ` outside a fence and a block comment opens a part; `title` is its title.
 */
function readLines(source: string): { readonly text: string; readonly title?: string }[] {
  const lines: { text: string; title?: string }[] = [];
  let fence: string | undefined;
  let comment = false;
  // A run of backticks no run on its own line closes: CommonMark may close it on a later line of the paragraph.
  let open = false;
  for (const raw of source.split(/\r?\n/)) {
    if (fence !== undefined) {
      const run = /^ {0,3}(`+|~+)[ \t]*$/.exec(raw)?.[1];
      if (run !== undefined && run[0] === fence[0] && run.length >= fence.length) fence = undefined;
      lines.push({ text: raw });
      continue;
    }
    let rest: string | undefined;
    if (comment) {
      const close = raw.indexOf(CLOSE);
      if (close < 0) continue;
      comment = false;
      rest = raw.slice(close + CLOSE.length);
    } else if (BLOCK_COMMENT.test(raw)) {
      const at = raw.indexOf(OPEN);
      const end = commentEnd(raw, at);
      comment = end === -1;
      if (comment) continue;
      rest = raw.slice(end);
    }
    if (rest !== undefined) {
      if (!BLANK.test(rest)) throw new IntentRefusal('INTENT_TEXT_AFTER_COMMENT');
      lines.push({ text: '' });
      open = false;
      continue;
    }
    const opening = FENCE.exec(raw)?.[1];
    if (opening !== undefined) {
      fence = opening;
      lines.push({ text: raw });
      open = false;
      continue;
    }
    if (BLANK.test(raw)) {
      lines.push({ text: raw });
      open = false;
      continue;
    }
    const heading = HEADING.exec(raw);
    if (heading !== null) {
      // A heading is a block of its own: it ends the paragraph before it, and its own text starts none.
      lines.push({ text: raw, title: inlineText(raw.slice(heading[0].length), false).text.trim() });
      open = false;
      continue;
    }
    const read = inlineText(raw, open);
    open = read.open;
    lines.push({ text: read.text });
  }
  if (comment) throw new IntentRefusal('INTENT_COMMENT_UNCLOSED');
  return lines;
}

/**
 * A part's text: its lines as written, from its first line that is not blank to its last. When every line is blank,
 * both indexes are -1 and the slice from -1 to 0 is empty.
 */
function partText(lines: readonly string[]): string {
  const written = (line: string) => !BLANK.test(line);
  return lines.slice(lines.findIndex(written), lines.findLastIndex(written) + 1).join('\n');
}

/** Comments are guidance of the template: removed by `readLines`, except inside a fenced code block. */
export function parseIntent(form: IntentForm, source: string): Intent {
  const header: string[] = [];
  const found: { title: string; lines: string[] }[] = [];
  for (const { text, title } of readLines(source)) {
    if (title !== undefined) found.push({ title, lines: [] });
    else (found.at(-1)?.lines ?? header).push(text);
  }

  const [first, ...rest] = header.map((line) => line.trim()).filter((line) => line !== '');
  const opening = `# ${form.heading}:`;
  const title = first?.startsWith(opening) ? first.slice(opening.length).trim() : '';
  if (title === '') throw new IntentRefusal('INTENT_TITLE_MISSING');

  const values = new Map<string, string>();
  for (const line of rest) {
    const field = form.fields.find(({ label }) => line.startsWith(`${label}:`));
    if (!field) throw new IntentRefusal('INTENT_LINE_UNEXPECTED');
    if (values.has(field.label)) throw new IntentRefusal('INTENT_FIELD_DUPLICATE', field.label);
    values.set(field.label, line.slice(field.label.length + 1).trim());
  }
  const fields = [];
  for (const { label, required, values: closed } of form.fields) {
    const value = values.get(label) ?? '';
    if (value === '') {
      if (required) throw new IntentRefusal('INTENT_FIELD_MISSING', label);
      continue;
    }
    if (closed !== undefined) {
      const option = closed.find((candidate) => candidate.value === value);
      if (option === undefined) throw new IntentRefusal('INTENT_FIELD_VALUE_UNKNOWN', label);
      if (!option.accepted) throw new IntentRefusal('INTENT_FIELD_VALUE_NOT_ACCEPTED', label);
    }
    fields.push({ label, value });
  }

  const texts = new Map<string, string>();
  let last = -1;
  for (const part of found) {
    const index = form.sections.findIndex((section) => section.title === part.title);
    if (index < 0) throw new IntentRefusal('INTENT_SECTION_UNKNOWN');
    const name = form.sections[index]!.title;
    // A part repeated right after itself is a duplicate; any other part at or before the last one is out of order.
    if (index <= last)
      throw new IntentRefusal(index === last ? 'INTENT_SECTION_DUPLICATE' : 'INTENT_SECTION_ORDER', name);
    last = index;
    texts.set(name, partText(part.lines));
  }
  const sections = [];
  for (const { title: name, required } of form.sections) {
    const text = texts.get(name) ?? '';
    if (text !== '') sections.push({ title: name, text });
    else if (required) throw new IntentRefusal('INTENT_SECTION_MISSING', name);
  }
  return { title, fields, sections };
}

/** The optional provider is read from the approved header, never a prompt or workflow variable. */
export function intentProvider(intent: Intent): SpecRoute['provider'] | undefined {
  const value = intent.fields.find(({ label }) => label === 'Provider')?.value;
  return value === undefined ? undefined : specRoute.shape.provider.parse(value);
}

/** What Spec receives as the feature description: the intent without its comments, its parts in the form's order. */
export function canonicalIntent(form: IntentForm, intent: Intent): string {
  return [
    `# ${form.heading}: ${intent.title}`,
    '',
    ...intent.fields.map(({ label, value }) => `${label}: ${value}`),
    ...intent.sections.flatMap(({ title, text }) => ['', `${SECTION}${title}`, '', text]),
  ].join('\n');
}

/**
 * The template the plugin ships, `plugins/architect-os/templates/intent.md`: written whole from the form by
 * `npm run intent:template`, and equal to it (tools/plan/features/intent-form.feature). The form is its only source.
 */
export function renderIntentTemplate(form: IntentForm): string {
  const lines = [
    '<!-- Architect OS intent. Written whole from tools/plan/intent-form.json; replace each comment with your text; the reading rules are in docs/design/journal/191.md -->',
    '',
    `# ${form.heading}: <!-- ${form.title_prompt} -->`,
    '',
    ...form.fields.map(({ label, prompt, values }) => {
      const choice = values?.map(({ value, prompt: when }) => `${value}, ${when}`).join('; ');
      return `${label}: <!-- ${prompt}${choice === undefined ? '' : ` One of: ${choice}.`} -->`;
    }),
  ];
  for (const { title, prompt, spec } of form.sections) {
    const source = spec === undefined ? '' : ` Spec: ${spec}.`;
    lines.push('', `${SECTION}${title}`, '', `<!-- ${prompt}${source} -->`);
  }
  return `${lines.join('\n')}\n`;
}
