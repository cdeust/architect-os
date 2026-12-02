import type { AdmissionReceiptView, Admissions } from '../domain/ports.js';
import type { Journal } from './in-memory-journal.js';

/** In-memory `Admissions` double keyed by `<step>-<digest>`. */
export class InMemoryAdmissions implements Admissions {
  private readonly receipts = new Map<string, AdmissionReceiptView>();

  constructor(private readonly journal: Journal) {}

  add(digest: string, receipt: AdmissionReceiptView): void {
    this.receipts.set(`${receipt.step}-${digest}`, receipt);
  }

  /** Fault injection: stores a receipt under a different step key to test caller step-name checks. */
  addForStep(step: string, digest: string, receipt: AdmissionReceiptView): void {
    this.receipts.set(`${step}-${digest}`, receipt);
  }

  receipt(step: string, digest: string): AdmissionReceiptView | undefined {
    this.journal.record('admission', step, digest);
    return this.receipts.get(`${step}-${digest}`);
  }
}
