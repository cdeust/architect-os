import { join } from 'node:path';
import { ARCHITECTURE_DIR, Reader, type Sources } from './architecture-files.js';
import { STATIONS, type StationName, type Together } from './three-repositories-file.js';
import { inWords, readFacts } from './view-facts.js';

// docs/diagrams/architecture/hero.json read against its schema (journal §501): the words of the first picture of the
// README. It is the short form of the view the three repositories share, so it holds only what is shorter here. Each
// card names a station of that view and takes from it who acts and the code that does what it says; the merges are
// counted there, and the request it follows, in plain words and with the pull request that delivered it, is the run of
// example.json.

export const HERO_FILE = join(ARCHITECTURE_DIR, 'hero.json');

export interface HeroCard {
  station: StationName;
  tag: string;
  title: string;
  text: string;
  paths: string[];
}

export interface Hero {
  kicker: string;
  title: string[];
  desc: string;
  cards: HeroCard[];
}

/** The file, parsed, over the shared view it shortens; every refusal goes to `reasons`, prefixed with the file. */
export function readHero(value: unknown, together: Together, sources: Sources, reasons: string[]): Hero {
  const { merges } = together.approve;
  const drawn = (Object(value) as { cards?: unknown }).cards;
  const facts = readFacts(sources.facts, sources, reasons).and({
    cards: inWords(Array.isArray(drawn) ? drawn.length : 0),
    merges: inWords(merges.length),
    merged: merges.map((merge) => merge.name).join(', then '),
    wish: together.run.asks,
    delivered: String(together.run.delivered),
  });
  const r = new Reader('hero.json', reasons, facts);
  const root = r.object(value, 'the view', { required: ['kicker', 'title', 'desc', 'cards'] });
  const said = (key: string) => r.string(root[key], key);
  const cards = r.list(root['cards'], 'cards').map((card, i) => readCard(card, `cards[${i}]`, together, r));
  if (cards.length === 0) r.fail('cards shows no station');
  // A request goes one way: a card out of its place, or shown twice, tells another story than the shared view.
  const places = cards.map((card) => STATIONS.indexOf(card.station));
  if (places.some((place, i) => i > 0 && place <= places[i - 1]!))
    r.fail('cards do not follow the order of the stations');
  return { kicker: said('kicker'), title: r.strings(root['title'], 'title'), desc: said('desc'), cards };
}

function readCard(value: unknown, at: string, together: Together, r: Reader): HeroCard {
  const card = r.object(value, at, { required: ['station', 'title', 'text'] });
  const station = r.oneOf(card['station'], `${at}.station`, STATIONS);
  const { tag, paths } = together[station];
  return {
    station,
    tag,
    title: r.string(card['title'], `${at}.title`),
    text: r.string(card['text'], `${at}.text`),
    paths,
  };
}
