import type { Sources } from './architecture-reader.js';

// The committed file of the ruleset of main asks for the check aos-verdict, and the ruleset in force on GitHub does not
// until the owner applies that file. A document said both at once: that GitHub refuses a merge by hand without the
// check, and that it does not ask for it yet (journal §447). While the brick below is owed, a sentence that says what
// the ruleset, or a merge by hand, does with the check says which of the two it speaks of. Once the brick is ready, the
// words of the wait are refused in their turn. The gate has no network: what GitHub enforces is read by hand.

const OWED_BY = 'ruleset-applied';
const CLAIMS = /\bruleset\b|\bby hand\b/i;
/** The words of the wait, and those of the file: the second hold before and after the file is applied. */
const WAIT = /\b(?:once|until) the file is applied\b|\bdoes not ask for (?:it|`aos-verdict`) yet\b/i;
const FILE = /\bcommitted (?:file|ruleset)\b|\bruleset-main\.json\b/i;
const SENTENCE = /(?<=[.;|])\s+/;

/** Each sentence of `documents` that says of the ruleset in force what the brick of its application does not. */
export function rulesetWordDefects(documents: ReadonlyMap<string, string>, sources: Sources): string[] {
  const brick = Object(sources.bricks.get(`${OWED_BY}.json`)) as { status?: unknown; roadmap?: string[] };
  const ready = brick.status === 'ready';
  // The row of the roadmap says in its title what is owed.
  const titled = (sentence: string) => (brick.roadmap ?? []).some((title) => sentence.includes(title));
  const wrong = (sentence: string) =>
    sentence.includes('aos-verdict') &&
    (ready
      ? WAIT.test(sentence)
      : CLAIMS.test(sentence) && !WAIT.test(sentence) && !FILE.test(sentence) && !titled(sentence));
  const why = ready ? `as still to be applied, and the brick ${OWED_BY} is ready` : 'as if it were in force';
  return [...documents].flatMap(([path, text]) =>
    text
      .split('\n')
      .flatMap((line, i) =>
        line.split(SENTENCE).some(wrong) ? [`${path}:${i + 1} says aos-verdict of the ruleset ${why}`] : [],
      ),
  );
}
