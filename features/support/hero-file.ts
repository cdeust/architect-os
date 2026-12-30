import { join } from 'node:path';
import { ARCHITECTURE_DIR, Reader, type Sources } from './architecture-files.js';
import { STATIONS, type StationName, type Together } from './three-repositories-file.js';
import { capital, inWords, readFacts } from './view-facts.js';

// docs/diagrams/architecture/hero.json read against its schema (journal §501): the words of the first picture of the
// README. It is the short form of the view the three repositories share, so it holds only what is shorter here. Each
// card names a station of that view and takes from it who acts, what stops it and the code that does what it says; the
// merges are counted there, and the example is the run of example.json.

export const HERO_FILE = join(ARCHITECTURE_DIR, 'hero.json');

export interface HeroCard {
  station: StationName;
  tag: string;
  title: string;
  text: string;
  /** What stops the card; empty when the picture leaves it to the view the three repositories share. */
  stop: string;
  paths: string[];
}

export interface Hero {
  kicker: string;
  title: string[];
  subtitle: string[];
  desc: string;
  cards: HeroCard[];
  example: { title: string; says: string };
}

/** The file, parsed, over the shared view it shortens; every refusal goes to `reasons`, prefixed with the file. */
export function readHero(value: unknown, together: Together, sources: Sources, reasons: string[]): Hero {
  const { merges } = together.approve;
  const wish = together.intent.lines[0]!;
  const drawn = (Object(value) as { cards?: unknown }).cards;
  const facts = readFacts(sources.facts, sources, reasons).and({
    cards: inWords(Array.isArray(drawn) ? drawn.length : 0),
    merges: inWords(merges.length),
    Merges: capital(inWords(merges.length)),
    merged: merges.map((merge) => merge.name).join(', then '),
    wish: [wish.text, wish.cited].filter((part) => part !== undefined).join(' '),
  });
  const r = new Reader('hero.json', reasons, facts);
  const root = r.object(value, 'the view', {
    required: ['kicker', 'title', 'subtitle', 'desc', 'cards', 'example'],
  });
  const said = (key: string) => r.string(root[key], key);
  const cards = r.list(root['cards'], 'cards').map((card, i) => readCard(card, `cards[${i}]`, together, r));
  if (cards.length === 0) r.fail('cards shows no station');
  // A request goes one way: a card out of its place, or shown twice, tells another story than the shared view.
  const places = cards.map((card) => STATIONS.indexOf(card.station));
  if (places.some((place, i) => i > 0 && place <= places[i - 1]!))
    r.fail('cards do not follow the order of the stations');
  return {
    kicker: said('kicker'),
    title: r.strings(root['title'], 'title'),
    subtitle: r.strings(root['subtitle'], 'subtitle'),
    desc: said('desc'),
    cards,
    example: { title: said('example'), says: together.example.join(' ') },
  };
}

function readCard(value: unknown, at: string, together: Together, r: Reader): HeroCard {
  const card = r.object(value, at, { required: ['station', 'title', 'text'], optional: ['stops'] });
  const station = r.oneOf(card['station'], `${at}.station`, STATIONS);
  const { tag, stop, paths } = together[station];
  const stopped = card['stops'] !== undefined && r.oneOf(card['stops'], `${at}.stops`, ['yes']) === 'yes';
  return {
    station,
    tag,
    title: r.string(card['title'], `${at}.title`),
    text: r.string(card['text'], `${at}.text`),
    stop: stopped ? stop : '',
    paths,
  };
}
