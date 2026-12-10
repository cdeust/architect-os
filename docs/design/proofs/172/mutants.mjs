// One line per mutant of a Stryker JSON report (schema: node_modules/mutation-testing-report-schema): its place, its
// mutator and replacement, its verdict, how many scenarios cover it, and the scenario that killed it. The clear-text
// report names no killer, and a verdict proves something only by the scenario behind it (journal §172, proof 17).
// `node docs/design/proofs/172/mutants.mjs <report.json>`, called by replay.sh.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const names = new Map(
  Object.values(report.testFiles ?? {}).flatMap(({ tests }) => tests.map(({ id, name }) => [id, name])),
);
for (const [file, { mutants }] of Object.entries(report.files)) {
  for (const mutant of mutants) {
    const { line, column } = mutant.location.start;
    const killers = (mutant.killedBy ?? []).map((id) => names.get(id) ?? id).join(' ; ');
    console.log(
      `${basename(file)}:${line}:${column} ${mutant.mutatorName} ${JSON.stringify(mutant.replacement ?? '')} ` +
        `${mutant.status}, covered by ${(mutant.coveredBy ?? []).length}` +
        (killers === '' ? '' : `, killed by: ${killers}`),
    );
  }
}
