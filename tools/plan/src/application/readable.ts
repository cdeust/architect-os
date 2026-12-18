// The documents a person reads and validates without technical knowledge (journal, §282): `spec.md`, the
// specification alone, and `plan.md`, the Plan the operator approves (`summary.ts`). Both are laid out by the host from
// the validated contract, in the words of the Plan form (`tools/plan/plan-form.json`), and nothing in them is written
// by a model: the text a model wrote is shown as data, escaped (`markdown.ts`).
import type { DefineHandoff, PlanForm, PlanSectionKey } from '@architect-os/contracts';
import { codeSpan, inlineText, itemText } from './markdown.js';

type Requirement = DefineHandoff['requirements'][number];
type Criterion = DefineHandoff['acceptance'][number];
type Tickets = NonNullable<DefineHandoff['tickets']>;

/** What each part of a document shows; `undefined` when the producer gave nothing for it. */
export type SectionContent = Partial<Record<PlanSectionKey, string[] | undefined>>;

/** A label of the contract (`FR-001`, `AC-001`, `TICKET-001`) in bold: the producer's rule keeps it to one word. */
const label = (id: string) => '**' + inlineText(id) + '**';

/** A list of labels in words: `FR-001`, `FR-001 and FR-002`, `FR-001, FR-002 and FR-003`. */
function labels(ids: readonly string[]): string {
  const shown = ids.map(inlineText);
  return shown.length < 2 ? shown.join('') : shown.slice(0, -1).join(', ') + ' and ' + shown.at(-1);
}

export function requirementItems(requirements: readonly Requirement[]): string[] {
  return requirements.map(({ id, text }) => '- ' + label(id) + ': ' + itemText(text));
}

/** Each criterion as a sentence, with the requirements it proves. */
export function criterionItems(criteria: readonly Criterion[]): string[] {
  return criteria.map(
    ({ id, text, requirement_ids }) =>
      '- ' + label(id) + ' (proves ' + labels(requirement_ids) + '): ' + itemText(text),
  );
}

export function ticketTable(tickets: Tickets | undefined): string[] | undefined {
  return (
    tickets && [
      '| Work item | Size (story points) | Waits for | Acceptance criteria it covers |',
      '| --- | --- | --- | --- |',
      ...tickets.map(
        (ticket) =>
          '| ' +
          [
            inlineText(ticket.id),
            String(ticket.story_points),
            ticket.depends_on.length > 0 ? labels(ticket.depends_on) : 'nothing',
            labels(ticket.acceptance_ids),
          ].join(' | ') +
          ' |',
      ),
    ]
  );
}

/** What an absent part shows: the same words for every part but the independent review, which says what it lacks. */
const ABSENT: Partial<Record<PlanSectionKey, string>> = {
  independent_review: 'None: no independent model reviewed this plan.',
};

/** One part: its title, the sentence that says what it holds, then its content or the words of an absent part. */
function section(form: PlanForm, key: PlanSectionKey, content: SectionContent, count?: number): string[] {
  // The form lists every key once (its schema): each part has its words.
  const { title, lead } = form.sections.find((entry) => entry.key === key)!;
  return [
    '## ' + title + (count === undefined ? '' : ' (' + count + ')'),
    '',
    lead,
    '',
    ...(content[key] ?? [ABSENT[key] ?? 'None stated in the plan.']),
  ];
}

export interface DocumentHead {
  readonly words: PlanForm['plan'];
  readonly name: string;
  readonly fingerprint: string;
  readonly run_id: string;
}

/**
 * A whole document: the heading, what the reader holds, the fingerprint of the contract it was laid out from and the
 * planning run, then each part in the given order, then the words a reader may not know. The fingerprint stands before
 * any text of the data, so no text of the data can stand where a reader looks for it.
 */
export function renderDocument(
  form: PlanForm,
  head: DocumentHead,
  keys: readonly PlanSectionKey[],
  content: SectionContent,
  counts: Partial<Record<PlanSectionKey, number>> = {},
): string {
  const parts = keys.map((key) => section(form, key, content, counts[key]));
  const page = [
    '# ' + head.words.heading + ': ' + inlineText(head.name),
    '',
    head.words.preface,
    '',
    '- ' + head.words.fingerprint + ' (SHA-256): `' + head.fingerprint + '`',
    '- ' + form.run + ': ' + codeSpan(head.run_id),
    '',
    ...parts.flatMap((lines, index) => (index ? ['', ...lines] : lines)),
  ].join('\n');
  // The glossary defines the words this page uses, and no other: a term the page never says would only puzzle.
  const said = page.toLowerCase();
  const terms = form.glossary.terms.filter(({ term }) => said.includes(term.toLowerCase()));
  const glossary = terms.length
    ? [
        '',
        '## ' + form.glossary.title,
        '',
        ...terms.map(({ term, meaning }) => '- **' + term + '**: ' + meaning),
      ]
    : [];
  return [page, ...glossary].join('\n') + '\n';
}

/** What `spec.md` is laid out from: the Define as Spec handed it off, and the digest of its source. */
export interface SpecificationSource {
  readonly step: string;
  readonly define_sha256: string;
  readonly handoff: DefineHandoff;
}

/**
 * `spec.md`: the specification alone, in the Define's own order, its fingerprint the SHA-256 of the Define source that
 * the manifest names (`source_sha256.define`), so the approval and the admission receipt that bind the manifest bind it.
 */
export function renderSpecification(form: PlanForm, source: SpecificationSource): string {
  const { handoff } = source;
  return renderDocument(
    form,
    {
      words: form.spec,
      name: source.step,
      fingerprint: source.define_sha256,
      run_id: handoff.run_id,
    },
    // The form keeps the order of its own parts; `spec.sections` chooses which of them the specification holds.
    form.sections.map(({ key }) => key).filter((key) => (form.spec.sections as string[]).includes(key)),
    {
      requirements: requirementItems(handoff.requirements),
      acceptance: criterionItems(handoff.acceptance),
      tickets: ticketTable(handoff.tickets),
    },
    { acceptance: handoff.acceptance.length },
  );
}
