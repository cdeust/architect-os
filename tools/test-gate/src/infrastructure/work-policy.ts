import { z } from 'zod';
import type { WorkPolicy } from '../domain/work.js';
import type { ReadFailure } from '../domain/violation.js';
import { parseJson } from './json.js';

/** What the hosted gate measured of its own work (domain/work.ts), with the runs the numbers come from. */
export const HOSTED_WORK = 'tools/test-gate/hosted-work.json';

/**
 * Schema of tools/test-gate/hosted-work.json. A matrix of GitHub Actions holds at most 256 jobs
 * (docs.github.com/en/actions/reference/limits). Built when the file is read, inside a function: a schema at module
 * level is evaluated when the file is loaded, and the gate would then run the whole suite for each of its mutants.
 */
export function parseWorkPolicy(text: string): WorkPolicy | ReadFailure {
  const said = z.string().min(1);
  const duration = z.number().int().positive();
  return parseJson(
    z
      .strictObject({
        description: said,
        jobMs: duration,
        jobStartMs: duration,
        scenarioMs: duration,
        mutantMs: duration,
        runStartMs: duration,
        runnerRatio: z.number().min(1),
        runners: z.number().int().positive(),
        maxJobs: z.number().int().min(1).max(256),
        provenance: z.strictObject({
          runs: z.array(z.string().startsWith('https://github.com/')).min(1),
          jobMs: said,
          jobStartMs: said,
          scenarioMs: said,
          mutantMs: said,
          runStartMs: said,
          runnerRatio: said,
          runners: said,
          maxJobs: said,
          jobLimits: said,
          refresh: said,
        }),
      })
      .transform(({ description, provenance, ...policy }) => policy),
    text,
  );
}
