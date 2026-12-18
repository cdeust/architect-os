// The report of a Step bound to its record (journal, §287). Before any session, the Step reads what the page is laid
// out from besides the record: the Plan form of its launcher, by its bytes, and what the admitted target description
// asks of the delivery. Once the last review is over, the page is laid out from the record without the digest of the
// page, then the record keeps the SHA-256 of the page, and that of the form among the files of the launcher: neither
// reads a digest in the other.
import { parsePlanForm, type PlanForm } from '@architect-os/contracts';
import type { DeliveryDemands } from './delivery-target.js';
import { renderReport } from './review-report.js';
import { PLAN_FORM_FILE, type ReportSource } from './report-source.js';
import { buildRecord, type RecordParts, type StepRecord } from './step-record.js';

/** What the Step reads for its report before any session. */
export interface ReportInputs {
  readonly form: PlanForm;
  /** The text of the form, whose SHA-256 the record keeps. */
  readonly formText: string;
  readonly demands: DeliveryDemands;
}

/** Where the Step reads them: the text of the Plan form, and the demands of the admitted target, `undefined` if refused. */
export interface ReportReaders {
  readonly planForm: () => string;
  readonly deliveryDemands: () => DeliveryDemands | undefined;
}

/**
 * What the report is laid out from, or the name of the refusal of the step: a form that cannot be read or that its
 * schema refuses (`STEP_FORM_INVALID`), a target description that is no longer the admitted one (`STEP_REPORT_TARGET`).
 */
export function reportInputs(readers: ReportReaders): ReportInputs | string {
  let formText: string;
  let form: PlanForm;
  try {
    formText = readers.planForm();
    form = parsePlanForm(JSON.parse(formText));
  } catch {
    return 'STEP_FORM_INVALID: ' + PLAN_FORM_FILE;
  }
  const demands = readers.deliveryDemands();
  return demands === undefined ? 'STEP_REPORT_TARGET' : { form, formText, demands };
}

/** The record of a step and its report, bound: the form among the files of the launcher, the page by its SHA-256. */
export function reportedRecord(
  inputs: ReportInputs,
  parts: RecordParts,
  source: Omit<ReportSource, 'record' | 'demands'>,
): { record: StepRecord; report: string } {
  const bound = { ...parts, launcher: { ...parts.launcher, [PLAN_FORM_FILE]: inputs.formText } };
  const report = renderReport(inputs.form, {
    ...source,
    demands: inputs.demands,
    record: buildRecord(bound),
  });
  return { record: buildRecord({ ...bound, report }), report };
}
