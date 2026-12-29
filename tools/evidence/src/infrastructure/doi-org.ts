import { z } from 'zod';
import type { Lookup, Registry } from '../domain/ports.js';

// The shape of the CSL JSON of doi.org, recorded in fixtures/doi-org/ (docs/design/evidence-desk.md §5).
const TITLE = z.string().regex(/[\p{L}\p{N}]/u);
const ISSUED = z.object({ 'date-parts': z.tuple([z.tuple([z.int()], z.unknown())], z.unknown()) });
const RETRACTION = z.looseObject({ type: z.literal('retraction') });

/** Every character outside the unreserved set and `/`, as the percent-encoded bytes of its UTF-8 form. */
function encodeDoi(doi: string): string {
  return doi.replace(/[^A-Za-z0-9._~/-]/gu, (character) =>
    [...Buffer.from(character)]
      .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)
      .join(''),
  );
}

export class DoiOrgRegistry implements Registry {
  constructor(private readonly fetchUrl: typeof fetch) {}

  async lookup(doi: string): Promise<Lookup> {
    let response: Response;
    try {
      response = await this.fetchUrl(`https://doi.org/${encodeDoi(doi)}`, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.citationstyles.csl+json',
          'User-Agent': 'architect-os-evidence/0.1',
        },
      });
    } catch (error) {
      return { kind: 'unavailable', detail: `fetch failed: ${String(error)}` };
    }
    if (response.status === 404) return { kind: 'unknown' };
    if (response.status !== 200) return { kind: 'unavailable', detail: `status ${response.status}` };
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { kind: 'unavailable', detail: 'body is not JSON' };
    }
    const record = z.looseObject({}).safeParse(body);
    const fields: Record<string, unknown> = record.success ? record.data : {};
    const title = TITLE.safeParse(fields['title']);
    if (!title.success)
      return { kind: 'unavailable', detail: 'title is missing or holds no letter or digit' };
    const issued = ISSUED.safeParse(fields['issued']);
    const updatedBy = fields['updated-by'];
    return {
      kind: 'found',
      title: title.data,
      year: issued.success ? issued.data['date-parts'][0][0] : null,
      retracted: Array.isArray(updatedBy) && updatedBy.some((entry) => RETRACTION.safeParse(entry).success),
    };
  }
}
