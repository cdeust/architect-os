import type { IntentForm } from '@architect-os/contracts';

// The intent of journal §191: a Markdown document in the form of `tools/plan/intent-form.json`. The host reads it,
// refuses by name what the form requires and the document lacks, and gives Spec its canonical text. The skill of the
// plugin only helps a person fill the template; this reading is what decides.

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

/**
 * The lines of a document as the host reads them: a comment (guidance of the template) is removed, a line that starts
 * with `## ` outside a fenced code block opens a part. Inside a fence every line is text, kept as written, comment
 * delimiters and `## ` included: an intent may quote code or Markdown. A fence closes on a line of the same character,
 * at least as long, and nothing else; one left open runs to the end of the document, as in CommonMark. A comment that
 * spans lines joins the text before it and the text after it on one line; one left open hides the rest of the
 * document, as in CommonMark, and a required part it hides is refused by its title.
 */
function readLines(source: string): { readonly text: string; readonly heading: boolean }[] {
  const lines: { text: string; heading: boolean }[] = [];
  const emit = (text: string, heading = text.startsWith(SECTION)) => lines.push({ text, heading });
  let fence: string | undefined;
  let comment = false;
  let line = '';
  for (const raw of source.split(/\r?\n/)) {
    if (fence !== undefined) {
      const run = /^ {0,3}(`+|~+)[ \t]*$/.exec(raw)?.[1];
      if (run !== undefined && run[0] === fence[0] && run.length >= fence.length) fence = undefined;
      emit(raw, false);
      continue;
    }
    // A line that starts outside a comment may open a fence; inside a comment it is hidden like the rest.
    const opening = comment ? undefined : FENCE.exec(raw)?.[1];
    if (opening !== undefined) {
      fence = opening;
      emit(raw, false);
      continue;
    }
    let rest = raw;
    for (;;) {
      const at = rest.indexOf(comment ? CLOSE : OPEN);
      if (!comment) line += at < 0 ? rest : rest.slice(0, at);
      if (at < 0) break;
      rest = rest.slice(at + (comment ? CLOSE : OPEN).length);
      comment = !comment;
    }
    if (comment) continue;
    emit(line);
    line = '';
  }
  // The text before a comment left open; empty otherwise, which no part keeps (each part is trimmed, the header too).
  emit(line);
  return lines;
}

/** Comments are guidance of the template: removed before anything is read, except inside a fenced code block. */
export function parseIntent(form: IntentForm, source: string): Intent {
  const header: string[] = [];
  const found: { title: string; lines: string[] }[] = [];
  for (const { text, heading } of readLines(source)) {
    if (heading) found.push({ title: text.slice(SECTION.length).trim(), lines: [] });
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
  for (const { label, required } of form.fields) {
    const value = values.get(label) ?? '';
    if (value !== '') fields.push({ label, value });
    else if (required) throw new IntentRefusal('INTENT_FIELD_MISSING', label);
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
    texts.set(name, part.lines.join('\n').trim());
  }
  const sections = [];
  for (const { title: name, required } of form.sections) {
    const text = texts.get(name) ?? '';
    if (text !== '') sections.push({ title: name, text });
    else if (required) throw new IntentRefusal('INTENT_SECTION_MISSING', name);
  }
  return { title, fields, sections };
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
    '<!-- Architect OS intent. Written whole from tools/plan/intent-form.json by `npm run intent:template`: change the form, never this copy. Replace each comment with your text. The host removes comments, reads a line that starts with "## " as a part (except inside a fenced code block, kept as written), and refuses a missing required part by its title. -->',
    '',
    `# ${form.heading}: <!-- ${form.title_prompt} -->`,
    '',
    ...form.fields.map(({ label, prompt }) => `${label}: <!-- ${prompt} -->`),
  ];
  for (const { title, prompt, spec } of form.sections) {
    const source = spec === undefined ? '' : ` Spec: ${spec}.`;
    lines.push('', `${SECTION}${title}`, '', `<!-- ${prompt}${source} -->`);
  }
  return `${lines.join('\n')}\n`;
}
