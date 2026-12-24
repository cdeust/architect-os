import { PAGE, Reader, movingFacts, type Reading, type Sources } from './architecture-reader.js';

// docs/diagrams/architecture/overview.json, read and checked whole: where each station of the loop stands, one card per
// anchor of frame.json but its ledger. The file says where a station runs and what happens there; it holds no name, no
// number and no mark: the name and the number are those of frame.json, and every mark comes from a brick file.

/** Where a card stands: the three rooms of the loop, what holds under every station, and the platform. */
const OVERVIEW_ZONES = ['host', 'sandbox', 'github', 'every', 'platform'] as const;
export type OverviewZone = (typeof OVERVIEW_ZONES)[number];

export interface OverviewCard {
  anchor: string;
  zone: OverviewZone;
  /** What happens there, in a sentence or two. */
  says: string;
}
export interface Overview {
  kicker: string;
  title: string;
  subtitle: string;
  desc: string;
  zones: Record<OverviewZone, string>;
  cards: OverviewCard[];
  /** The commands that read the sealed receipt, said on the card of the station that seals it. */
  readers: { station: string; call: string; files: { path: string; label: string }[] };
}

/** Every text the file gives the view. */
export const overviewTexts = (o: Overview): string[] => [
  o.kicker,
  o.title,
  o.subtitle,
  o.desc,
  ...Object.values(o.zones),
  ...o.cards.map((c) => c.says),
  ...o.readers.files.map((f) => f.label),
];

/** The modules that hold the reader of a receipt and its issuer: they call it, and read no receipt for a command. */
const RECEIPT_MODULES = new Set([
  'packages/sandbox/src/step-admission.ts',
  'packages/sandbox/src/step-admission-issuer.ts',
]);

/**
 * The readers of the receipt are a literal check: each file named calls the reader of a sealed receipt, and each file
 * of the sources of packages/ and tools/ that calls it is named, but for its own module and the issuer.
 */
function readReaders(
  r: Reader,
  value: unknown,
  anchors: readonly string[],
  sources: Sources,
): Overview['readers'] {
  const record = r.object(value, 'readers', { required: ['station', 'call', 'files'] });
  const readers = {
    station: r.oneOf(record['station'], 'readers.station', anchors),
    call: r.string(record['call'], 'readers.call'),
    files: r.list(record['files'], 'readers.files').map((f, i) => {
      const o = r.object(f, `readers.files[${i}]`, { required: ['path', 'label'] });
      return {
        path: r.string(o['path'], `readers.files[${i}].path`),
        label: r.string(o['label'], `readers.files[${i}].label`),
      };
    }),
  };
  const calls = (path: string) => (sources.readText(path) ?? '').includes(readers.call);
  for (const f of readers.files)
    if (!calls(f.path)) r.fail(`readers.files names ${f.path}, which does not call ${readers.call}`);
  const named = new Set(readers.files.map((f) => f.path));
  for (const dir of ['packages', 'tools'])
    for (const path of sources.listFiles(dir))
      if (/\/src\/.*\.ts$/.test(path) && !RECEIPT_MODULES.has(path) && !named.has(path) && calls(path))
        r.fail(`${path} calls ${readers.call}, and readers.files does not name it`);
  return readers;
}

/** The overview, against the anchors of the frame that hold bricks, in their order. */
export function readOverview(
  value: unknown,
  anchors: readonly string[],
  { sources, facts, reasons }: Reading,
): Overview {
  const r = new Reader('overview.json', reasons, facts);
  const root = r.object(value, 'the overview', {
    required: ['kicker', 'title', 'subtitle', 'desc', 'zones', 'cards', 'readers'],
  });
  const cards = r.list(root['cards'], 'cards').map((c, i): OverviewCard => {
    const where = `cards[${i}]`;
    const o = r.object(c, where, { required: ['anchor', 'zone', 'says'] });
    return {
      anchor: r.string(o['anchor'], `${where}.anchor`),
      zone: r.oneOf(o['zone'], `${where}.zone`, OVERVIEW_ZONES),
      says: r.string(o['says'], `${where}.says`),
    };
  });
  if (cards.map((c) => c.anchor).join() !== anchors.join())
    r.fail(`cards is not ${anchors.join(', ')}, once each, in this order`);
  const zones = r.object(root['zones'], 'zones', { required: [...OVERVIEW_ZONES] });
  const overview: Overview = {
    kicker: r.string(root['kicker'], 'kicker'),
    title: r.string(root['title'], 'title'),
    subtitle: r.string(root['subtitle'], 'subtitle'),
    desc: r.string(root['desc'], 'desc'),
    zones: Object.fromEntries(
      OVERVIEW_ZONES.map((zone) => [zone, r.string(zones[zone], `zones.${zone}`)]),
    ) as Record<OverviewZone, string>,
    cards,
    readers: readReaders(r, root['readers'], anchors, sources),
  };
  for (const content of overviewTexts(overview)) {
    movingFacts(r, 'a text', content);
    if (PAGE.test(content))
      r.fail(`a text cites a page of the playbook; a page belongs to the frame: "${content}"`);
  }
  return overview;
}
