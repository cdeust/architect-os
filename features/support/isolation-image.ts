import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTemplate, type ProfileTemplate } from '@architect-os/sandbox';
import { ArchitectureRefused } from './architecture-files.js';
import { Reader } from './architecture-reader.js';
import { IN, IN_W, cardLines, disc, line, text, through, tick, type Pen } from './card-kit.js';
import {
  GAP,
  LEAD,
  axis,
  heightOf,
  opening,
  placed,
  stack,
  viewOf,
  wrapper,
  writeIfChanged,
  type Block,
  type Piece,
  type Wrap,
} from './card-view.js';
import { hopOf, isLoopback, tokenOf } from './explanation-file.js';
import { PAPER } from './paper-kit.js';
import { escapeXml } from './svg-kit.js';

// docs/diagrams/isolation-profiles.svg, produced here whole (`npm run diagram:isolation` writes it): one card per file of
// packages/sandbox/profiles, drawn for a phone (journal §414). Every path, address and variable comes from the profile
// files; docs/diagrams/architecture/isolation.json gives plain words to an exact value, which stands under them. A value
// it gives no words is drawn by itself, so nothing the view reads of a profile is left out of it.

export const PROFILES = ['builder', 'reviewer', 'checker', 'worker', 'module', 'codebase'] as const;
export type Profile = (typeof PROFILES)[number];
export type Profiles = Record<Profile, ProfileTemplate>;

export const ISOLATION_IMAGE = join('docs', 'diagrams', 'isolation-profiles.svg');
export const ISOLATION_FILE = join('docs', 'diagrams', 'architecture', 'isolation.json');
export const PROFILES_DIR = join('packages', 'sandbox', 'profiles');

interface Words {
  kicker: string;
  title: string;
  subtitle: string;
  desc: string;
  profiles: { id: Profile; title: string; role: string }[];
  common: { title: string; role: string };
  /** The plain words of an exact value of a profile file. */
  words: ReadonlyMap<string, string>;
}

function readWords(value: unknown, reasons: string[]): Words {
  const r = new Reader('isolation.json', reasons);
  const o = r.object(value, 'the file', {
    required: ['kicker', 'title', 'subtitle', 'desc', 'profiles', 'common', 'words'],
  });
  const said = (from: Record<string, unknown>, key: string, where = '') =>
    r.string(from[key], `${where}${key}`);
  const profiles = r.list(o['profiles'], 'profiles').map((entry, i) => {
    const p = r.object(entry, `profiles[${i}]`, { required: ['id', 'title', 'role'] });
    return {
      id: r.oneOf(p['id'], `profiles[${i}].id`, PROFILES),
      title: said(p, 'title', `profiles[${i}].`),
      role: said(p, 'role', `profiles[${i}].`),
    };
  });
  if (profiles.map((p) => p.id).join() !== PROFILES.join())
    r.fail(`profiles is not ${PROFILES.join(', ')}, once each, in this order`);
  const common = r.object(o['common'], 'common', { required: ['title', 'role'] });
  const words = r.object(o['words'], 'words', {
    required: [],
    optional: Object.keys(Object(o['words']) as object),
  });
  return {
    kicker: said(o, 'kicker'),
    title: said(o, 'title'),
    subtitle: said(o, 'subtitle'),
    desc: said(o, 'desc'),
    profiles,
    common: { title: said(common, 'title', 'common.'), role: said(common, 'role', 'common.') },
    words: new Map(Object.keys(words).map((key) => [key, said(words, key, 'words.')])),
  };
}

/** Values of a profile file that share their words, under them; no words when the file of the words gives none. */
interface Row {
  words: string;
  values: string[];
}
type Kind = 'write' | 'read' | 'closed' | 'reach' | 'token';
interface Section {
  kind: Kind;
  label: string;
  rows: Row[];
  /** What stands there when the profile file gives nothing; empty when the section is then left out. */
  none: string;
}

const INK: Record<Kind, string> = {
  write: PAPER.ready,
  read: PAPER.host,
  closed: PAPER.gap,
  reach: PAPER.isolated,
  token: PAPER.accentInk,
};
/** The sign of a section, around its middle. */
const SIGN: Record<Kind, (x: number, y: number, ink: string) => string[]> = {
  write: (x, y, ink) => [tick(x, y, ink)],
  read: (x, y, ink) => [disc(x, y, 8, PAPER.sheet, ink), disc(x, y, 3, ink)],
  closed: (x, y, ink) => [
    line(through([x - 6, y - 6], [x + 6, y + 6]), ink),
    line(through([x - 6, y + 6], [x + 6, y - 6]), ink),
  ],
  reach: (x, y, ink) => [
    line(through([x - 8, y], [x + 7, y]), ink),
    line(through([x + 1, y - 6], [x + 7, y], [x + 1, y + 6]), ink),
  ],
  token: (x, y, ink) => [
    disc(x - 4, y, 5, PAPER.sheet, ink),
    line(through([x + 1, y], [x + 10, y], [x + 10, y + 5]), ink),
  ],
};

