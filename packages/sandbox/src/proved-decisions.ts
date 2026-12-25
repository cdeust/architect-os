// The tables that the programs of `rattle/` printed, for the components that take a proved decision
// (docs/design/journal/453.md). This file has the facts and the answers, never the rule.
import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
// By the path of its source: the gate takes proved decisions in jobs that build nothing.
import { decisionsIn, type Decide } from '@architect-os/contracts/decision-table';

/**
 * The decisions of one program of `rattle/`, from the committed copy of what it prints. A fact keeps its name of
 * TypeScript: `samePass` is `same_pass` in the table. A question that the table has no answer for throws.
 */
export const provedIn =
  (program: string): Decide =>
  (decision, facts) => {
    // Beside this package, whether it is loaded from its source or from its build.
    const tables = join(dirname(findPackageJSON(import.meta.url)!), '../../rattle/tables');
    const table = readFileSync(join(tables, `${program}.tsv`), 'utf8');
    const named = Object.entries(facts).map(([name, fact]) => [
      name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      fact,
    ]);
    return decisionsIn(table)(decision, Object.fromEntries(named) as Parameters<Decide>[1]);
  };
