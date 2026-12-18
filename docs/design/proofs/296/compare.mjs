// The comparison of journal §296: the TS and JS findings of the pinned checker against the measure of the compiler.
// Usage: node compare.mjs fixed-3d48d6e-errors.txt typescript-over.tsv
// Prints, per kind, the findings both give, those of the compiler alone and those of the checker alone.
import { readFileSync } from 'node:fs';

const [errors, over] = process.argv.slice(2);
const KINDS = { FUNCTION_TOO_LONG: 'FN', PARAM_COUNT: 'PARAM', CLASS_TOO_LONG: 'CLASS' };
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;

function checker() {
  const found = { FN: new Set(), PARAM: new Set(), CLASS: new Set() };
  for (const row of readFileSync(errors, 'utf8').split('\n')) {
    const match = /^([A-Z_]+) +\(error\) +(\S+):(\d+):/.exec(row);
    if (match && KINDS[match[1]] && CODE.test(match[2])) found[KINDS[match[1]]].add(`${match[2]}:${match[3]}`);
  }
  return found;
}

function compiler() {
  const found = { FN: new Set(), PARAM: new Set(), CLASS: new Set() };
  for (const row of readFileSync(over, 'utf8').split('\n').filter(Boolean)) {
    const [kind, path, start] = row.split('\t');
    found[kind].add(`${path}:${start}`);
  }
  return found;
}

const [c, t] = [checker(), compiler()];
for (const kind of ['FN', 'PARAM', 'CLASS']) {
  const both = [...c[kind]].filter((key) => t[kind].has(key));
  const onlyCompiler = [...t[kind]].filter((key) => !c[kind].has(key));
  const onlyChecker = [...c[kind]].filter((key) => !t[kind].has(key));
  console.log(`${kind}\tboth ${both.length}\tcompiler alone ${onlyCompiler.length}\tchecker alone ${onlyChecker.length}`);
  for (const key of onlyChecker) console.log(`\tchecker alone: ${key}`);
}
