import type { Finding } from '../domain/finding.js';
import type { MutationReport } from '../domain/mutation.js';
import type { Known } from './first-run.js';
import type { PlannedMutant } from './gate-plan.js';
import { jsonText } from './json.js';
import { parseMutationReport } from './mutation-report.js';

/** The status of a mutant, and what its reader must know of it. */
interface Told {
  readonly status: string;
  readonly statusReason?: string;
  readonly killedBy?: readonly string[];
}

/**
 * The status the report gives a mutant. Pending is a mutant without a verdict, always red (rule 5): nothing proved what
 * failed on it, or it is set aside as equivalent and its scenarios do not pass. `killedBy` names the scenario that
 * failed on it twice, around a pass on the original, and nobody when its runs did not end or broke.
 */
function told(
  { key, mutant }: Pick<PlannedMutant, 'key' | 'mutant'>,
  seen: boolean,
  finding: Finding | undefined,
): Told {
  if (!seen) return { status: 'NoCoverage' };
  if (finding === undefined) throw new Error('mutant sans réponse : ' + key);
  if (finding.outcome === 'unproven') return { status: 'Pending', statusReason: finding.why };
  if (finding.outcome === 'passes')
    return mutant.ignored === null
      ? { status: 'Survived' }
      : { status: 'Ignored', statusReason: mutant.ignored };
  const { how, by } = finding;
  return mutant.ignored === null
    ? { status: how, killedBy: by }
    : {
        status: 'Pending',
        statusReason: `équivalence annoncée, mais ${how} ${by.join(', ')}`.trimEnd(),
        killedBy: by,
      };
}

/**
 * The mutation report of the plan, in the schema of mutation-testing-report-schema, from what the gate found of each
 * mutant: the one file `check` and the debt registry read. `config.mutate` names the files, and `gateNativeScope` what
 * was judged of each.
 */
export function mutantReport(
  { plan, coverage }: Known,
  found: ReadonlyMap<string, Finding>,
  read: (file: string) => string,
): { readonly text: string; readonly report: MutationReport } {
  const ids = new Map(plan.scenarios.map((scenario, index) => [scenario, String(index)]));
  const identified = (scenarios: Iterable<string>) => [...scenarios].map((one) => ids.get(one) as string);
  const files = plan.lots.map(({ file, mutants }) => [
    file,
    {
      language: 'typescript',
      source: read(file),
      mutants: mutants.map((mutant, index) => {
        const key = `${file}#${index + 1}`;
        const ran = coverage.get(key);
        const { killedBy = [], ...rest } = told(
          { key, mutant },
          ran === undefined || ran.atLoad || ran.scenarios.size > 0,
          found.get(key),
        );
        return {
          id: key,
          mutatorName: mutant.mutatorName,
          replacement: mutant.replacement,
          location: { start: mutant.start, end: mutant.end },
          ...rest,
          static: ran?.atLoad ?? false,
          coveredBy: identified(ran?.scenarios ?? []),
          killedBy: identified(killedBy),
        };
      }),
    },
  ]);
  const tests = new Map<string, { id: string; name: string; location: object }[]>();
  for (const [scenario, id] of ids) {
    const [feature, line] = scenario.split(':') as [string, string];
    const own = tests.get(feature) ?? [];
    own.push({ id, name: scenario, location: { start: { line: Number(line), column: 1 } } });
    tests.set(feature, own);
  }
  const text = jsonText({
    schemaVersion: '2',
    thresholds: { high: 100, low: 100 },
    config: { mutate: plan.lots.map(({ file }) => file) },
    gateNativeScope: plan.lots.map(({ file, whole, lines }) => ({ file, whole, lines })),
    files: Object.fromEntries(files),
    testFiles: Object.fromEntries([...tests].map(([feature, own]) => [feature, { tests: own }])),
  });
  // What is written above is what this reads: it has no failure to give.
  return { text, report: parseMutationReport(text) as MutationReport };
}
