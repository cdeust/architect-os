// What one file holds of all that is cited of it, in one reading (journal 427). A session chooses the file and how many
// times it cites it: the file is read once, by pieces, and neither its text nor the list of its lines is ever held.
import { quoteSearch, type QuoteSearch } from './quote-search.js';

/** What is asked of a file: the texts looked for, by line from 1. */
export type Asked = Map<number, Set<string>>;

/** Adds `text` to what is asked of `line`. */
export function ask(asked: Asked, line: number, text: string): void {
  asked.set(line, (asked.get(line) ?? new Set()).add(text));
}

export interface ReadFile {
  /** How many lines it has: a final line feed begins no other. */
  readonly lines: number;
  /** The quotes each line holds, among those looked for on it. */
  readonly quotes: Asked;
  /** The steps of the body of each scenario, among those looked for: no entry for a line that is no scenario title. */
  readonly steps: Asked;
}

/** The title of a Gherkin scenario. */
const scenarioTitle = (text: string): boolean =>
  /^(Scenario|Scenario Outline|Scenario Template|Example):/.test(text);

/**
 * What ends the body of a scenario: the next title, or a rule, whose description is free text. A background follows a
 * scenario only after a rule, and a tag precedes a title: neither ends a body earlier.
 */
const bodyEnd = (text: string): boolean => scenarioTitle(text) || text.startsWith('Rule:');

/**
 * Reads a file once. `quotes` gives the texts looked for in each line, `steps` those looked for in the body of the
 * scenario whose title is on each line, a whole line but for the spaces around it. `pieces` are the bytes of the file in
 * order, each one valid until the next is asked for. A line is decoded as UTF-8 only when something is asked of it, a
 * piece at a time; only a line of the scenarios asked about is held, one at a time.
 */
export function readCitedFile(pieces: Iterable<Uint8Array>, quotes: Asked, steps: Asked): ReadFile {
  const read = { lines: 0, quotes: new Map(), steps: new Map() } satisfies ReadFile & { lines: number };
  // A byte order mark is part of the line that carries it.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  /** The line being read: what is looked for in it, and its text when a scenario may need it. */
  let line: { search: QuoteSearch | undefined; wanted: string[]; text: string | undefined } | undefined;
  /** The scenario whose body is being read: the line of its title. */
  let body: number | undefined;

  const begin = () => {
    read.lines += 1;
    const wanted = [...(quotes.get(read.lines) ?? [])];
    return {
      wanted,
      search: wanted.length === 0 ? undefined : quoteSearch(wanted),
      text: body !== undefined || steps.has(read.lines) ? '' : undefined,
    };
  };
  const take = (current: NonNullable<typeof line>, bytes: Uint8Array, last: boolean) => {
    if (current.search === undefined && current.text === undefined) return;
    const text = decoder.decode(bytes, { stream: !last });
    current.search?.push(text);
    if (current.text !== undefined) current.text += text;
  };
  const end = ({ search, wanted, text }: NonNullable<typeof line>) => {
    search?.found().forEach((held, at) => {
      if (held) ask(read.quotes, read.lines, wanted[at]!);
    });
    const written = text?.trim();
    if (written === undefined) return;
    if (bodyEnd(written)) body = undefined;
    if (body !== undefined && steps.get(body)!.has(written)) ask(read.steps, body, written);
    if (steps.has(read.lines) && scenarioTitle(written)) {
      body = read.lines;
      read.steps.set(body, new Set());
    }
  };

  for (const piece of pieces) {
    for (let from = 0; from < piece.length;) {
      line ??= begin();
      const feed = piece.indexOf(0x0a, from);
      const to = feed === -1 ? piece.length : feed;
      take(line, piece.subarray(from, to), feed !== -1);
      if (feed !== -1) {
        end(line);
        line = undefined;
      }
      from = to + 1;
    }
  }
  if (line !== undefined) {
    take(line, new Uint8Array(), true);
    end(line);
  }
  return read;
}
