import { z } from 'zod';
import type { ReplayLimit } from '../domain/replay-limit.js';
import type { ReadFailure } from '../domain/violation.js';
import { parseJson } from './json.js';

/** What a whole-suite replay run was measured to cost, the ceiling `replay.limitMs` and the hard bound it holds. */
export const REPLAY_LIMIT = 'tools/test-gate/replay-limit.json';

/**
 * Schema of tools/test-gate/replay-limit.json. `limitMs` repeats `replay.limitMs` of gate.json, the ceiling of a
 * run: a copy that differs is refused here, and so are a ceiling under which the worst case of a mutant
 * (`hardBound.worstCaseRuns` runs at the ceiling and `hardBound.worstCaseExtraMs`) no longer holds in the timeout of
 * a replay lot less its reserve, and a measurement the alarm would already condemn. Built when the file is read, inside the function, as the schemas of hosted-lots.ts.
 */
export function parseReplayLimit(text: string | null, gateLimitMs: number): ReplayLimit | ReadFailure {
  if (text === null) return { failure: 'absent' };
  const said = z.string().min(1);
  const count = z.number().int().positive();
  const parsed = parseJson(
    z
      .strictObject({
        description: said,
        unit: z.literal('milliseconds'),
        limitMs: count,
        alarmRatio: z.number().gt(0).lt(1),
        measured: z.strictObject({ maxRunMs: count, scenarios: count }),
        hardBound: z.strictObject({
          lotTimeoutMinutes: count,
          reserveMinutes: count,
          worstCaseRuns: count,
          worstCaseExtraMs: count,
        }),
        provenance: z.strictObject({
          runs: z.array(z.string().startsWith('https://github.com/')).min(1),
          code: said,
          wholeSuiteRun: said,
          rule: said,
          worstCase: said,
          refresh: said,
        }),
      })
      .refine(({ limitMs }) => limitMs === gateLimitMs, {
        error: `limitMs differs from replay.limitMs ${gateLimitMs} of gate.json`,
        path: ['limitMs'],
      })
      .refine(
        ({ limitMs, hardBound }) =>
          hardBound.worstCaseRuns * limitMs + hardBound.worstCaseExtraMs <=
          (hardBound.lotTimeoutMinutes - hardBound.reserveMinutes) * 60_000,
        {
          error: 'the worst case of a mutant under limitMs is above the lot timeout less its reserve',
          path: ['hardBound'],
        },
      )
      .refine(({ alarmRatio, limitMs, measured }) => measured.maxRunMs <= alarmRatio * limitMs, {
        error: 'maxRunMs is above the alarm, alarmRatio times limitMs',
        path: ['measured', 'maxRunMs'],
      }),
    text,
  );
  if ('failure' in parsed) return parsed;
  const { limitMs, alarmRatio, measured } = parsed;
  return { limitMs, alarmRatio, maxRunMs: measured.maxRunMs, scenarios: measured.scenarios };
}
