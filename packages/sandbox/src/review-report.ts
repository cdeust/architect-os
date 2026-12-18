// `report.md`, the report of a Step once its last review is over (journal, §287): what was built against the approved
// plan, the proof each review gave for each acceptance criterion, the checks played, who reviewed with which model and
// verdict, the findings left open, what is not proved, and the SHA-256 of each receipt it was laid out from. The host
// lays it out without a model, from the record and the texts it kept, in the words of the Plan form
// (`tools/plan/plan-form.json`, `report`), by the rule of the Plan's documents (journal, §282): no text a model wrote is
// ever Markdown, it is quoted in an indented code block. The record binds the SHA-256 of the page (`report_sha256`),
// and the delivery makes it the body of the pull request at that digest alone.
import {
  codeSpan,
  glossary,
  host,
  pageText,
  type PageLine,
  type PlanForm,
  type ReportSectionKey,
} from '@architect-os/contracts';
import { built, outcome } from './report-built.js';
import { acceptance, checks, open, receipts, reviews } from './report-judged.js';
import type { ReportSource } from './report-source.js';
import { buildRecord, type RecordParts, type StepRecord } from './step-record.js';

export type { KeptVerdict, ReportSource } from './report-source.js';

/** One part: its title, the sentence that says what it holds, then its lines. */
function part(form: PlanForm, key: ReportSectionKey, lines: readonly PageLine[]): PageLine[] {
  // The form lists every key once (its schema): each part has its words.
  const { title, lead } = form.report.sections.find((entry) => entry.key === key)!;
  return [...host(['## ' + title, '', lead, '']), ...lines];
}

/**
 * The lines of `report.md`, each with whose it is: the host's own, or a line of a text a session wrote, which the page
 * quotes (`PageLine`). Its glossary is last, from the host's lines alone.
 */
export function reportLines(form: PlanForm, source: ReportSource): PageLine[] {
  const { report } = form;
  const parts: Record<ReportSectionKey, readonly PageLine[]> = {
    outcome: host(outcome(source)),
    built: built(source),
    acceptance: acceptance(source),
    checks: checks(source),
    reviews: reviews(source),
    open: host(open(form, source)),
    receipts: host(receipts(source)),
  };
  const lines: PageLine[] = [
    ...host([
      '# ' + report.heading + ': ' + codeSpan(source.record.step),
      '',
      report.preface,
      '',
      report.quoted,
      '',
      '- ' +
        report.fingerprint +
        ' (SHA-256): ' +
        (source.record.admission_sha256 === undefined
          ? 'none recorded'
          : codeSpan(source.record.admission_sha256)),
      '',
    ]),
    ...report.sections.flatMap(({ key }, index) => [
      ...host(index ? [''] : []),
      ...part(form, key, parts[key]),
    ]),
  ];
  return [...lines, ...glossary(form.glossary.title, [...form.glossary.terms, ...report.terms], lines)];
}

/** `report.md`: the whole page, as the host commits it beside the record. */
export const renderReport = (form: PlanForm, source: ReportSource): string =>
  pageText(reportLines(form, source));

/**
 * The record of a step and its report, bound (journal, §287): the page is laid out from the record without the digest
 * of the page, then the record keeps the SHA-256 of the page, so neither reads a digest in the other.
 */
export function reportedRecord(
  form: PlanForm,
  parts: RecordParts,
  source: Omit<ReportSource, 'record'>,
): { record: StepRecord; report: string } {
  const report = renderReport(form, { ...source, record: buildRecord(parts) });
  return { record: buildRecord({ ...parts, report }), report };
}
