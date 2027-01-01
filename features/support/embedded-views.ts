import { posix } from 'node:path';
import { EXPLANATIONS, FIRST_PLAN, HERO, OVERVIEW, PLAYBOOK, TOGETHER } from './drawn-views.js';

// Where the documents show the views (journal §501): the README embeds the hero alone, the page of the first Plan and the
// page that says how the loop works embed one view each, and the page of the pictures embeds each of the others under
// its question. A view that leaves one is lost to a reader unless another shows it, so all four are read together.

export const README = 'README.md';
/** The page that installs the product and shows a first Plan. */
export const START = 'docs/first-plan.md';
/** The page that says how the loop works, which the README says in short. */
export const LOOP = 'docs/loop-in-detail.md';
/** The page that shows the other views, one question each. */
export const PICTURES = 'docs/pictures.md';

/** The views each document embeds, in their order. */
const EMBEDDED: Readonly<Record<string, readonly string[]>> = {
  [README]: [HERO],
  [START]: [FIRST_PLAN],
  [LOOP]: [TOGETHER],
  [PICTURES]: [OVERVIEW, ...EXPLANATIONS.filter((view) => view !== FIRST_PLAN), PLAYBOOK],
};
/** The folder of the explanations: each file it holds is shown by one of the documents. */
const EXPLAIN = 'docs/diagrams/explain/';
/** What a document links, beside the views it embeds: the README opens the pages, and how the loop works opens the rest. */
const LINKED: Readonly<Record<string, readonly string[]>> = {
  [README]: [START, LOOP, 'docs/catalogue.md', 'docs/technical-reference.md#what-is-not-proven'],
  [LOOP]: [
    PICTURES,
    'docs/catalogue.md',
    'docs/diagrams/architecture.svg?raw=true',
    'docs/diagrams/isolation-profiles.svg?raw=true',
  ],
};
/** An image by any way but the one read here: an element of HTML, or an image of Markdown by reference. */
const OTHERWISE = /<\s*(?:img|picture|svg|object|iframe|embed)\b|!\[[^\]\n]*\](?:[ \t]*\[|:)/i;

interface Shown {
  view: string;
  /** The heading it stands under, when no other image stands between them. */
  heading: string | undefined;
}

/** The images of a document, by their path from the root of the tree, each with its heading. */
function shownIn(document: string, text: string): Shown[] {
  const shown: Shown[] = [];
  let heading: string | undefined;
  for (const [, title, image] of text.matchAll(/^#{2,6} (.+)$|!\[[^\]\n]*\]\(([^)\n]+)\)/gm)) {
    if (title !== undefined) heading = title;
    else {
      shown.push({ view: posix.join(posix.dirname(document), image!), heading });
      heading = undefined;
    }
  }
  return shown;
}

/** How a document writes the path of `target`, from its own folder. */
const from = (document: string, target: string) => posix.relative(posix.dirname(document), target);

/** The question an explanation answers, as its image says it. */
const questionOf = (svg: string) =>
  /<desc id="d">([^<]+)<\/desc>/.exec(svg)?.[1]?.replaceAll('&apos;', "'") ?? 'no question';

/** What is wrong with where the documents show the views, from their texts, by path; empty when all holds. */
export function embeddingDefects(
  documents: ReadonlyMap<string, string>,
  views: ReadonlyMap<string, string>,
): string[] {
  const defects: string[] = [];
  const loop = documents.get(LOOP) ?? '';
  for (const [document, wanted] of Object.entries(EMBEDDED)) {
    const text = documents.get(document) ?? '';
    const shown = shownIn(document, text);
    const seen = shown.map(({ view }) => view).join(', ');
    if (seen !== wanted.join(', ')) defects.push(`${document} embeds ${seen}, not ${wanted.join(', ')}`);
    if (OTHERWISE.test(text)) defects.push(`${document} shows an image in a way this check does not read`);
    for (const { view, heading } of shown) {
      const question = EXPLANATIONS.includes(view) ? questionOf(views.get(view) ?? '') : undefined;
      if (question !== undefined && heading !== question)
        defects.push(`${document} does not show ${view} under its question, "${question}"`);
      if (document !== PICTURES) continue;
      if (heading === undefined) defects.push(`${document} shows ${view} under no question of its own`);
      else if (!loop.includes(`[${heading}](${from(LOOP, PICTURES)}#`))
        defects.push(`${LOOP} does not link the question "${heading}" of ${PICTURES}`);
    }
  }
  // An explanation drawn and named by no list would be shown nowhere, and no line above would say so.
  for (const view of views.keys())
    if (view.startsWith(EXPLAIN) && !EXPLANATIONS.includes(view))
      defects.push(`${view} is an explanation no document is asked to show`);
  for (const [document, targets] of Object.entries(LINKED))
    for (const target of targets) {
      const link = from(document, target).replace(/[.?]/g, '\\$&');
      if (!new RegExp(`(?<!!)\\[[^\\]\\n]+\\]\\(${link}[)#]`).test(documents.get(document) ?? ''))
        defects.push(`${document} does not link ${target}`);
    }
  return defects;
}
