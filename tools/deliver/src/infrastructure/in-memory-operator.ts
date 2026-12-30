import type { Operator } from '../domain/fork-ports.js';
import type { Journal } from './in-memory-journal.js';

/** `Operator` who answers what the scenario says, and keeps the pages it was shown. */
export class InMemoryOperator implements Operator {
  readonly pages: string[] = [];
  agrees = true;
  /** What happens elsewhere while the operator reads. */
  reading: () => void = () => undefined;

  constructor(private readonly journal: Journal) {}

  async confirms(page: string): Promise<boolean> {
    this.journal.record('confirms');
    this.pages.push(page);
    this.reading();
    return this.agrees;
  }
}
