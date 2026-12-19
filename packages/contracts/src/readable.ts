// The documents a person reads and validates without technical knowledge (journal, §282): `spec.md`, the
// specification alone, and `plan.md`, the Plan the operator approves (`summary.ts`). Both are laid out by the host from
// the validated contract, in the words of the Plan form (`tools/plan/plan-form.json`), and nothing in them is written
// by a model: the text a model wrote is quoted as written, in an indented code block (`markdown.ts`).
import { parseDefinePlanningReply, type DefineHandoff } from './define.js';
import type { PlanForm, PlanSectionKey } from './forms.js';
import { codeSpan, host, hostWords, textItem, type PageLine } from './markdown.js';

type Requirement = DefineHandoff['requirements'][number];
type Criterion = DefineHandoff['acceptance'][number];
type Tickets = NonNullable<DefineHandoff['tickets']>;

/** What each part of a document shows; `undefined` when the producer gave nothing for it. */
export type SectionContent = Partial<Record<PlanSectionKey, readonly PageLine[] | undefined>>;

/** A list of values in words, each in a code span: `a`, `a and b`, `a, b and c`. */
export function inWords(values: readonly string[]): string {
  const shown = values.map(codeSpan);
  const last = shown.pop();
  if (last === undefined) return '';
  return shown.length === 0 ? last : shown.join(', ') + ' and ' + last;
}

export function requirementItems(requirements: readonly Requirement[]): PageLine[] {
  return requirements.flatMap(({ id, text }) => textItem(codeSpan(id), text));
}

/** Each criterion under its label and the requirements it proves. */
export function criterionItems(criteria: readonly Criterion[]): PageLine[] {
  return criteria.flatMap(({ id, text, requirement_ids }) =>
    textItem(codeSpan(id) + ' (proves ' + inWords(requirement_ids) + ')', text),
  );
}

/** A cell of a table: a `|` in it, even inside a code span, would end the cell, so it is escaped (GFM, tables). */
const cell = (markdown: string) => markdown.replaceAll('|', '\\|');

export function ticketTable(tickets: Tickets | undefined): string[] | undefined {
  return (
    tickets && [
      '| Work item | Size (story points) | Waits for | Acceptance criteria it covers |',
      '| --- | --- | --- | --- |',
      ...tickets.map(
        (ticket) =>
          '| ' +
          [
            codeSpan(ticket.id),
            String(ticket.story_points),
            ticket.depends_on.length > 0 ? inWords(ticket.depends_on) : 'nothing',
            inWords(ticket.acceptance_ids),
          ]
            .map(cell)
            .join(' | ') +
          ' |',
      ),
    ]
  );
}

/** The table of the work items, as lines of the host; `undefined` without work items. */
export function hostTable(tickets: Tickets | undefined): PageLine[] | undefined {
  const table = ticketTable(tickets);
  return table && host(table);
}

/** What an absent part shows: the same words for every part but the independent review, which says what it lacks. */
const ABSENT: Partial<Record<PlanSectionKey, string>> = {
  independent_review: 'None: no review of this plan is recorded.',
};

/** One part: its title, the sentence that says what it holds, then its content or the words of an absent part. */
function section(form: PlanForm, key: PlanSectionKey, content: SectionContent, count?: number): PageLine[] {
  // The form lists every key once (its schema): each part has its words.
  const { title, lead } = form.sections.find((entry) => entry.key === key)!;
  return [
    ...host(['## ' + title + (count === undefined ? '' : ' (' + count + ')'), '', lead, '']),
    ...(content[key] ?? host([ABSENT[key] ?? 'None stated in the plan.'])),
  ];
}

/** A model of the review receipt: its provider, then its name. */
interface Actor {
  readonly provider: string;
  readonly model: string;
}

/** One review the receipt records: the model that drafted a document and the other model that reviewed it. */
export interface Review {
  readonly drafter: Actor;
  readonly reviewer: Actor;
}

/** One model or several, each named once, in words: `the model a`, `the models a and b`. */
function models(actors: readonly Actor[]): string {
  const named = [...new Set(actors.map(({ provider, model }) => provider + ' ' + model))];
  return (named.length === 1 ? 'the model ' : 'the models ') + inWords(named);
}

/** Words that open a sentence: their first letter in upper case. */
export const opening = (words: string) => words[0]!.toUpperCase() + words.slice(1);

/**
 * Who drafted the texts the receipt of the review binds, named by `drafted`, and who reviewed them, as the receipt
 * records them, and nothing else: without a receipt, the host knows neither (a proposal written by hand reaches the
 * same page). What no receipt binds, the policy and the scout questions, is the operator's (`operator` of the form).
 */
