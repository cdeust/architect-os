import type { Sources } from './architecture-reader.js';
import { LOOP, PICTURES, README, START } from './embedded-views.js';
import { EXAMPLE_FILE } from './example-run.js';
import { FAMILIES, readFacts } from './view-facts.js';

// A page says beside a picture what the picture says from the code: the real request it follows, the pull request that
// delivered it and the free space a first install needs. They went stale while the picture did not, so they are read
// again here (journal §447), on the page that says each of them (journal §501).

/** What each page must say, from the code and from the run the pictures follow. */
function wordsOf(sources: Sources, defects: string[]): Record<string, string[]> {
  const facts = readFacts(sources.facts, sources, defects);
  const word = (fact: string) => facts.write(`{${fact}}`, (why) => void defects.push(`${START} ${why}`));
  const { pull, delivered } = JSON.parse(sources.readText(EXAMPLE_FILE) ?? '{}') as Record<string, number>;
  const linked = (name: string, n: number | undefined) =>
    `[${name} #${n}](https://github.com/cdeust/architect-os/pull/${n})`;
  return {
    [README]: [
      linked('Intent', pull),
      linked('merged', delivered),
      `more than **${word('room-for-runs')} free**`,
    ],
    [LOOP]: [`The names in the picture come from Intent ${pull},`],
    [START]: [
      `more than **${word('room-for-runs')} free** on the runtime volume`,
      `**${word('room-at-home')} free** on your home volume`,
    ],
  };
}

/** What the pages say beside their pictures that the code, or the run the pictures follow, does not say. */
export function pageWordDefects(pages: ReadonlyMap<string, string>, sources: Sources): string[] {
  const defects: string[] = [];
  for (const [page, wanted] of Object.entries(wordsOf(sources, defects)))
    for (const words of wanted)
      if (!pages.get(page)?.includes(words)) defects.push(`${page} does not say "${words}"`);
  return [
    ...defects,
    ...[README, START, LOOP, PICTURES].flatMap((page) => typedModels(page, pages.get(page) ?? '')),
  ];
}

/** The model a document types, by its family and its version if it gives one: tools/plan/models.json decides it. */
const MODEL = new RegExp(`\\b(?:${FAMILIES.join('|')})\\b(?: \\d+(?:\\.\\d+)?)?`);
function typedModels(document: string, text: string): string[] {
  const model = MODEL.exec(text);
  return model
    ? [`${document} types the model ${model[0]}: name tools/plan/models.json, which decides it`]
    : [];
}
