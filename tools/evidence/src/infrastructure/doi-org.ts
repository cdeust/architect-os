import { z } from 'zod';
import type { Lookup, Registry } from '../domain/ports.js';

// The shape of the CSL JSON of doi.org, recorded in fixtures/doi-org/ (docs/design/evidence-desk.md §5).
const TITLE = z.string().regex(/[\p{L}\p{N}]/u);
const ISSUED = z.object({ 'date-parts': z.tuple([z.tuple([z.int()], z.unknown())], z.unknown()) });
const RETRACTION = z.looseObject({ type: z.literal('retraction') });

/**
 * doi.org sends a request for metadata to the service of the agency that registered the DOI. These are the ones it
 * documents for CSL JSON, and the only hosts the desk asks.
 * source: https://citation.doi.org/docs.html (Crossref, DataCite, mEDRA; api.crossref.org)
 * source: https://support.datacite.org/docs/datacite-content-resolver (data.crosscite.org)
 * source: https://www.medra.org/en/guide.htm (data.medra.org)
 */
const METADATA_ORIGINS = [
  'https://doi.org',
  'https://api.crossref.org',
  'https://data.crosscite.org',
  'https://data.medra.org',
];

/** source: https://fetch.spec.whatwg.org/#redirect-status */
const REDIRECTIONS = [301, 302, 303, 307, 308];

/** One answer of a service: where it sends the request on, or the text of the record it carries. */
interface Answered {
  readonly status: number;
  readonly location: string | null;
  readonly text: string | undefined;
}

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

  /**
   * One answer, and where it redirects to. Only a 200 carries the record, and only its body is read, to its end: any
   * other status is a verdict by itself, that a broken body must not change.
   */
  private async get(url: string): Promise<Answered> {
    const response = await this.fetchUrl(url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/vnd.citationstyles.csl+json',
        'User-Agent': 'architect-os-evidence/0.1',
      },
    });
    const read = response.status === 200;
    // Let go, so that its connection does not stay open; a body already broken says so again, which changes nothing.
    if (!read) void response.body?.cancel().catch(() => undefined);
    return {
      status: response.status,
      location: REDIRECTIONS.includes(response.status) ? response.headers.get('location') : null,
      text: read ? await response.text() : undefined,
    };
  }

  async lookup(doi: string): Promise<Lookup> {
    const path = `/${encodeDoi(doi)}`;
    let url = `https://doi.org${path}`;
    // A segment `.` or `..` would have the address name another DOI: no address of doi.org names this one.
    if (new URL(url).pathname !== path) return { kind: 'unknown' };
    // An address asked again is what ends a chain. Nothing else in an answer tells one that would never end from a long
    // one: each address is new, on a host the desk knows, and only the next answer says whether it is the last. Such a
    // chain takes one of these four services to misbehave; it keeps an address a turn, and ends with the command.
    const asked = new Set<string>();
    let answer: Answered;
    for (;;) {
      if (asked.has(url)) return { kind: 'unavailable', detail: `the redirections come back to ${url}` };
      asked.add(url);
      try {
        answer = await this.get(url);
        if (answer.location === null) break;
        url = new URL(answer.location, url).href;
      } catch (error) {
        return { kind: 'unavailable', detail: `fetch failed: ${String(error)}` };
      }
      const { origin } = new URL(url);
      if (!METADATA_ORIGINS.includes(origin)) return { kind: 'elsewhere', host: origin };
    }
    const { status, text } = answer;
    if (status === 404) return { kind: 'unknown' };
    if (text === undefined) return { kind: 'unavailable', detail: `status ${status}` };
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
