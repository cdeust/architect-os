import { posix } from 'node:path';
import { EXPLANATIONS, FIRST_PLAN, HERO, OVERVIEW, PLAYBOOK, TOGETHER } from './drawn-views.js';

// Where the documents show the views (journal §501): the README embeds the three a newcomer needs, the hero first, and
// the page of the pictures embeds each of the others under its question. A view that leaves one is lost to a reader
// unless the other shows it, so both are read together.

export const README = 'README.md';
/** The page that shows the views the README links, one question each. */
export const PICTURES = 'docs/pictures.md';
/** The page that says in words what the README says in short. */
export const LOOP = 'docs/loop-in-detail.md';

/** The views each document embeds, in their order. */
const EMBEDDED: Readonly<Record<string, readonly string[]>> = {
  [README]: [HERO, FIRST_PLAN, TOGETHER],
  [PICTURES]: [OVERVIEW, ...EXPLANATIONS.filter((view) => view !== FIRST_PLAN), PLAYBOOK],
};
/** The folder of the explanations: each file it holds is shown by one of the documents. */
const EXPLAIN = 'docs/diagrams/explain/';
/** What the README links, beside the views it embeds. */
const LINKED = [
  PICTURES,
  LOOP,
  'docs/catalogue.md',
  'docs/diagrams/architecture.svg?raw=true',
  'docs/diagrams/isolation-profiles.svg?raw=true',
];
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

/** The question an explanation answers, as its image says it. */
const questionOf = (svg: string) =>
  /<desc id="d">([^<]+)<\/desc>/.exec(svg)?.[1]?.replaceAll('&apos;', "'") ?? 'no question';

/** What is wrong with where the documents show the views, from the texts of both, by path; empty when all holds. */
export function embeddingDefects(
  documents: ReadonlyMap<string, string>,
  views: ReadonlyMap<string, string>,
): string[] {
  const defects: string[] = [];
  const readme = documents.get(README) ?? '';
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
      else if (!readme.includes(`[${heading}](${PICTURES}#`))
        defects.push(`the README does not link the question "${heading}" of ${PICTURES}`);
    }
  }
  // An explanation drawn and named by no list would be shown nowhere, and no line above would say so.
  for (const view of views.keys())
    if (view.startsWith(EXPLAIN) && !EXPLANATIONS.includes(view))
      defects.push(`${view} is an explanation neither document is asked to show`);
  for (const target of LINKED)
    if (!new RegExp(`(?<!!)\\[[^\\]\\n]+\\]\\(${target.replace(/[.?]/g, '\\$&')}[)#]`).test(readme))
      defects.push(`the README does not link ${target}`);
  return defects;
}
