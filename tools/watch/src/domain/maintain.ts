// Maintain (journal, §238): what a scheduled run found becomes, by the tiers of `tools/watch/maintain.json`, a line of
// its log, a read-only diagnosis the operator owes, or an intent left in a queue the operator triages. Never more: the
// tiers hold no route to a pull request and no session the operator did not start.

/** What a schema makes of a parsed file: the value, or a refusal. */
export type Parsed<T> = { ok: true; value: T } | { ok: false };

/** The three tiers, lowest first. Each tier does what the one below does, then its own part. */
export const TIERS = ['record', 'diagnose', 'queue'] as const;
export type TierName = (typeof TIERS)[number];

/** What GitHub gives as the result of a job a later job needs (`needs.<job>.result`). */
export const RESULTS = ['success', 'failure', 'cancelled', 'skipped'] as const;
export type Result = (typeof RESULTS)[number];

/** The text of the queued intent for one detector: fixed text from the committed file, by title of the form. */
export interface QueuedText {
  readonly title: string;
  /** Free fields of the form (those without a closed list), by label. */
  readonly fields: Readonly<Record<string, string>>;
  /** Parts of the form, by title. */
  readonly sections: Readonly<Record<string, string>>;
  /** The part that receives the facts of the run. */
  readonly evidence: string;
}

interface Job {
  readonly id: string;
  /** The workflow file and the job whose result is the finding. */
  readonly workflow: string;
  readonly job: string;
}
/** What a failure of the job becomes; any other result stays at `record`. */
export type Detector =
  | (Job & { readonly failure: 'record' })
  | (Job & { readonly failure: 'diagnose'; readonly diagnosis: string })
  | QueueDetector;
export type QueueDetector = Job & {
  readonly failure: 'queue';
  readonly intent: QueuedText;
  /** On the full mutation pass, the kind of claim of its judge this detector holds an intent for. */
  readonly finding?: MutationFinding;
};

export interface Tiers {
  readonly detectors: readonly Detector[];
}

/**
 * The part of the intent form (journal §191) the writer needs: the heading, the fields with their closed lists, the
 * parts. Structural, so that the form stays the only source of every title, label and value.
 */
export interface FormView {
  readonly heading: string;
  readonly fields: readonly {
    readonly label: string;
    readonly required: boolean;
    readonly values?: readonly { readonly value: string; readonly accepted: boolean }[];
  }[];
  readonly sections: readonly { readonly title: string; readonly required: boolean }[];
}

/** A named refusal; `part` is a title, a label or an identifier of the files, never text a run produced. */
export class MaintainRefusal extends Error {
  constructor(code: string, part?: string) {
    super(part === undefined ? code : `${code}: ${part}`);
  }
}

/** The facts of a run the writer may state: all typed, none read from what a detector printed. */
/** The two outcomes of a red full mutation pass that hold an intent (docs/design/journal/272.md). */
export type MutationFinding = 'new-replayed-survivors' | 'refused-by-estimate';
interface MutationRun {
  readonly commit: string;
  readonly artifact: string;
  readonly archive: string;
}
export type MutationEvidence =
  | (MutationRun & {
      readonly kind: 'new-replayed-survivors';
      readonly report: string;
      readonly registry: string;
      readonly replay: string;
      readonly added: number;
      readonly fingerprint: string;
    })
  | (MutationRun & {
      readonly kind: 'refused-by-estimate';
      readonly lanes: number;
      readonly estimateMs: number;
      readonly hourMs: number;
      /** The lower bounds that refused an estimate under the hour; none when it reached the hour. */
      readonly lowerBounds: readonly string[];
      readonly throughput: string;
      /** What decides the estimate changed since the scheduled pass before: the refusal is new, not held already. */
      readonly standing: boolean;
    });
export interface RunFacts {
  readonly mutation?: MutationEvidence;
  readonly run: string;
  readonly day: string;
  /** Present for hosted attempts; older non-hosted replays carry only the run. */
  readonly attempt?: string;
}

/**
 * Product evidence from the named detector, not the conclusion of its enclosing job.
 * An absent output includes setup, evaluator and transport errors. It cannot confirm a finding.
 */
export type Finding = 'confirmed' | 'clear' | 'unavailable';
/**
 * What a detector found in a run: a finding, or `held`, one an earlier run already held an intent for and unchanged
 * since (a full pass refused by the same estimate, journal 272), which holds no second one.
 */
export type DetectorFinding = Finding | 'held';

/** A failure can justify a diagnosis by itself, but never a queued intent about a product finding. */
export function tierOf(detector: Detector, result: Result, finding?: DetectorFinding): TierName {
  if (result !== 'failure') return 'record';
  if (detector.failure !== 'queue') return detector.failure;
  return finding === 'confirmed' ? 'queue' : 'record';
}

