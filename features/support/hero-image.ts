import { join } from 'node:path';
import {
  ArchitectureRefused,
  credentialShapes,
  credentialsDrawn,
  loadSources,
  type Sources,
} from './architecture-files.js';
import { bannerView } from './banner-kit.js';
import { writeIfChanged } from './card-view.js';
import { HERO_FILE, readHero, type Hero } from './hero-file.js';
import { PAPER } from './paper-kit.js';
import { readTogether, type StationName } from './three-repositories-file.js';
import { loadJson, loadTogether } from './three-repositories-image.js';

// docs/diagrams/hero.svg, the banner of the README (journals §501 and §503): what a newcomer must know before anything
// else. It is the short form of the view the three repositories share, in the frame of banner-kit.ts; its words come from
// hero.json and from that view, and figure-check.ts refuses what does not fit.

export const HERO_IMAGE = join('docs', 'diagrams', 'hero.svg');

/** Who acts at a station, in the colours of the view the three repositories share. */
const ACTOR: Record<StationName, { ink: string; sheet: string }> = {
  intent: { ink: PAPER.accentInk, sheet: PAPER.sheet },
  codebase: { ink: PAPER.repository, sheet: PAPER.sheet },
  spec: { ink: PAPER.provider, sheet: PAPER.sheet },
  approve: { ink: PAPER.accentInk, sheet: PAPER.sheet },
  build: { ink: PAPER.isolated, sheet: PAPER.isolatedSheet },
  github: { ink: PAPER.github, sheet: PAPER.githubSheet },
};

function heroImage(hero: Hero, reasons: string[]): string {
  const cards = hero.cards.map(({ station, tag, title, text, paths }, i) => ({
    id: station,
    label: `${i + 1}. ${title}. ${text}`,
    desc: paths.join(' '),
    tag,
    title,
    text,
    ...ACTOR[station],
  }));
  return bannerView(HERO_IMAGE, { ...hero, cards }, reasons);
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