function provenance(drafted: string, reviews: readonly Review[]): string {
  if (reviews.length === 0)
    return 'Who drafted ' + drafted + ' on this page is not recorded, and no review of them is recorded.';
  return (
    opening(drafted) +
    ' on this page were drafted by ' +
    models(reviews.map(({ drafter }) => drafter)) +
    ' and reviewed by ' +
    models(reviews.map(({ reviewer }) => reviewer)) +
    '; no model reviewed a text it drafted.'
  );
}

/** What the review of the Define binds: the specification. */
export const SPECIFICATION_TEXTS = 'the requirements, criteria and work items';
/** What the review of the Plan binds besides: the plan's own text, its policy apart. */
export const PLAN_TEXTS = 'the goal, how it will be checked, the files and the risks';

export interface DocumentHead {
  readonly words: Pick<PlanForm['plan'], 'heading' | 'preface' | 'fingerprint'>;
  readonly name: string;
  readonly fingerprint: string;
  readonly run_id: string;
  /** The texts of the page a review receipt binds, in words. */
  readonly drafted: string;
  /** The reviews of the receipt behind those texts: none when the Plan has no receipt. */
  readonly reviews: readonly Review[];
  /** Whose is the rest of the page, when the page shows what no receipt binds. */
  readonly operator?: string;
}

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

/**
 * A whole document: the heading, what the reader holds, who wrote and reviewed its text, the fingerprint of the
 * contract it was laid out from and the planning run, then each part in the given order, then the words a reader may
 * not know. The fingerprint stands before any text of the data, so no text of the data can stand where a reader looks
 * for it.
 */
export function renderDocument(
  form: PlanForm,
  head: DocumentHead,
  keys: readonly PlanSectionKey[],
  content: SectionContent,
  counts: Partial<Record<PlanSectionKey, number>> = {},
): string {
  const parts = keys.map((key) => section(form, key, content, counts[key]));
  const lines: PageLine[] = [
    ...host([
      '# ' + head.words.heading + ': ' + codeSpan(head.name),
      '',
      head.words.preface,
      '',
      provenance(head.drafted, head.reviews),
      '',
      ...(head.operator === undefined ? [] : [head.operator, '']),
      '- ' + head.words.fingerprint + ' (SHA-256): ' + codeSpan(head.fingerprint),
      '- ' + form.run + ': ' + codeSpan(head.run_id),
      '',
    ]),
    ...parts.flatMap((part, index) => (index ? [...host(['']), ...part] : part)),
  ];
  return [...lines, ...host(glossary(form, lines))].map(({ text }) => text).join('\n') + '\n';
}

/**
 * The glossary of a page: the words the page itself says, and no other, or nothing when it says none. A word only a
 * quoted text says is the data's, and a term the page never says would only puzzle.
 */
export function glossary(form: PlanForm, lines: readonly PageLine[]): string[] {
  const said = words(hostWords(lines));
  const terms = form.glossary.terms.filter(({ term }) => says(said, term));
  if (terms.length === 0) return [];
  return [
    '',
    '## ' + form.glossary.title,
    '',
    ...terms.map(({ term, meaning }) => '- **' + term + '**: ' + meaning),
  ];
}

/** What `spec.md` is laid out from: the Define as Spec handed it off, and the digest of its source. */
export interface SpecificationSource {
  readonly step: string;
  readonly define_sha256: string;
  readonly handoff: DefineHandoff;
  /** The review of the Define the receipt records, when the Plan has one. */
  readonly review: Review | undefined;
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
      drafted: SPECIFICATION_TEXTS,
      reviews: source.review ? [source.review] : [],
    },
    // The form keeps the order of its own parts; `spec.sections` chooses which of them the specification holds.
    form.sections.map(({ key }) => key).filter((key) => (form.spec.sections as string[]).includes(key)),
    {
      requirements: requirementItems(handoff.requirements),
      acceptance: criterionItems(handoff.acceptance),
      tickets: hostTable(handoff.tickets),
    },
    { acceptance: handoff.acceptance.length },
  );
}

/** A Define file as Spec signs it (its LF included), its digest, the step it plans and the review of it, if any. */
export interface DefineDocument {
  readonly step: string;
  readonly define: string;
  readonly define_sha256: string;
  readonly review: Review | undefined;
}

/**
 * `spec.md` of a Define file: the one layout of the gate of the specification, where the operator accepts it before the
 * Plan is drafted, and of the bundle of the Plan, which must hold the same bytes (journal §333).
 */
export function specificationOfDefine(form: PlanForm, source: DefineDocument): string {
  const { handoff } = parseDefinePlanningReply([{ type: 'text', text: source.define }]);
  return renderSpecification(form, { ...source, handoff });
}
