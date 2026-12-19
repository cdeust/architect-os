import { z } from 'zod';
import type { Throughput } from '../domain/full-pass.js';
import type { ReadFailure } from '../domain/violation.js';
import { parseJson } from './json.js';

// The schemas are built when a file is read, by these functions: a schema at module level is evaluated once, when the
// file is loaded, and the mutation run would replay the whole suite for each of its mutants (hosted-lots.ts).

/**
 * The terms of the throughput: every one a positive integer, a spread a mean with its deviation, every share a count
 * of the mutants observed.
 */
function throughputTerms() {
  const term = z.number().int().positive();
  const spread = z.strictObject({ meanMs: term, sdMs: z.number().int().nonnegative() });
  const share = z
    .strictObject({ count: z.number().int().nonnegative(), observed: term })
    .refine(({ count, observed }) => count <= observed, 'une part compte au plus ce qui a été observé');
  return {
    concurrentJobs: term,
    reservedForGates: term,
    workersPerRunner: term,
    replayProcesses: term,
    planPickupMs: term,
    lanePickup: spread,
    replayPickup: spread,
    judgePickupMs: term,
    planMs: term,
    laneSetupMs: term,
    suiteRun: spread,
    suiteScenarios: term,
    coveredMs: term,
    staticMs: term,
    staticWholeSuite: share,
    staticShare: share,
    replaySetupMs: term,
    replayVerdictMs: term,
    replayTimeoutMs: term,
    replayTimeout: share,
    replayStaticMs: term,
    replayStaticWholeSuite: share,
    judgeMs: term,
  };
}

type Term = keyof ReturnType<typeof throughputTerms>;

/**
 * Schema of tools/test-gate/full-pass-throughput.json: its terms, each with the measurement it comes from, at least one
 * job left to the pass, and a lower bound named only among the terms.
 */
function throughputSchema() {
  const said = z.string().min(1);
  const terms = throughputTerms();
  const names = Object.keys(terms) as Term[];
  return (
    z
      .strictObject({
        description: said,
        unit: z.literal('milliseconds'),
        ...terms,
        lowerBounds: z.array(z.enum(names)),
        provenance: z.strictObject({
          runs: z.array(z.string().startsWith('https://github.com/')).min(1),
          ...(Object.fromEntries(names.map((name) => [name, said])) as Record<Term, typeof said>),
        }),
      })
      .refine(
        ({ concurrentJobs, reservedForGates }) => reservedForGates < concurrentJobs,
        'reservedForGates laisse au moins un job au passage complet',
      )
      // A lane per free job at most, and a matrix of GitHub Actions holds at most 256 jobs.
      .refine(
        ({ concurrentJobs, reservedForGates }) => concurrentJobs - reservedForGates <= 256,
        'concurrentJobs moins reservedForGates : 256 lots au plus dans une matrice',
      )
  );
}

/** The throughput of tools/test-gate/full-pass-throughput.json (journal 272), or why it is refused. */
export function parseThroughput(text: string): Throughput | ReadFailure {
  return parseJson(throughputSchema(), text);
}
