import type { Sources } from './architecture-reader.js';
import { EXAMPLE_FILE } from './example-run.js';
import { readFacts } from './view-facts.js';

// The README says beside a picture what the picture says from the code: the real request it follows and the free space a
// first install needs. Both went stale while the picture did not, so they are read again here (journal §447).

/** What the README says beside a picture that the code, or the example the picture follows, does not say. */
export function readmeWordDefects(readme: string, sources: Sources): string[] {
  const defects: string[] = [];
  const facts = readFacts(sources.facts, sources, defects);
  const word = (fact: string) => facts.write(`{${fact}}`, (why) => void defects.push(`the README ${why}`));
  const example = JSON.parse(sources.readText(EXAMPLE_FILE) ?? '{}') as { pull?: number };
  for (const words of [
    `The names in the picture come from Intent ${example.pull},`,
    `more than **${word('room-for-runs')} free** on the runtime volume`,
    `**${word('room-at-home')} free** on your home volume`,
  ])
    if (!readme.includes(words)) defects.push(`the README does not say "${words}"`);
  const model = /\b(?:Fable|Haiku|Opus|Sonnet) \d+(?:\.\d+)?/.exec(readme);
  if (model)
    defects.push(`the README types the model ${model[0]}: name tools/plan/models.json, which decides it`);
  return defects;
}
