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

const COMMENT = /<!--[\s\S]*?-->/g;
const SECTION = '## ';

/** Comments are guidance of the template: removed before anything is read. */
export function parseIntent(form: IntentForm, source: string): Intent {
  const header: string[] = [];
  const found: { title: string; lines: string[] }[] = [];
  for (const line of source.replace(COMMENT, '').split(/\r?\n/)) {
    if (line.startsWith(SECTION)) found.push({ title: line.slice(SECTION.length).trim(), lines: [] });
    else (found.at(-1)?.lines ?? header).push(line);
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
    '<!-- Architect OS intent. Written whole from tools/plan/intent-form.json by `npm run intent:template`: change the form, never this copy. Replace each comment with your text. The host removes comments, reads a line that starts with "## " as a part, and refuses a missing required part by its title. -->',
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
