// The strict schema of `scans.json` (journal, §421) and of what one job of `codebase-scan.yml` hands to the next.
import { z } from 'zod';
import type { NewAlerts } from '../application/scan.js';
import { BandsRefusal } from '../domain/bands.js';
import type { CommittedFile, Scans } from '../domain/scan.js';
import { json, words } from './bands-schema.js';

const area = () => z.string().regex(/^[a-z][a-z-]*$/);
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
      sessionBytes: count(),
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
    .refine(({ intent }) => Object.hasOwn(intent.sections, intent.evidence), {
      path: ['intent', 'evidence'],
    });

export const parseScans = (text: string): Scans => json(scansSchema(), text, 'SCANS_REFUSED');

/** The numbers of the alerts, as the job that published them wrote them. */
export const parseAlerts = (text: string): NewAlerts['alerts'] =>
  json(z.array(count()), text, 'SCAN_ALERTS_REFUSED');

/** The name of a part of a declared area. */
export function parsePart(name: string, { areas }: Scans): string {
  const id = /^([a-z-]+) [1-9]\d*$/.exec(name)?.[1];
  if (!areas.some((area) => area.id === id)) throw new BandsRefusal('SCAN_PART_UNKNOWN');
  return name;
}

/**
 * The committed files, as `git ls-tree -r -l -z HEAD` lists them: `<mode> <type> <object> <size>\t<path>`, each ended by a
 * zero byte, so that no path is quoted or cut (git-scm.com/docs/git-ls-tree, "OUTPUT FORMAT"). A link is no file to read.
 */
export function parseCommitted(text: string): CommittedFile[] {
  return text.split('\0').flatMap((entry, index, all) => {
    if (entry === '' && index === all.length - 1) return [];
    const read = /^(\d{6}) \w+ [0-9a-f]+ +(\d+|-)\t([^]+)/.exec(entry);
    if (read === null) throw new BandsRefusal('SCAN_FILES_REFUSED');
    const [, mode, size, path] = read;
    return mode!.startsWith('100') ? [{ path: path!, bytes: Number(size) }] : [];
  });
}
