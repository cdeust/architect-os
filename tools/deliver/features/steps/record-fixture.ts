import { createHash } from 'node:crypto';
import type { StepRecordView } from '../../src/domain/pull-request.js';

// A Step record that the schema of packages/sandbox/src/step-record.ts accepts, for the scenarios of the delivery.

const digest = (digit: string): string => digit.repeat(64);

export const DEFAULT_ADMISSION_DIGEST = digest('4');

/** The report the Step laid out beside the record (journal, §287), as a commit of the scenarios holds it. */
export const STEP_REPORT = '# Report: `step`\n\nThe report of the step, as the host laid it out.\n';
/** Where a commit holds it. */
export const STEP_REPORT_PATH = 'steps/step/report.md';
/** Its SHA-256, which the record binds. */
export const STEP_REPORT_DIGEST = createHash('sha256').update(STEP_REPORT).digest('hex');

/** The step file of a first pass, as the commit holds it; the record binds its SHA-256. */
export const STEP_FILE = `${JSON.stringify({
  build: { model: 'claude-sonnet-5-6', effort: 'high', limitSeconds: 60 },
  scouts: [],
  checks: [],
  reviews: [],
})}\n`;
/** Where a commit holds it. */
export const STEP_FILE_PATH = 'steps/step/step.json';

/** The record of the step `step`: one check, one review that accepted its one criterion. */
export function stepRecord(step = 'step'): StepRecordView & Record<string, unknown> {
  return {
    step,
    startedAt: '2026-11-26T10:00:00.000Z',
    tree: { commit: 'c'.repeat(40), tree: 'd'.repeat(40), clean: true },
    inputs: { 'brief.md': digest('1'), 'step.json': createHash('sha256').update(STEP_FILE).digest('hex') },
    admission_sha256: DEFAULT_ADMISSION_DIGEST,
    report_sha256: STEP_REPORT_DIGEST,
    launcher: { 'prompts/build.md': digest('3') },
    sessions: [],
    checks: [{ name: 'types-deliver', passed: true, stopped: false, durationSeconds: 3 }],
    reviews: [
      { name: 'correctness', verdict: 'accept', findings: 0, criteria: [{ id: 'AC-1', status: 'met' }] },
    ],
    outcome: 'passed',
  };
}

/** The text a commit records for the record of `step`. */
export function stepRecordText(step = 'step'): string {
  return `${JSON.stringify(stepRecord(step), null, 2)}\n`;
}
