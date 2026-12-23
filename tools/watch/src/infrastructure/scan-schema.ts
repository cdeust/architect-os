// The strict schema of `scans.json` (journal, §421) and of what one job of `codebase-scan.yml` hands to the next.
import { z } from 'zod';
import type { NewAlerts } from '../application/scan.js';
import type { Scans } from '../domain/scan.js';
import { json, words } from './bands-schema.js';

const area = () => z.string().regex(/^[a-z][a-z-]{0,39}$/);
const count = () => z.int().min(1);
/** An expression over paths. One the engine cannot read is refused with the file, not when a run needs it. */
const paths = () =>
  z.string().superRefine((source, context) => {
    try {
      RegExp(source);
    } catch {
      context.addIssue(source);
    }
  });

const scansSchema = (): z.ZodType<Scans> =>
  z
    .strictObject({
      version: z.literal(1),
      workflow: z.literal('codebase-scan.yml'),
      repository: z.literal('cdeust/architect-os'),
      branch: z.literal('main'),
      events: z.tuple([z.literal('schedule'), z.literal('workflow_dispatch')]),
      perWeek: count(),
      areas: z.array(z.strictObject({ id: area(), files: paths(), everyDays: count() })).min(1),
      unscanned: paths(),
      intent: z.strictObject({
        title: words(),
        fields: z.record(z.string(), words()),
        sections: z.record(z.string(), words()),
        evidence: z.string(),
      }),
    })
    .refine(({ areas }) => new Set(areas.map(({ id }) => id)).size === areas.length, { path: ['areas'] })
    // A budget below the rhythm would never let every area be read when it is due.
    .refine(({ areas, perWeek }) => areas.reduce((sum, { everyDays }) => sum + 7 / everyDays, 0) <= perWeek, {
      path: ['perWeek'],
    })
    .refine(({ intent }) => Object.hasOwn(intent.sections, intent.evidence), {
      path: ['intent', 'evidence'],
    });

export const parseScans = (text: string): Scans => json(scansSchema(), text, 'SCANS_REFUSED');

/** The numbers of the alerts, as the job that published them wrote them. */
export const parseAlerts = (text: string): NewAlerts['alerts'] =>
  json(z.array(count()), text, 'SCAN_ALERTS_REFUSED');
