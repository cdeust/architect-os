import { z } from 'zod';

// The forms of two documents a person reads: the intent an originator writes before Plan, and the Plan the operator
// approves. Each is one descriptive file of `tools/plan` (journal, §191): titles, order, and what is required.

/** A title or a label: one line of words, no Markdown, no comment delimiter, no surrounding space. */
const title = () => z.string().regex(/^[A-Za-z][A-Za-z0-9 ,'/()-]{0,62}[A-Za-z0-9)]$/);
/** Guidance written inside an HTML comment of the template: one line, never a comment delimiter. */
const prompt = () => z.string().regex(/^(?:(?!<!--|-->)[^\n\r])+$/);

const unique = (values: readonly string[]) =>
  // Stryker disable next-line MethodExpression: équivalent: titres et clés sont en ASCII (règle de title() et énumération des clés), où toUpperCase et toLowerCase forment les mêmes classes.
  new Set(values.map((value) => value.toLowerCase())).size === values.length;

const intentFormSchema = () =>
  z
    .strictObject({
      version: z.literal(1),
      /** The first line of an intent is `# <heading>: <its title>`. */
      heading: title(),
      title_prompt: prompt(),
      /** The lines `<label>: <value>` under the heading, in this order (the playbook's author and status). */
      fields: z.array(
        z.strictObject({
          label: title(),
          required: z.boolean(),
          prompt: prompt(),
          /**
           * The closed list of a field's values, when it has one: any other value is refused. `accepted` says which
           * the host plans; an intent whose field holds another one is refused by its label. `prompt` says when a
           * value is given; the template writes each value with it after the field's prompt.
           */
          values: z
            .array(
              z.strictObject({
                value: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/),
                accepted: z.boolean(),
                prompt: prompt(),
              }),
            )
            .min(1)
            .refine((values) => unique(values.map(({ value }) => value)))
            .refine((values) => values.some(({ accepted }) => accepted))
            .optional(),
        }),
      ),
      /** The `## <title>` parts, in this order. `spec` names the field of Spec's feature form the part answers. */
      sections: z.array(
        z.strictObject({
          title: title(),
          required: z.boolean(),
          prompt: prompt(),
          spec: title().optional(),
        }),
      ),
    })
    .refine(({ fields }) => unique(fields.map(({ label }) => label)))
    .refine(({ sections }) => unique(sections.map((section) => section.title)))
    // At least one part is required, so a form always has one.
    .refine(({ sections }) => sections.some(({ required }) => required));

export type IntentForm = z.infer<ReturnType<typeof intentFormSchema>>;

export function parseIntentForm(raw: unknown): IntentForm {
  return intentFormSchema().parse(raw);
}

/**
 * The parts the host renders in an approved Plan. Closed: a form orders and titles them, never drops one, so nothing
 * the operator approves (the execution policy first) can be hidden from the displayed document.
 */
export const PLAN_SECTION_KEYS = [
  'objective',
  'verification',
  'requirements',
  'tickets',
  'acceptance',
  'files',
  'risks',
  'policy',
  'scout_questions',
  'independent_review',
] as const;
export type PlanSectionKey = (typeof PLAN_SECTION_KEYS)[number];

/**
 * A sentence the host writes as it stands into a Markdown document a person reads on GitHub (journal, §282): one line
 * that starts with a capital letter and ends with a full stop, of letters, digits, spaces and the punctuation of prose.
 * No character that Markdown or HTML reads as structure (`*`, `_`, `` ` ``, `[`, `]`, `<`, `>`, `|`, `#`, `\`, `&`,
 * `~`), so the words of the form can only ever be words.
 */
const sentence = () => z.string().regex(/^[A-Z][A-Za-z0-9 ,.;:'()/-]{0,398}\.$/);

/** The words of one rendered document: its heading, what the reader is holding, and the label of its fingerprint. */
const documentWords = () => z.strictObject({ heading: title(), preface: sentence(), fingerprint: title() });

const planFormSchema = () =>
  z
    .strictObject({
      version: z.literal(1),
      /**
       * `plan.md`, the document the operator approves and the host commits with the Step. `operator`: whose are the
       * policy and the scout questions, which no review receipt binds (journal, §282).
       */
      plan: documentWords().extend({ operator: sentence() }),
      /** `spec.md`, the specification alone: the parts of `sections` that come from the Define, in the form's order. */
      spec: documentWords().extend({
        sections: z.array(z.enum(['requirements', 'acceptance', 'tickets'])).min(1),
      }),
      /** The label of the planning run that produced the Define. */
      run: title(),
      /**
       * `required`: a Plan whose producer gives nothing for the part is refused by its title; otherwise the part is
       * shown with `None`. It never decides whether the part is shown. `lead`: the sentence under the title that says
       * what the part holds.
       */
      sections: z
        .array(
          z.strictObject({
            key: z.enum(PLAN_SECTION_KEYS),
            title: title(),
            lead: sentence(),
            required: z.boolean(),
          }),
        )
        .length(PLAN_SECTION_KEYS.length),
      /** Every word of the documents a reader may not know, with its meaning: no jargon is left undefined. */
      glossary: z.strictObject({
        title: title(),
        terms: z.array(z.strictObject({ term: title(), meaning: sentence() })).min(1),
      }),
    })
    .refine(({ sections }) => unique(sections.map(({ key }) => key)))
    .refine(({ sections }) => unique(sections.map((section) => section.title)))
    .refine(({ spec }) => unique(spec.sections))
    .refine(({ glossary }) => unique(glossary.terms.map(({ term }) => term)));

export type PlanForm = z.infer<ReturnType<typeof planFormSchema>>;

export function parsePlanForm(raw: unknown): PlanForm {
  return planFormSchema().parse(raw);
}