/** The rows of `values`: neighbours that share their words share a row. */
function rowsOf(values: readonly string[], wordsOf: (value: string) => string): Row[] {
  const rows: Row[] = [];
  for (const value of values) {
    const words = wordsOf(value);
    const last = rows.at(-1);
    if (last?.words === words) last.values.push(value);
    else rows.push({ words, values: [value] });
  }
  return rows;
}

/** The variables of an environment that carry a token, each under what it carries; the value is never drawn. */
function tokensOf(profile: Profile, template: ProfileTemplate, reasons: string[]): Row[] {
  return Object.entries(template.env.set).flatMap(([name, value]) => {
    const held = /\$\{\w*token\w*\}/i.exec(value)?.[0];
    if (held === undefined) return [];
    const token = tokenOf(held);
    if (token === undefined)
      reasons.push(`${profile}.json: ${name} carries ${held}, a token this view does not know`);
    return [{ words: `a ${token}, not the key of the provider`, values: [name] }];
  });
}

const without = (all: readonly string[], some: readonly string[]) => all.filter((v) => !some.includes(v));
/** The values every profile holds in the list `of`, in the order of the first. */
const inAll = (profiles: Profiles, of: (t: ProfileTemplate) => readonly string[]) =>
  PROFILES.map((p) => of(profiles[p])).reduce((held, list) => held.filter((v) => list.includes(v)));
const deniedReads = (t: ProfileTemplate) => t.srt.filesystem.denyRead;
const deniedWrites = (t: ProfileTemplate) => t.srt.filesystem.denyWrite;

interface Made {
  /** The sections of the card of each profile. */
  cards: ReadonlyMap<Profile, Section[]>;
  /** Those of the last card: what is closed to all six. */
  common: Section[];
}

function sectionsOf(profiles: Profiles, words: Words, reasons: string[]): Made {
  const used = new Set<string>();
  const say = (value: string): string => {
    used.add(value);
    return words.words.get(value) ?? '';
  };
  const reached = (profile: Profile) => (domain: string) => {
    if (!isLoopback(domain)) return say(domain);
    const hop = hopOf(domain);
    if (hop === undefined) reasons.push(`${profile}.json: reaches ${domain}, a port this view does not know`);
    return `the ${hop}, on this machine`;
  };
  const closedReads = inAll(profiles, deniedReads);
  const closedWrites = inAll(profiles, deniedWrites);
  const own = (profile: Profile): Section[] => {
    const template = profiles[profile];
    const { allowWrite, allowRead } = template.srt.filesystem;
    const domains = template.srt.network.allowedDomains;
    const sections: Section[] = [
      { kind: 'write', label: 'May write', rows: rowsOf(allowWrite, say), none: 'nothing' },
      {
        kind: 'read',
        label: 'May read, not change',
        rows: rowsOf(without(allowRead ?? [], allowWrite), say),
        none: '',
      },
      {
        kind: 'closed',
        label: 'Cannot write',
        rows: rowsOf(without(deniedWrites(template), closedWrites), say),
        none: '',
      },
      {
        kind: 'closed',
        label: 'Cannot read',
        rows: rowsOf(without(deniedReads(template), closedReads), say),
        none: '',
      },
      {
        kind: 'reach',
        label: 'Reaches',
        rows: rowsOf(domains, reached(profile)),
        none: 'nothing: no network',
      },
      {
        kind: 'token',
        label: 'Receives a token as',
        rows: tokensOf(profile, template, reasons),
        none: 'no token',
      },
    ];
    return sections.filter((s) => s.rows.length > 0 || s.none !== '');
  };
  const cards = new Map(PROFILES.map((p) => [p, own(p)] as const));
  const common: Section[] = [
    { kind: 'closed', label: 'None may write', rows: rowsOf(closedWrites, say), none: 'nothing in common' },
    { kind: 'closed', label: 'None may read', rows: rowsOf(closedReads, say), none: 'nothing in common' },
  ];
  for (const value of words.words.keys())
    if (!used.has(value)) reasons.push(`isolation.json: words names "${value}", which no profile holds`);
  return { cards, common };
}

/** The first line under the title of a card. */
const BODY = 118;
const ROW_X = IN + 34;
const ROW_W = IN_W - 34;
const WORDS = 26;
const VALUE = 25;

