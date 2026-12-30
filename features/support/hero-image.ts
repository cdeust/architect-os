import { join } from 'node:path';
import {
  ArchitectureRefused,
  credentialShapes,
  credentialsDrawn,
  loadSources,
  type Sources,
} from './architecture-files.js';
import { IN_W, RIGHT, WHITE, box, cardLines, disc, line, person, through, type Body } from './card-kit.js';
import {
  BODY,
  column,
  heightOf,
  opening,
  prose,
  stack,
  titled,
  viewOf,
  wrapper,
  writeIfChanged,
  type Block,
  type Wrap,
} from './card-view.js';
import { HERO_FILE, readHero, type Hero, type HeroCard } from './hero-file.js';
import { HERO_SCALE, PAPER } from './paper-kit.js';
import { escapeXml } from './svg-kit.js';
import { readTogether, type StationName } from './three-repositories-file.js';
import { loadJson, loadTogether } from './three-repositories-image.js';

// docs/diagrams/hero.svg, the first picture of the README (journal §501): what a newcomer must know before anything
// else. It is the short form of the view the three repositories share, made of the same cards at a larger scale; its
// words come from hero.json and from that view, and figure-check.ts refuses what does not fit.

export const HERO_IMAGE = join('docs', 'diagrams', 'hero.svg');

/** The small figure of who acts, in the ink of its station. */
type Figure = (x: number, y: number, ink: string) => string[];

/** Who acts at a station: the colours of the view the three repositories share, and a small figure on its card. */
const ACTOR: Record<StationName, { ink: string; sheet: string; draw: Figure }> = {
  intent: { ink: PAPER.accentInk, sheet: PAPER.sheet, draw: you },
  codebase: { ink: PAPER.repository, sheet: PAPER.sheet, draw: agent },
  spec: { ink: PAPER.provider, sheet: PAPER.sheet, draw: agent },
  approve: { ink: PAPER.accentInk, sheet: PAPER.sheet, draw: you },
  build: { ink: PAPER.isolated, sheet: PAPER.isolatedSheet, draw: agent },
  github: { ink: PAPER.github, sheet: PAPER.githubSheet, draw: merged },
};

function you(x: number, y: number, ink: string): string[] {
  return person(x, y, 1.4, ink);
}

/** A machine: its head, its two eyes and its antenna. */
function agent(x: number, y: number, ink: string): string[] {
  return [
    line(through([x, y - 24], [x, y - 14]), ink),
    box(x - 20, y - 14, 40, 32, 9, ink),
    disc(x - 8, y + 2, 4, WHITE),
    disc(x + 8, y + 2, 4, WHITE),
  ];
}

function merged(x: number, y: number): string[] {
  const check = through([x - 10, y], [x - 3, y + 8], [x + 10, y - 8]);
  return [disc(x, y, 22, PAPER.ready), line(check, WHITE, 5)];
}

function cardBlock(card: HeroCard, number: number, wrap: Wrap): Block {
  const title = titled(card.title, wrap, HERO_SCALE);
  const pieces = [title.rest, prose(card.text, IN_W - 2, wrap, HERO_SCALE)];
  const { ink, sheet, draw } = ACTOR[card.station];
  const body: Body = {
    height: BODY + heightOf(pieces),
    ink,
    sheet,
    draw(y, pen) {
      pen(...draw(RIGHT - 24, y + 46, ink));
      stack(y + BODY + 4, pieces, pen);
    },
  };
  return {
    height: body.height,
    lines: [
      `<g id="${card.station}" role="img" aria-label="${escapeXml(`${number}. ${card.title}. ${card.text}`)}">`,
      `<desc>${escapeXml(card.paths.join(' '))}</desc>`,
      ...cardLines(0, number, { tag: card.tag, title: title.first, stop: '' }, body, HERO_SCALE),
      '</g>',
    ],
  };
}

function heroImage(hero: Hero, reasons: string[]): string {
  const wrap = wrapper('hero.json', reasons, HERO_SCALE);
  const lines: string[] = [];
  const head = opening(hero.kicker, hero.title, [], wrap, HERO_SCALE);
  head.draw(0, (...more) => lines.push(...more));
  const cards = column(
    head.height,
    hero.cards.map((card, i) => cardBlock(card, i + 1, wrap)),
  );
  lines.push(...cards.lines);
  const said = { title: hero.title.join(' '), desc: hero.desc };
  return viewOf(HERO_IMAGE, said, cards.end, lines, reasons, HERO_SCALE);
}

/** What the hero is drawn from: its own file, and the two of the view it shortens, parsed. */
export const loadHero = (root: string) => ({ hero: loadJson(root, HERO_FILE), ...loadTogether(root) });

/** The view from the sources of the views and its files; refused, with every reason, when one of them is broken. */
export function heroView(sources: Sources, files: ReturnType<typeof loadHero>): string {
  const reasons: string[] = [];
  const refuse = () => {
    if (reasons.length > 0) throw new ArchitectureRefused([...new Set(reasons)].sort());
  };
  const together = readTogether(files.file, files.example, sources, reasons);
  // A shared view that is broken gives no station to shorten.
  refuse();
  const hero = readHero(files.hero, together, sources, reasons);
  refuse();
  const svg = heroImage(hero, reasons);
  reasons.push(...credentialsDrawn(HERO_IMAGE, svg, credentialShapes(sources, reasons)));
  refuse();
  return svg;
}

/** What `npm run diagram:architecture` does for this view, under `root`: writes it only if it differs, and says so. */
export function writeHeroImage(root: string): string[] {
  const next = heroView(loadSources(root), loadHero(root));
  return writeIfChanged(root, HERO_IMAGE, next) ? [HERO_IMAGE] : [];
}
