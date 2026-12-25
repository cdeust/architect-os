// Where the watch finds the tables of `rattle/tables` (journal, §430). The rule of reading is `decisionsIn` of
// packages/contracts.
import { decisionsIn } from '@architect-os/contracts/decision-table';
import { BandsRefusal } from '../domain/bands.js';
import type { Decide } from '../domain/decision.js';
import type { Files } from '../domain/ports.js';

/** The decisions of one program of `rattle/`, from the committed copy of what it prints. */
export function decisionsOf(files: Files, program: string): Decide {
  const path = `rattle/tables/${program}.tsv`;
  const text = files.read(path);
  if (text === undefined) throw new BandsRefusal('DECISIONS_ABSENT', path);
  return decisionsIn(text);
}
