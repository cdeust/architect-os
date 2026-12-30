import { join } from 'node:path';
import {
  ArchitectureRefused,
  credentialShapes,
  credentialsDrawn,
  loadSources,
  type Sources,
} from './architecture-files.js';
import { IN_W, LEFT, WIDTH, box, cardLines, text, type Body } from './card-kit.js';
import {
  BODY,
  column,
  heightOf,
  opening,
  placed,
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

/** The ink of who acts, as on the view the three repositories share. */
const INK: Record<StationName, string> = {
  intent: PAPER.accentInk,
  codebase: PAPER.repository,
  spec: PAPER.provider,
  approve: PAPER.accentInk,
  build: PAPER.isolated,
  github: PAPER.github,
};

/** The room of the strip that says what stops a card. */
const STRIP = 42;
/** From one line of the example to the next, and the room around its lines. */
const NEXT = 32;
const PAD = 20;

function cardBlock(card: HeroCard, number: number, wrap: Wrap): Block {
  const title = titled(card.title, wrap, HERO_SCALE);
  const pieces = [title.rest, prose(card.text, IN_W - 2, wrap, HERO_SCALE)];
  const body: Body = {
    height: BODY + heightOf(pieces) + (card.stop === '' ? 0 : STRIP),
    ink: INK[card.station],
    sheet: PAPER.sheet,
    draw: (y, pen) => stack(y + BODY + 4, pieces, pen),
  };
  const stops = card.stop === '' ? '' : ` Stops if ${card.stop}.`;
  return {
    height: body.height,
    lines: [
      `<g id="${card.station}" role="img" aria-label="${escapeXml(`${number}. ${card.title}. ${card.text}${stops}`)}">`,
      `<desc>${escapeXml(card.paths.join(' '))}</desc>`,
      ...cardLines(0, number, { tag: card.tag, title: title.first, stop: card.stop }, body, HERO_SCALE),
      '</g>',
    ],
  };
}

/** The example the cards follow, and how far it went, in a panel of its own. */
function exampleBlock(example: Hero['example'], wrap: Wrap): Block {
  const room = WIDTH - 2 * LEFT;
  const lines = wrap(example.says, room - 2 * PAD, 'brick-text');
  const height = NEXT * (lines.length + 1) + PAD;
  return {
    height,
    lines: [
      box(LEFT, 0, room, height, 14, PAPER.gapWash),
      text(LEFT + PAD, 36, 'badge', example.title, PAPER.gap, undefined, HERO_SCALE),
      ...lines.map((l, i) =>
        text(LEFT + PAD, 36 + NEXT * (i + 1), 'brick-text', l, PAPER.title, undefined, HERO_SCALE),
      ),
    ],
  };
}

function heroImage(hero: Hero, reasons: string[]): string {
  const wrap = wrapper('hero.json', reasons, HERO_SCALE);
  const lines: string[] = [];
  const head = opening(hero.kicker, hero.title, hero.subtitle, wrap, HERO_SCALE);
  head.draw(0, (...more) => lines.push(...more));
  const cards = column(
    head.height + 8,
    hero.cards.map((card, i) => cardBlock(card, i + 1, wrap)),
  );
  const example = exampleBlock(hero.example, wrap);
  lines.push(...cards.lines, ...placed(cards.end, example));
  const said = { title: hero.title.join(' '), desc: hero.desc };
  return viewOf(HERO_IMAGE, said, cards.end + example.height + LEFT, lines, reasons, HERO_SCALE);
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