/** The value of a key the record holds itself, never one it inherits (`toString`, `constructor`). */
const own = (record: Readonly<Record<string, string>>, key: string): string | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** The paragraph that names the archive of the judge's reports, in the evidence of either claim of the full pass. */
function archiveOf(m: MutationEvidence): string {
  return 'Report archive ' + m.artifact + ' (SHA-256): ' + m.archive;
}

type Intent = QueueDetector['intent'];
type HeldField = FormView['fields'][number] & { readonly hold: string | undefined };

/**
 * The fields of the form, each with the first value of its closed list the form does not accept, once every label and
 * title the intent names is the form's own. A form with no value it refuses to plan would let the queue hand over an
 * intent the host plans as it is.
 */
function heldFields(form: FormView, text: Intent): HeldField[] {
  const labels = new Set(form.fields.map(({ label }) => label));
  for (const label of Object.keys(text.fields))
    if (!labels.has(label)) throw new MaintainRefusal('MAINTAIN_FIELD_UNKNOWN', label);
  const titles = new Set(form.sections.map(({ title }) => title));
  for (const title of [...Object.keys(text.sections), text.evidence])
    if (!titles.has(title)) throw new MaintainRefusal('MAINTAIN_SECTION_UNKNOWN', title);
  const fields = form.fields.map((field) => ({
    ...field,
    hold: field.values?.find(({ accepted }) => !accepted)?.value,
  }));
  if (!fields.some(({ hold }) => hold !== undefined)) throw new MaintainRefusal('MAINTAIN_FORM_NO_HOLD');
  return fields;
}

/** The line of each field: the intent's own text, or the held value of a closed list, which the intent may not set. */
function fieldLines(fields: readonly HeldField[], text: Intent): string[] {
  const lines: string[] = [];
  for (const { label, required, values, hold } of fields) {
    if (values !== undefined && Object.hasOwn(text.fields, label))
      throw new MaintainRefusal('MAINTAIN_FIELD_CLOSED', label);
    const value = values === undefined ? own(text.fields, label) : hold;
    if (value !== undefined) lines.push(`${label}: ${value}`);
    else if (required) throw new MaintainRefusal('MAINTAIN_FIELD_MISSING', label);
  }
  return lines;
}

/** The evidence of the intent: the run that detected it, and the claim of the full pass it holds, if any. */
function evidenceOf(detector: QueueDetector, facts: RunFacts): string {
  const attempt = facts.attempt === undefined ? '' : `, attempt ${facts.attempt}`;
  const source = `Detected by ${detector.workflow}, job ${detector.job}, run ${facts.run}${attempt}, on ${facts.day}.`;
  const m = facts.mutation;
  return m === undefined
    ? source
    : m.kind === 'new-replayed-survivors'
      ? [
          source,
          'Commit: ' + m.commit + '. New survivors: ' + m.added + '.',
          archiveOf(m),
          'Mutation report SHA-256: ' + m.report,
          'Replay SHA-256: ' + m.replay,
          'Committed registry SHA-256: ' + m.registry,
          'New identities SHA-256: ' + m.fingerprint,
        ].join('\n\n')
      : [
          source,
          `Commit: ${m.commit}. Refused by its estimate: ${m.lanes} lanes, ${Math.ceil(m.estimateMs / 60_000)} minutes estimated, against a target under ${m.hourMs / 60_000} minutes` +
            (m.lowerBounds.length === 0 ? '.' : `, on the lower bounds ${m.lowerBounds.join(', ')}.`),
          archiveOf(m),
          'Throughput SHA-256: ' + m.throughput,
        ].join('\n\n');
}

/**
 * The queued intent of a detector, in the form's order: `# <heading>: <title>`, the field lines, then each part. A
 * field with a closed list takes the first value the form does not accept, so the host will not plan the intent until
 * the operator moves it to an accepted one.
 */
export function queuedIntent(form: FormView, detector: QueueDetector, facts: RunFacts): string {
  const text = detector.intent;
  const lines = [`# ${form.heading}: ${text.title}`, '', ...fieldLines(heldFields(form, text), text)];
  const evidence = evidenceOf(detector, facts);
  for (const { title, required } of form.sections) {
    const paragraphs = [own(text.sections, title), title === text.evidence ? evidence : undefined].filter(
      (paragraph) => paragraph !== undefined,
    );
    if (paragraphs.length > 0) lines.push('', `## ${title}`, '', paragraphs.join('\n\n'));
    else if (required) throw new MaintainRefusal('MAINTAIN_SECTION_MISSING', title);
  }
  return `${lines.join('\n')}\n`;
}
