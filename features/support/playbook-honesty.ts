import type { Brick } from './architecture-files.js';
import { CARD_W } from './card-kit.js';
import { brickSquare } from './brick-square.js';
import { PLAYBOOK_IMAGE } from './playbook-image.js';
import {
  COVERAGE_LOOK,
  coverageTag,
  LINK_WORD,
  NOTHING,
  brickWords,
  bricksOf,
  coverageOf,
  linksTo,
  type PracticeCoverage,
} from './playbook-coverage.js';
import { EDGE_KINDS, type EdgeKind, type Playbook, type PlaybookPractice } from './playbook-file.js';
import { STATUSES, badgeLabel, escapeXml, type Status } from './svg-kit.js';

// The reading of a drawn playbook view against the bricks and the edges: each card says the coverage, the squares and the
// gaps its bricks give, and each edge of the playbook once, on the card of its target. A practice with a gap drawn
// covered, or a link lost, added or moved, is refused here whatever else holds.

/** A text of a card: its role and what it says, as the file writes it. */
interface Said {
  role: string;
  words: string;
}

/** The card of a practice in a drawn view; undefined when the view has none. */
function cardOf(svg: string, id: string): string | undefined {
  const open = svg.indexOf(`<g id="practice-${id}" `);
  return open === -1 ? undefined : svg.slice(open, svg.indexOf('</g>', open));
}

const textsOf = (card: string): Said[] =>
  [...card.matchAll(/<text [^>]*data-type-role="([^"]+)"[^>]*>([^<]*)</g)].map((m) => ({
    role: m[1]!,
    words: m[2]!,
  }));

const look = (rect: string) => /fill="[^"]+" stroke="[^"]+"/.exec(rect)?.[0];
/** The status a square is drawn in, by its fill and its outline. */
const DRAWN_AS = new Map(STATUSES.map((s): [string | undefined, Status] => [look(brickSquare(0, 0, s)), s]));

const sorted = (words: readonly string[]) => [...words].sort().join(' ');

/** What the card says under the word of one kind of link, wherever it says that word: one line per edge. */
function linksDrawn(texts: readonly Said[], kind: EdgeKind): string[] {
  let word = '';
  return texts.flatMap((t) => {
    if (t.role !== 'brick-text') word = t.role === 'legend' ? t.words : '';
    else if (word === LINK_WORD[kind]) return [t.words];
    return [];
  });
}

/** The links a drawn view says on the card of `p`: the names of the practices, without the numbers of their cards. */
export const namesDrawn = (svg: string, p: PlaybookPractice, kind: EdgeKind): string[] =>
  linksDrawn(textsOf(cardOf(svg, p.id) ?? ''), kind).map((w) => w.replace(/, card \d+$/, ''));

const labelDrawn = (block: string) => /<title>([^<]*)/.exec(block)?.[1] ?? '';

function linkDefects(texts: readonly Said[], playbook: Playbook, p: PlaybookPractice): string[] {
  return EDGE_KINDS.flatMap((kind) => {
    const word = LINK_WORD[kind];
    const drawn = linksDrawn(texts, kind).join('; ');
    const held = kind === 'requires' && p.entry ? [NOTHING] : linksTo(playbook, p, kind);
    const wanted = held.map(escapeXml).join('; ');
    return drawn === wanted ? [] : [`${p.name} says ${word} "${drawn}", and the playbook gives "${wanted}"`];
  });
}

function coverageDefects(block: string, texts: readonly Said[], c: PracticeCoverage): string[] {
  const { wash } = COVERAGE_LOOK[c.coverage];
  const make = `and its bricks make it ${c.coverage}`;
  const declared = /: (covered|partial|not applicable), /.exec(labelDrawn(block))?.[1];
  // The sheet is the second rect of the width of a card: the first is its shadow.
  const washed = [...block.matchAll(/<rect [^>]*width="(\d+)"[^>]*fill="([^"]+)"/g)].filter(
    (m) => m[1] === String(CARD_W),
  )[1]?.[2];
  const said = texts.find((t) => t.role === 'badge')?.words;
  return [
    ...(declared === c.coverage ? [] : [`is drawn ${declared}, ${make}`]),
    ...(washed === wash ? [] : [`is washed ${washed}, ${make}`]),
    ...(said === coverageTag(c) ? [] : [`says ${said}, and its bricks give ${coverageTag(c)}`]),
  ];
}

/** Each gap a card says: its ids, then every line of its title. */
function gapsDrawn(texts: readonly Said[]): string[] {
  const gaps: string[][] = [];
  let open = false;
  for (const t of texts) {
    if (t.role !== 'brick-text') open = t.role === 'badge' && t.words.startsWith('gap ');
    if (!open) continue;
    if (t.role === 'badge') gaps.push([t.words]);
    else gaps.at(-1)!.push(t.words);
  }
  return gaps.map((g) => g.join(' '));
}

function brickDefects(block: string, texts: readonly Said[], own: readonly Brick[]): string[] {
  const label = labelDrawn(block);
  const gaps = gapsDrawn(texts);
  const held = own.filter((b) => b.status === 'gap').map((b) => escapeXml(`${badgeLabel(b)} ${b.title}`));
  const squares = [...block.matchAll(/<rect [^>]*width="20" height="22"[^>]*>/g)].map(
    (m) => DRAWN_AS.get(look(m[0])) ?? 'unknown',
  );
  const statuses = own.map((b) => b.status);
  return [
    ...(gaps.join('; ') === held.join('; ')
      ? []
      : [`names "${gaps.join('; ')}", and its bricks hold "${held.join('; ')}"`]),
    // The label is what keeps two pull requests on two bricks of the practice from merging into a wrong card.
    ...own
      .filter((b) => !label.includes(escapeXml(brickWords(b))))
      .map((b) => `does not name "${brickWords(b)}" in its label`),
    ...(sorted(squares) === sorted(statuses)
      ? []
      : [`draws the squares "${sorted(squares)}", and its bricks are "${sorted(statuses)}"`]),
  ];
}

export function playbookHonesty(svg: string, playbook: Playbook, bricks: readonly Brick[]): string[] {
  return playbook.practices.flatMap((p) => {
    const own = bricksOf(p, bricks);
    const c = coverageOf(own);
    const block = cardOf(svg, p.id);
    if (block === undefined || !c) return [`${PLAYBOOK_IMAGE}: ${p.name} has no card`];
    const texts = textsOf(block);
    return [
      ...coverageDefects(block, texts, c).map((d) => `${PLAYBOOK_IMAGE}: ${p.name} ${d}`),
      ...brickDefects(block, texts, own).map((d) => `${PLAYBOOK_IMAGE}: ${p.name} ${d}`),
      ...linkDefects(texts, playbook, p).map((d) => `${PLAYBOOK_IMAGE}: ${d}`),
    ];
  });
}
