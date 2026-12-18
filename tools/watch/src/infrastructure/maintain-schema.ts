// The strict schema of `tools/watch/maintain.json` (journal, §238), and the reader of the part of the intent form the
// writer needs. zod lives in infrastructure; the domain holds the types.
import { z } from 'zod';
import type { Parsed, Tiers } from '../domain/maintain.js';

/**
 * One line of fixed text: it opens with a letter and holds no character that could start Markdown structure in the
 * intent (a tag or a comment, a code span or a fence, a heading, an escape, a new line), so the text the operator reads
 * is the text the file holds. Titles and labels are checked against the form itself, when an intent is written.
 */
const line = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[A-Za-z][^\n\r<>`~#\\]*$/);
const id = () => z.string().regex(/^[a-z][a-z-]*$/);

/** The detectors of the judge of the full pass, each with the kind of claim it holds an intent for. */
const FULL_PASS_DETECTORS: ReadonlyMap<string, string> = new Map([
  ['mutation-full', 'new-replayed-survivors'],
  ['mutation-full-refused', 'refused-by-estimate'],
]);

/**
 * Literals only: what a tier may do is a floor the file cannot raise. The queue is the ceiling; there is no tier that
 * opens a pull request, and no session that starts without the operator.
 */
function tiersOf() {
  return z.tuple([
    z.strictObject({ name: z.literal('record'), session: z.literal('none'), writes: z.literal('run-log') }),
    z.strictObject({
      name: z.literal('diagnose'),
      session: z.literal('operator'),
      access: z.literal('read-only'),
    }),
    z.strictObject({
      name: z.literal('queue'),
      session: z.literal('none'),
      writes: z.literal('intent-held'),
      route: z.literal('operator-triage'),
    }),
  ]);
}

/** A detector: the job it reads, and what its failure does, with the text it writes for it. */
function detectorOf() {
  const job = { id: id(), workflow: z.enum(['watch.yml', 'mutation-full.yml']), job: id() };
  return z.discriminatedUnion('failure', [
    z.strictObject({ ...job, failure: z.literal('record') }),
    z.strictObject({ ...job, failure: z.literal('diagnose'), diagnosis: line(300) }),
    z.strictObject({
      ...job,
      failure: z.literal('queue'),
      finding: z.enum(['new-replayed-survivors', 'refused-by-estimate']).optional(),
      intent: z.strictObject({
        title: line(80),
        fields: z.record(z.string(), line(200)),
        sections: z.record(z.string(), line(600)),
        evidence: z.string(),
      }),
    }),
  ]);
}

function tiersSchema(): z.ZodType<Tiers> {
  return (
    z
      .strictObject({ version: z.literal(1), tiers: tiersOf(), detectors: z.array(detectorOf()).min(1) })
      .refine(({ detectors }) => new Set(detectors.map((d) => d.id)).size === detectors.length)
      // One detector per job of Watch. The judge of the full pass has one per kind of its claim, told by its id below.
      .refine(({ detectors }) => {
        const jobs = detectors.filter((d) => d.workflow === 'watch.yml').map((d) => d.job);
        return new Set(jobs).size === jobs.length;
      })
      .refine(({ detectors }) =>
        detectors.every((d) =>
          d.workflow === 'mutation-full.yml'
            ? // Only a queue detector holds a finding: the full judge's queue, by the finding its id names.
              d.job === 'mutation-full' && 'finding' in d && FULL_PASS_DETECTORS.get(d.id) === d.finding
            : !d.id.startsWith('mutation-full') && d.job !== 'mutation-full' && !('finding' in d),
        ),
      )
      .transform(({ detectors }) => ({ detectors }))
  );
}

export function parseTiers(raw: unknown): Parsed<Tiers> {
  const parsed = tiersSchema().safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}