function sectionPiece(s: Section, wrap: Wrap): Piece {
  const rows = (s.rows.length > 0 ? s.rows : [{ words: s.none, values: [] }]).map((r) => {
    const words = wrap(r.words, ROW_W, 'brick-text');
    const values = r.values.flatMap((v) => wrap(v, ROW_W, 'label'));
    return { words, values, height: WORDS * words.length + VALUE * values.length + 8 };
  });
  return {
    height: 30 + rows.reduce((sum, r) => sum + r.height, 0) + 14,
    draw(y, pen) {
      pen(...SIGN[s.kind](IN + 11, y + 9, INK[s.kind]));
      pen(text(ROW_X, y + 16, 'legend', s.label, INK[s.kind]));
      let at = y + 30;
      for (const { words, values, height } of rows) {
        words.forEach((l, i) => pen(text(ROW_X, at + 16 + WORDS * i, 'brick-text', l, PAPER.text)));
        const under = at + WORDS * words.length + 15;
        values.forEach((l, i) => pen(text(ROW_X, under + VALUE * i, 'label', l, PAPER.quiet)));
        at += height;
      }
    },
  };
}

interface Said {
  id: string;
  tag: string;
  title: string;
  role: string;
  ink: string;
  sheet: string;
}

/** A section as a screen reader says it: each value after its words. */
function heard(s: Section): string {
  const rows = s.rows.map((r) =>
    r.words === '' ? r.values.join(', ') : `${r.words} (${r.values.join(', ')})`,
  );
  return `${s.label}: ${rows.length === 0 ? s.none : rows.join('; ')}.`;
}

function card(number: number, said: Said, sections: readonly Section[], wrap: Wrap): Block {
  const role = wrap(said.role, IN_W - 2, 'brick-text');
  const pieces: Piece[] = [
    {
      height: LEAD * role.length + 14,
      draw: (y, pen) => role.forEach((l, i) => pen(text(IN + 2, y + LEAD * i, 'brick-text', l, PAPER.text))),
    },
    ...sections.map((s) => sectionPiece(s, wrap)),
  ];
  const height = BODY + heightOf(pieces);
  const lines = cardLines(
    0,
    number,
    { tag: said.tag, title: said.title, stop: '' },
    { height, ink: said.ink, sheet: said.sheet, draw: (_, pen) => stack(BODY, pieces, pen) },
  );
  const label = escapeXml([`${said.tag}. ${said.title}. ${said.role}`, ...sections.map(heard)].join(' '));
  return {
    height,
    lines: [`<g id="profile-${said.id}" role="group" aria-label="${label}">`, ...lines, '</g>'],
  };
}

function drawn(words: Words, made: Made, reasons: string[]): string {
  const wrap = wrapper('isolation-profiles.svg', reasons);
  const session = { ink: PAPER.isolated, sheet: PAPER.isolatedSheet };
  const cards = words.profiles.map((p, i) =>
    card(i + 1, { ...p, ...session, tag: p.id.toUpperCase() }, made.cards.get(p.id)!, wrap),
  );
  const all = { id: 'all', tag: 'EVERY PROFILE', ...words.common, ink: PAPER.gap, sheet: PAPER.sheet };
  cards.push(card(cards.length + 1, all, made.common, wrap));
  const top = opening(words.kicker, words.title, words.subtitle, wrap);
  const lines: string[] = [];
  const pen: Pen = (...more) => lines.push(...more);
  top.draw(0, pen);
  const tops: number[] = [];
  let y = top.height + 20;
  for (const c of cards) {
    tops.push(y);
    y += c.height + GAP;
  }
  // Every measure the places come from, on one line, so that two changes of a height conflict (journal §410).
  pen(
    `<!-- the first card stands at ${tops[0]}, the cards are ${cards.map((c) => c.height).join(', ')} tall -->`,
  );
  pen(axis(tops[0]!, tops.at(-1)!), ...cards.flatMap((c, i) => placed(tops[i]!, c)));
  return viewOf(ISOLATION_IMAGE, words, y + 10, lines, reasons);
}

/** The whole view, from the six profiles and the words; refused, with every reason, when one of them is broken. */
export function isolationImage(profiles: Profiles, file: unknown): string {
  const reasons: string[] = [];
  const words = readWords(file, reasons);
  const svg = reasons.length > 0 ? '' : drawn(words, sectionsOf(profiles, words, reasons), reasons);
  if (reasons.length > 0) throw new ArchitectureRefused([...new Set(reasons)].sort());
  return svg;
}

/** The six profiles of a directory of profile files. */
export const loadProfiles = (dir: string): Profiles =>
  Object.fromEntries(PROFILES.map((name) => [name, structuredClone(loadTemplate(dir, name))])) as Profiles;

/** The words of the view under `root`, parsed, or their text when they are not JSON, which the schema refuses. */
export function loadIsolation(root: string): unknown {
  const raw = readFileSync(join(root, ISOLATION_FILE), 'utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

/** What `npm run diagram:isolation` does, under `root`: writes the view whole, only if it differs, and says so. */
export const writeIsolationImage = (root: string): boolean =>
  writeIfChanged(
    root,
    ISOLATION_IMAGE,
    isolationImage(loadProfiles(join(root, PROFILES_DIR)), loadIsolation(root)),
  );
