import { constants } from 'node:buffer';
import type { Decide } from '@architect-os/contracts';
import { z } from 'zod';
import { registryAnswer } from '../domain/decide.js';
import type { Lookup, Registry } from '../domain/ports.js';

// The shape of the CSL JSON of doi.org, recorded in fixtures/doi-org/ (docs/design/evidence-desk.md §5).
const TITLE = z.string().regex(/[\p{L}\p{N}]/u);
const ISSUED = z.object({ 'date-parts': z.tuple([z.tuple([z.int()], z.unknown())], z.unknown()) });
const RETRACTION = z.looseObject({ type: z.literal('retraction') });
const TIMEOUT_MS = 20_000;

/**
 * The address of a DOI: every character outside the unreserved set and `/` as the percent-encoded bytes of its UTF-8
 * form. A DOI with a segment `.` or `..` has none: the address would be that of another DOI, whose record would then
 * speak for this one (WHATWG URL, https://url.spec.whatwg.org/#double-dot-path-segment, encoded dots included).
 */
function addressOf(doi: string): string | undefined {
  const path = `/${doi.replace(/[^A-Za-z0-9._~/-]/gu, (character) =>
    [...Buffer.from(character)]
      .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)
      .join(''),
  )}`;
  const address = `https://doi.org${path}`;
  return new URL(address).pathname === path ? address : undefined;
}

/** The whole body, or undefined as soon as it passes `longest` bytes (the stream is then cancelled). */
async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  longest: number,
): Promise<Buffer | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > longest) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

type Found = Extract<Lookup, { kind: 'found' }>;

/** What an address gave: the record of an article, or why there is none. */
interface Reply {
  readonly status?: number;
  readonly detail?: string;
  readonly found?: Found;
}

export class DoiOrgRegistry implements Registry {
  /**
   * `timeout` is `AbortSignal.timeout`, injected so that the limit can be seen. It covers the body too: a registry that
   * stops answering is asked again by the next run. `longest` is what Node holds in one text: the record of an article
   * lists its authors and its references, thousands of them for a collaboration.
   */
  constructor(
    private readonly decide: Decide,
    private readonly fetchUrl: typeof fetch,
    private readonly timeout: (ms: number) => AbortSignal,
    private readonly longest = constants.MAX_STRING_LENGTH,
  ) {}

  async lookup(doi: string): Promise<Lookup> {
    const address = addressOf(doi);
    const { status, detail, found }: Reply = address === undefined ? {} : await this.ask(address);
    const kind = registryAnswer(this.decide, {
      askable: address !== undefined,
      absent: status === 404,
      titled: found !== undefined,
    });
    if (kind === 'unavailable') return { kind, detail: detail as string };
    return kind === 'found' ? (found as Found) : { kind };
  }

  private async ask(address: string): Promise<Reply> {
    let bytes: Buffer | undefined;
    try {
      const response = await this.fetchUrl(address, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.citationstyles.csl+json',
          'User-Agent': 'architect-os-evidence/0.1',
        },
        signal: this.timeout(TIMEOUT_MS),
      });
      const { status } = response;
      if (status !== 200) {
        // The status says it all: the transfer ends here, and a body that breaks changes nothing.
        await response.body?.cancel().catch(() => undefined);
        return { status, detail: `status ${status}` };
      }
      bytes = await readLimited(response.body, this.longest);
    } catch (error) {
      return { detail: `fetch failed: ${String(error)}` };
    }
    if (bytes === undefined) return { detail: `body is larger than ${this.longest} bytes` };
    let body: unknown;
    try {
      body = JSON.parse(bytes.toString('utf8'));
    } catch {
      return { detail: 'body is not JSON' };
    }
    const record = z.looseObject({}).safeParse(body);
    const fields: Record<string, unknown> = record.success ? record.data : {};
    const title = TITLE.safeParse(fields['title']);
    if (!title.success) return { detail: 'title is missing or holds no letter or digit' };
    const issued = ISSUED.safeParse(fields['issued']);
    const updatedBy = fields['updated-by'];
    return {
      found: {
        kind: 'found',
        title: title.data,
        year: issued.success ? issued.data['date-parts'][0][0] : null,
        retracted: Array.isArray(updatedBy) && updatedBy.some((entry) => RETRACTION.safeParse(entry).success),
      },
    };
  }
}
