// `report.md`, the report of a Step once its last review is over (journal, §287): what was built against the approved
// plan, the proof each review gave for each acceptance criterion, the checks played, who reviewed with which model and
// verdict, the findings left open, what is not proved, and the SHA-256 of each receipt it was laid out from. The host
// lays it out without a model, from the record and the texts it kept, in the words of the Plan form
// (`tools/plan/plan-form.json`, `report`), by the rule of the Plan's documents (journal, §282): no text a model wrote is
// ever Markdown, it is quoted in an indented code block. The record binds the SHA-256 of the page (`report_sha256`,
// step-report.ts), and the delivery makes it the body of the pull request at that digest alone.
import {
  codeSpan,
  glossary,
  host,
  pageText,
  say,
  type PageLine,
  type PlanForm,
  type ReportSectionKey,
} from '@architect-os/contracts';
import { built, outcome } from './report-built.js';
import { acceptance, checks, open, receipts, reviews } from './report-judged.js';
import type { ReportSource } from './report-source.js';

export type { KeptVerdict, ReportSource } from './report-source.js';

/** One part: its title, the sentence that says what it holds, then its lines. */
function part(form: PlanForm, key: ReportSectionKey, lines: readonly PageLine[]): PageLine[] {
  // The form lists every key once (its schema): each part has its words.
  const { title, lead } = form.report.sections.find((entry) => entry.key === key)!;
  return [...host([say`## ${title}`, say``, lead, say``]), ...lines];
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
  const admission =
    source.record.admission_sha256 === undefined
      ? say`none recorded`
      : codeSpan(source.record.admission_sha256);
  const lines: PageLine[] = [
    ...host([
      say`# ${report.heading}: ${codeSpan(source.record.step)}`,
      say``,
      report.preface,
      say``,
      report.quoted,
      say``,
      // Written as is: a code span of the host would code the backslash it shows (`codeSpan`).
      say`A character a person cannot see shows in a quoted text as its code, \`\\u{…}\`, and a backslash a text holds before \`u{\` shows as \`\\u{5c}\`: each code stands for one character the host coded.`,
      say``,
      say`- ${report.fingerprint} (SHA-256): ${admission}`,
      say``,
    ]),
    ...report.sections.flatMap(({ key }, index) => [
      ...host(index ? [say``] : []),
      ...part(form, key, parts[key]),
    ]),
  ];
  return [...lines, ...glossary(form.glossary.title, [...form.glossary.terms, ...report.terms], lines)];
}

/** `report.md`: the whole page, as the host commits it beside the record. */
export const renderReport = (form: PlanForm, source: ReportSource): string =>
  pageText(reportLines(form, source));
